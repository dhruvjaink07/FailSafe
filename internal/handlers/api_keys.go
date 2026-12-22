package handlers

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/dhruvjaink07/failsafe/internal/models"
)

type APIKeyStore interface {
	CreateAPIKey(environment, role, name, ownerID string) (string, error)
	LookupAPIKeyByHash(hashHex string) (*models.APIKey, error)
	ListAPIKeys(environment string) ([]models.APIKey, error)
	RevokeAPIKey(id string) error
	RotateAPIKey(id string) (string, error)
}

// Optional interface implemented by Postgres for user-scoped key ownership.
type APIKeyOwnerStore interface {
	ListAPIKeysByOwner(ownerID, environment string) ([]models.APIKey, error)
	IsAPIKeyOwnedBy(id, ownerID string) (bool, error)
}

// Optional interface implemented by Postgres for API key usage tracking.
type APIKeyUsageStore interface {
	RecordAPIKeyUsage(id string) error
}

const apiContextKey = "api_ctx"

var roleRank = map[string]int{
	"viewer":   1,
	"engineer": 2,
	"admin":    3,
}

type createAPIKeyRequest struct {
	Environment string `json:"environment"`
	Role        string `json:"role"`
	Name        string `json:"name"`
}

func APIContextFromRequest(r *http.Request) (models.APIContext, bool) {
	ctx, ok := r.Context().Value(apiContextKey).(models.APIContext)
	return ctx, ok
}

func RequireAPIKey(store APIKeyStore, allowedRoles []string, action string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimSpace(r.Header.Get("x-api-key"))
		if key == "" {
			http.Error(w, "missing api key", http.StatusUnauthorized)
			return
		}

		hash := sha256.Sum256([]byte(key))
		apiKey, err := store.LookupAPIKeyByHash(hex.EncodeToString(hash[:]))
		if err != nil || apiKey == nil {
			http.Error(w, "invalid api key", http.StatusUnauthorized)
			return
		}

		if !roleAllowed(apiKey.Role, allowedRoles) {
			http.Error(w, "not allowed", http.StatusForbidden)
			return
		}

		apiCtx := models.APIContext{
			KeyID: apiKey.ID,
			Env:   apiKey.Environment,
			Role:  apiKey.Role,
		}
		log.Printf("api_key_id=%s endpoint=%s timestamp=%s action=%s", apiCtx.KeyID, r.URL.Path, time.Now().UTC().Format(time.RFC3339), action)
		if usageStore, ok := store.(APIKeyUsageStore); ok {
			keyID := apiCtx.KeyID
			go func() { _ = usageStore.RecordAPIKeyUsage(keyID) }()
		}

		requestWithCtx := r.WithContext(context.WithValue(r.Context(), apiContextKey, apiCtx))
		next(w, requestWithCtx)
	}
}

func CreateAPIKeyHandler(store APIKeyStore, bootstrapToken string) http.HandlerFunc {
	expectedBootstrap := strings.TrimSpace(bootstrapToken)
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		apiCtx, hasAuth := APIContextFromRequest(r)
		hasBootstrap := false
		if expectedBootstrap != "" {
			provided := strings.TrimSpace(r.Header.Get("x-bootstrap-token"))
			if len(provided) == len(expectedBootstrap) && subtle.ConstantTimeCompare([]byte(provided), []byte(expectedBootstrap)) == 1 {
				hasBootstrap = true
			}
		}
		isAdminJWT := hasAuth && apiCtx.UserID != "" && roleAllowed(apiCtx.Role, []string{"admin"})
		isUserJWT := hasAuth && apiCtx.UserID != ""
		if !isUserJWT && !hasBootstrap {
			http.Error(w, "unauthorized: sign in or provide valid x-bootstrap-token", http.StatusUnauthorized)
			return
		}

		var req createAPIKeyRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, "invalid json", http.StatusBadRequest)
			return
		}

		env := normalizeAPIKeyEnvironment(req.Environment)
		role := normalizeAPIKeyRole(req.Role)
		if env == "" || role == "" {
			http.Error(w, "environment and role are required", http.StatusBadRequest)
			return
		}
		// Self-serve role escalation guard: viewers can only mint viewer keys; engineers up to engineer; only admin/bootstrap can mint admin.
		if !isAdminJWT && !hasBootstrap {
			if role == "admin" || (role == "engineer" && !roleAllowed(apiCtx.Role, []string{"engineer"})) {
				http.Error(w, "forbidden: cannot create a key with higher role than your account", http.StatusForbidden)
				return
			}
		}

		ownerID := apiCtx.UserID
		raw, err := store.CreateAPIKey(env, role, req.Name, ownerID)
		if err != nil {
			http.Error(w, "failed to create api key", http.StatusBadRequest)
			return
		}

		prefix := "fs_****"
		if len(raw) > 12 {
			prefix = raw[:10] + "..." + raw[len(raw)-4:]
		}
		log.Printf("api_key_owner=%s endpoint=%s timestamp=%s action=create_api_key env=%s role=%s", ownerID, r.URL.Path, time.Now().UTC().Format(time.RFC3339), env, role)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"api_key":     raw,
			"key_prefix":  prefix,
			"name":        strings.TrimSpace(req.Name),
			"environment": env,
			"role":        role,
		})
	}
}

