package handlers

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/dhruvjaink07/failsafe/internal/models"
)

// Optional interface implemented by Orchestrator for multi-tenant JWT user-scoped history & sharing.
type ExperimentOwnerHistoryService interface {
	GetExperimentHistoryByOwner(ownerID string, limit int, offset int) ([]map[string]interface{}, error)
	GetExperimentHistoryCountByOwner(ownerID string) (int, error)
	GetExperimentHistoryDetailByOwner(ownerID string, experimentID string) (map[string]interface{}, error)
	CreateExperimentShareLinkByOwner(experimentID, ownerID string) (string, error)
	RevokeExperimentShareLinkByOwner(experimentID, ownerID string) error
}

func isNonAdminJWT(apiCtx models.APIContext) bool {
	return apiCtx.UserID != "" && apiCtx.KeyID == "" && !roleAllowed(apiCtx.Role, []string{"admin"})
}

var validShareTokenRe = regexp.MustCompile(`^[A-Za-z0-9_-]{32,64}$`)

const (
	defaultHistoryLimit = 50
	maxHistoryLimit     = 200
)

func ExperimentHistoryHandler(orch ExperimentService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		apiCtx, _ := APIContextFromRequest(r)

		limit := parseBoundedInt(r.URL.Query().Get("limit"), defaultHistoryLimit, 1, maxHistoryLimit)
		offset := parseBoundedInt(r.URL.Query().Get("offset"), 0, 0, 1000000)

		var items []map[string]interface{}
		var total int
		var err error
		if isNonAdminJWT(apiCtx) {
			ownerSvc, ok := orch.(ExperimentOwnerHistoryService)
			if !ok {
				http.Error(w, "user-scoped history unavailable", http.StatusInternalServerError)
				return
			}
			items, err = ownerSvc.GetExperimentHistoryByOwner(apiCtx.UserID, limit, offset)
			if err == nil {
				total, err = ownerSvc.GetExperimentHistoryCountByOwner(apiCtx.UserID)
			}
		} else {
			items, err = orch.GetExperimentHistory(apiCtx.KeyID, limit, offset)
			if err == nil {
				total, err = orch.GetExperimentHistoryCount(apiCtx.KeyID)
			}
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if total <= 0 {
			// Fallback: if count query returned 0, use returned items length
			total = len(items)
		}

		// Compute paging metadata
		pageSize := limit
		totalPages := 0
		if pageSize > 0 {
			totalPages = (total + pageSize - 1) / pageSize
		}
		page := 0
		if pageSize > 0 {
			page = (offset / pageSize) + 1
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"items":       items,
			"count":       len(items),
			"total_count": total,
			"limit":       limit,
			"offset":      offset,
			"page":        page,
			"page_size":   pageSize,
			"total_pages": totalPages,
		})
	}
}

func ExperimentBackendLogsHandler(orch ExperimentService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		experimentID, err := requireExperimentID(r)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		apiCtx, _ := APIContextFromRequest(r)
		tail := parseBoundedInt(r.URL.Query().Get("tail"), 0, 0, 10000)

		format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
		follow := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("follow"))) == "true"

		// If follow requested, use streaming path on orchestrator
		if follow {
			if err := orch.StreamBackendLogs(apiCtx.KeyID, experimentID, tail, w, format, true); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
			}
			return
		}

		logs, err := orch.GetBackendLogs(apiCtx.KeyID, experimentID, tail)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		// Support optional JSON format: ?format=json -> { "lines": [...], "count": N }
		if format == "json" {
			lines := strings.Split(logs, "\n")
			if len(lines) > 0 && strings.TrimSpace(lines[len(lines)-1]) == "" {
				lines = lines[:len(lines)-1]
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]interface{}{"lines": lines, "count": len(lines)})
			return
		}

		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte(logs))
	}
}