func ListAPIKeysHandler(store APIKeyStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		env := strings.TrimSpace(r.URL.Query().Get("env"))
		apiCtx, hasAuth := APIContextFromRequest(r)

		var keys []models.APIKey
		var err error
		if hasAuth && apiCtx.UserID != "" && !roleAllowed(apiCtx.Role, []string{"admin"}) {
			ownerStore, ok := store.(APIKeyOwnerStore)
			if !ok {
				http.Error(w, "user-scoped listing unavailable", http.StatusInternalServerError)
				return
			}
			keys, err = ownerStore.ListAPIKeysByOwner(apiCtx.UserID, env)
		} else {
			keys, err = store.ListAPIKeys(env)
		}
		if err != nil {
			http.Error(w, "failed to list api keys", http.StatusBadRequest)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"items": keys,
			"count": len(keys),
		})
	}
}

type revokeRequest struct {
	ID string `json:"id"`
}

func RevokeAPIKeyHandler(store APIKeyStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var req revokeRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, "invalid json", http.StatusBadRequest)
			return
		}
		id := strings.TrimSpace(req.ID)
		if id == "" {
			http.Error(w, "id required", http.StatusBadRequest)
			return
		}
		apiCtx, hasAuth := APIContextFromRequest(r)
		if hasAuth && apiCtx.UserID != "" && !roleAllowed(apiCtx.Role, []string{"admin"}) {
			ownerStore, ok := store.(APIKeyOwnerStore)
			if !ok {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			owned, err := ownerStore.IsAPIKeyOwnedBy(id, apiCtx.UserID)
			if err != nil || !owned {
				http.Error(w, "api key not found", http.StatusNotFound)
				return
			}
		}
		if err := store.RevokeAPIKey(id); err != nil {
			http.Error(w, "failed to revoke api key", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

type rotateRequest struct {
	ID string `json:"id"`
}

func RotateAPIKeyHandler(store APIKeyStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var req rotateRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, "invalid json", http.StatusBadRequest)
			return
		}
		id := strings.TrimSpace(req.ID)
		if id == "" {
			http.Error(w, "id required", http.StatusBadRequest)
			return
		}
		apiCtx, hasAuth := APIContextFromRequest(r)
		if hasAuth && apiCtx.UserID != "" && !roleAllowed(apiCtx.Role, []string{"admin"}) {
			ownerStore, ok := store.(APIKeyOwnerStore)
			if !ok {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			owned, err := ownerStore.IsAPIKeyOwnedBy(id, apiCtx.UserID)
			if err != nil || !owned {
				http.Error(w, "api key not found", http.StatusNotFound)
				return
			}
		}
		newKey, err := store.RotateAPIKey(id)
		if err != nil {
			http.Error(w, "failed to rotate api key", http.StatusBadRequest)
			return
		}
		prefix := "fs_****"
		if len(newKey) > 12 {
			prefix = newKey[:10] + "..." + newKey[len(newKey)-4:]
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"api_key":    newKey,
			"key_prefix": prefix,
		})
	}
}

func normalizeAPIKeyEnvironment(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "dev", "prod":
		return strings.ToLower(strings.TrimSpace(value))
	default:
		return ""
	}
}

func normalizeAPIKeyRole(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "viewer", "engineer", "admin":
		return strings.ToLower(strings.TrimSpace(value))
	default:
		return ""
	}
}

func roleAllowed(role string, allowedRoles []string) bool {
	if len(allowedRoles) == 0 {
		return true
	}
	current, ok := roleRank[strings.ToLower(strings.TrimSpace(role))]
	if !ok {
		return false
	}
	minRank := 0
	for _, allowed := range allowedRoles {
		rank, ok := roleRank[strings.ToLower(strings.TrimSpace(allowed))]
		if !ok {
			continue
		}
		if minRank == 0 || rank < minRank {
			minRank = rank
		}
	}
	return current >= minRank && minRank > 0
}