func ExperimentHistoryDetailHandler(orch ExperimentService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		apiCtx, _ := APIContextFromRequest(r)

		experimentID, err := requireExperimentID(r)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		var item map[string]interface{}
		if isNonAdminJWT(apiCtx) {
			ownerSvc, ok := orch.(ExperimentOwnerHistoryService)
			if !ok {
				http.Error(w, "user-scoped history unavailable", http.StatusInternalServerError)
				return
			}
			item, err = ownerSvc.GetExperimentHistoryDetailByOwner(apiCtx.UserID, experimentID)
		} else {
			item, err = orch.GetExperimentHistoryDetail(apiCtx.KeyID, experimentID)
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if item == nil {
			http.Error(w, "experiment not found", http.StatusNotFound)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(item)
	}
}

// ExperimentHistoryCountHandler returns only the total count of history records.
func ExperimentHistoryCountHandler(orch ExperimentService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		apiCtx, _ := APIContextFromRequest(r)

		var total int
		var err error
		if isNonAdminJWT(apiCtx) {
			ownerSvc, ok := orch.(ExperimentOwnerHistoryService)
			if !ok {
				http.Error(w, "user-scoped history unavailable", http.StatusInternalServerError)
				return
			}
			total, err = ownerSvc.GetExperimentHistoryCountByOwner(apiCtx.UserID)
		} else {
			total, err = orch.GetExperimentHistoryCount(apiCtx.KeyID)
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"total_count": total,
		})
	}
}

func parseBoundedInt(raw string, fallback, min, max int) int {
	if raw == "" {
		return fallback
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	if v < min {
		return min
	}
	if v > max {
		return max
	}
	return v
}

func ExperimentHistoryShareHandler(orch ExperimentService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		experimentID, err := requireExperimentID(r)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		apiCtx, _ := APIContextFromRequest(r)
		// Enforce startRoles for JWT callers (API key callers are already gated by RequireAPIKey).
		if apiCtx.UserID != "" && apiCtx.KeyID == "" && !roleAllowed(apiCtx.Role, []string{"engineer", "admin"}) {
			http.Error(w, "forbidden: engineer or admin role required to manage share links", http.StatusForbidden)
			return
		}

		switch r.Method {
		case http.MethodPost:
			var token string
			if isNonAdminJWT(apiCtx) {
				ownerSvc, ok := orch.(ExperimentOwnerHistoryService)
				if !ok {
					http.Error(w, "user-scoped sharing unavailable", http.StatusInternalServerError)
					return
				}
				token, err = ownerSvc.CreateExperimentShareLinkByOwner(experimentID, apiCtx.UserID)
			} else {
				token, err = orch.CreateExperimentShareLink(apiCtx.KeyID, experimentID)
			}
			if err != nil {
				http.Error(w, "experiment not found or access denied", http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]string{
				"share_token": token,
				"share_path":  "/share/" + token,
			})
		case http.MethodDelete:
			if isNonAdminJWT(apiCtx) {
				ownerSvc, ok := orch.(ExperimentOwnerHistoryService)
				if !ok {
					http.Error(w, "user-scoped sharing unavailable", http.StatusInternalServerError)
					return
				}
				err = ownerSvc.RevokeExperimentShareLinkByOwner(experimentID, apiCtx.UserID)
			} else {
				err = orch.RevokeExperimentShareLink(apiCtx.KeyID, experimentID)
			}
			if err != nil {
				http.Error(w, "failed to revoke share link", http.StatusBadRequest)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
	}
}

func SharedExperimentHandler(orch ExperimentService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		token := strings.TrimSpace(r.URL.Query().Get("token"))
		if !validShareTokenRe.MatchString(token) {
			http.Error(w, "invalid share token", http.StatusBadRequest)
			return
		}
		item, err := orch.GetSharedExperiment(token)
		if err != nil {
			http.Error(w, "failed to load shared report", http.StatusInternalServerError)
			return
		}
		if item == nil {
			http.Error(w, "shared report not found or revoked", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(item)
	}
}
