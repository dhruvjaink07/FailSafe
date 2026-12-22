package handlers

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/dhruvjaink07/failsafe/internal/models"
)

type fakeAPIKeyStore struct {
	keys    map[string]*models.APIKey
	created struct {
		environment string
		role        string
		name        string
	}
}

func (f *fakeAPIKeyStore) CreateAPIKey(environment, role, name, ownerID string) (string, error) {
	f.created.environment = environment
	f.created.role = role
	f.created.name = name
	return "fs_test_key", nil
}

func (f *fakeAPIKeyStore) LookupAPIKeyByHash(hashHex string) (*models.APIKey, error) {
	if apiKey, ok := f.keys[hashHex]; ok {
		return apiKey, nil
	}
	return nil, fmt.Errorf("not found")
}

func (f *fakeAPIKeyStore) ListAPIKeys(environment string) ([]models.APIKey, error) {
	res := make([]models.APIKey, 0, len(f.keys))
	for _, v := range f.keys {
		if environment == "" || v.Environment == environment {
			res = append(res, *v)
		}
	}
	return res, nil
}

func (f *fakeAPIKeyStore) ListAPIKeysByOwner(ownerID, environment string) ([]models.APIKey, error) {
	res := make([]models.APIKey, 0)
	for _, v := range f.keys {
		if v.OwnerID == ownerID && (environment == "" || v.Environment == environment) {
			res = append(res, *v)
		}
	}
	return res, nil
}

func (f *fakeAPIKeyStore) IsAPIKeyOwnedBy(id, ownerID string) (bool, error) {
	for _, v := range f.keys {
		if v.ID == id && v.OwnerID == ownerID {
			return true, nil
		}
	}
	return false, nil
}

func TestSelfServeAPIKeyOwnership(t *testing.T) {
	store := &fakeAPIKeyStore{keys: map[string]*models.APIKey{
		"h1": {ID: "k-alice", OwnerID: "alice", Role: "engineer", Environment: "dev", KeyPrefix: "fs_dev_...1111"},
		"h2": {ID: "k-bob", OwnerID: "bob", Role: "engineer", Environment: "dev", KeyPrefix: "fs_dev_...2222"},
	}}
	aliceCtx := models.APIContext{UserID: "alice", Role: "engineer"}

	// Alice cannot mint admin keys
	createHandler := CreateAPIKeyHandler(store, "bootstrap-secret")
	adminReq := httptest.NewRequest(http.MethodPost, "/internal/api-keys/create", strings.NewReader(`{"environment":"dev","role":"admin","name":"oops"}`))
	adminReq = adminReq.WithContext(context.WithValue(adminReq.Context(), apiContextKey, aliceCtx))
	adminRes := httptest.NewRecorder()
	createHandler(adminRes, adminReq)
	if adminRes.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for engineer minting admin key, got %d", adminRes.Code)
	}

	// Alice can mint engineer keys
	engReq := httptest.NewRequest(http.MethodPost, "/internal/api-keys/create", strings.NewReader(`{"environment":"dev","role":"engineer","name":"ci"}`))
	engReq = engReq.WithContext(context.WithValue(engReq.Context(), apiContextKey, aliceCtx))
	engRes := httptest.NewRecorder()
	createHandler(engRes, engReq)
	if engRes.Code != http.StatusOK {
		t.Fatalf("expected 200 for engineer minting engineer key, got %d", engRes.Code)
	}

	// Alice lists only her own keys
	listReq := httptest.NewRequest(http.MethodGet, "/internal/api-keys", nil)
	listReq = listReq.WithContext(context.WithValue(listReq.Context(), apiContextKey, aliceCtx))
	listRes := httptest.NewRecorder()
	ListAPIKeysHandler(store)(listRes, listReq)
	var listBody struct {
		Count int             `json:"count"`
		Items []models.APIKey `json:"items"`
	}
	if err := json.Unmarshal(listRes.Body.Bytes(), &listBody); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if listBody.Count != 1 || listBody.Items[0].ID != "k-alice" {
		t.Fatalf("expected only k-alice, got %+v", listBody)
	}

	// Alice cannot revoke Bob's key
	revokeBob := httptest.NewRequest(http.MethodPost, "/internal/api-keys/revoke", strings.NewReader(`{"id":"k-bob"}`))
	revokeBob = revokeBob.WithContext(context.WithValue(revokeBob.Context(), apiContextKey, aliceCtx))
	revokeBobRes := httptest.NewRecorder()
	RevokeAPIKeyHandler(store)(revokeBobRes, revokeBob)
	if revokeBobRes.Code != http.StatusNotFound {
		t.Fatalf("expected 404 revoking another user's key, got %d", revokeBobRes.Code)
	}

	// Viewer cannot mint engineer key, can mint viewer key
	viewerCtx := models.APIContext{UserID: "carol", Role: "viewer"}
	viewerEscReq := httptest.NewRequest(http.MethodPost, "/internal/api-keys/create", strings.NewReader(`{"environment":"dev","role":"engineer","name":"nope"}`))
	viewerEscReq = viewerEscReq.WithContext(context.WithValue(viewerEscReq.Context(), apiContextKey, viewerCtx))
	viewerEscRes := httptest.NewRecorder()
	createHandler(viewerEscRes, viewerEscReq)
	if viewerEscRes.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for viewer minting engineer key, got %d", viewerEscRes.Code)
	}

	viewerOkReq := httptest.NewRequest(http.MethodPost, "/internal/api-keys/create", strings.NewReader(`{"environment":"dev","role":"viewer","name":"readonly"}`))
	viewerOkReq = viewerOkReq.WithContext(context.WithValue(viewerOkReq.Context(), apiContextKey, viewerCtx))
	viewerOkRes := httptest.NewRecorder()
	createHandler(viewerOkRes, viewerOkReq)
	if viewerOkRes.Code != http.StatusOK {
		t.Fatalf("expected 200 for viewer minting viewer key, got %d", viewerOkRes.Code)
	}
}

type fakeAPIKeyUsageStore struct {
	*fakeAPIKeyStore
	usedCh chan string
}

func (f *fakeAPIKeyUsageStore) RecordAPIKeyUsage(id string) error {
	f.usedCh <- id
	return nil
}

func TestRequireAPIKeyRecordsUsage(t *testing.T) {
	raw := "fs_usage_test"
	hash := sha256.Sum256([]byte(raw))
	store := &fakeAPIKeyUsageStore{
		fakeAPIKeyStore: &fakeAPIKeyStore{keys: map[string]*models.APIKey{
			hex.EncodeToString(hash[:]): {
				ID:          "usage-key-id",
				KeyHash:     hex.EncodeToString(hash[:]),
				Environment: "dev",
				Role:        "engineer",
				CreatedAt:   time.Now(),
			},
		}},
		usedCh: make(chan string, 1),
	}

	protected := RequireAPIKey(store, []string{"engineer"}, "test_action", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	req := httptest.NewRequest(http.MethodGet, "/test", nil)
	req.Header.Set("x-api-key", raw)
	res := httptest.NewRecorder()
	protected(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", res.Code)
	}

	select {
	case got := <-store.usedCh:
		if got != "usage-key-id" {
			t.Fatalf("expected usage-key-id, got %s", got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for RecordAPIKeyUsage")
	}
}

type recordedUsageEvent struct {
	id         string
	action     string
	endpoint   string
	statusCode int
}

type fakeAPIKeyUsageEventStore struct {
	*fakeAPIKeyStore
	eventCh chan recordedUsageEvent
}

func (f *fakeAPIKeyUsageEventStore) RecordAPIKeyUsageEvent(id, action, endpoint string, statusCode int) error {
	f.eventCh <- recordedUsageEvent{id: id, action: action, endpoint: endpoint, statusCode: statusCode}
	return nil
}

func (f *fakeAPIKeyUsageEventStore) GetAPIKeyUsageSummary(id string, windowHours int) (map[string]interface{}, error) {
	return map[string]interface{}{
		"window_hours":   windowHours,
		"total_requests": 3,
		"error_requests": 1,
		"by_action":      []map[string]interface{}{},
		"recent":         []map[string]interface{}{},
	}, nil
}

func TestRequireAPIKeyRecordsDetailedUsageAndOwnership(t *testing.T) {
	raw := "fs_evt_test"
	hash := sha256.Sum256([]byte(raw))
	store := &fakeAPIKeyUsageEventStore{
		fakeAPIKeyStore: &fakeAPIKeyStore{keys: map[string]*models.APIKey{
			hex.EncodeToString(hash[:]): {
				ID:          "k-alice",
				OwnerID:     "alice",
				KeyHash:     hex.EncodeToString(hash[:]),
				Environment: "dev",
				Role:        "engineer",
				CreatedAt:   time.Now(),
			},
			"h-bob": {
				ID:          "k-bob",
				OwnerID:     "bob",
				Environment: "dev",
				Role:        "engineer",
				CreatedAt:   time.Now(),
			},
		}},
		eventCh: make(chan recordedUsageEvent, 1),
	}

	protected := RequireAPIKey(store, []string{"engineer"}, "start_experiment", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusCreated)
	})
	req := httptest.NewRequest(http.MethodPost, "/experiments/backend/start", nil)
	req.Header.Set("x-api-key", raw)
	res := httptest.NewRecorder()
	protected(res, req)
	if res.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d", res.Code)
	}

	select {
	case evt := <-store.eventCh:
		if evt.id != "k-alice" || evt.action != "start_experiment" || evt.endpoint != "/experiments/backend/start" || evt.statusCode != http.StatusCreated {
			t.Fatalf("unexpected usage event: %+v", evt)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for RecordAPIKeyUsageEvent")
	}

	usageHandler := APIKeyUsageHandler(store)
	// Alice cannot read Bob's usage
	bobReq := httptest.NewRequest(http.MethodGet, "/internal/api-keys/usage?id=k-bob&hours=24", nil)
	bobReq = bobReq.WithContext(context.WithValue(bobReq.Context(), apiContextKey, models.APIContext{UserID: "alice", Role: "engineer"}))
	bobRes := httptest.NewRecorder()
	usageHandler(bobRes, bobReq)
	if bobRes.Code != http.StatusNotFound {
		t.Fatalf("expected 404 reading another user's usage, got %d", bobRes.Code)
	}

	// Alice can read her own usage
	aliceReq := httptest.NewRequest(http.MethodGet, "/internal/api-keys/usage?id=k-alice&hours=168", nil)
	aliceReq = aliceReq.WithContext(context.WithValue(aliceReq.Context(), apiContextKey, models.APIContext{UserID: "alice", Role: "engineer"}))
	aliceRes := httptest.NewRecorder()
	usageHandler(aliceRes, aliceReq)
	if aliceRes.Code != http.StatusOK {
		t.Fatalf("expected 200 reading own usage, got %d", aliceRes.Code)
	}

	// Admin can read Bob's usage
	adminReq := httptest.NewRequest(http.MethodGet, "/internal/api-keys/usage?id=k-bob&hours=24", nil)
	adminReq = adminReq.WithContext(context.WithValue(adminReq.Context(), apiContextKey, models.APIContext{UserID: "root", Role: "admin"}))
	adminRes := httptest.NewRecorder()
	usageHandler(adminRes, adminReq)
	if adminRes.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin reading any key usage, got %d", adminRes.Code)
	}
}

func TestRequireAPIKeyRejectsExpiredAndRevoked(t *testing.T) {
	expiredRaw := "fs_expired"
	revokedRaw := "fs_revoked"
	expHash := sha256.Sum256([]byte(expiredRaw))
	revHash := sha256.Sum256([]byte(revokedRaw))
	past := time.Now().Add(-time.Hour)

	store := &fakeAPIKeyStore{keys: map[string]*models.APIKey{
		hex.EncodeToString(expHash[:]): {ID: "e1", Role: "engineer", ExpiresAt: &past},
		hex.EncodeToString(revHash[:]): {ID: "r1", Role: "engineer", RevokedAt: &past},
	}}
	protected := RequireAPIKey(store, []string{"engineer"}, "test", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	expReq := httptest.NewRequest(http.MethodGet, "/test", nil)
	expReq.Header.Set("x-api-key", expiredRaw)
	expRes := httptest.NewRecorder()
	protected(expRes, expReq)
	if expRes.Code != http.StatusUnauthorized || !strings.Contains(expRes.Body.String(), "expired") {
		t.Fatalf("expected 401 expired, got %d: %s", expRes.Code, expRes.Body.String())
	}

	revReq := httptest.NewRequest(http.MethodGet, "/test", nil)
	revReq.Header.Set("x-api-key", revokedRaw)
	revRes := httptest.NewRecorder()
	protected(revRes, revReq)
	if revRes.Code != http.StatusUnauthorized || !strings.Contains(revRes.Body.String(), "revoked") {
		t.Fatalf("expected 401 revoked, got %d: %s", revRes.Code, revRes.Body.String())
	}
}

func TestRateLimitAndOptionalCollectorGuard(t *testing.T) {
	limited := RateLimit(2, time.Minute, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	for i := 0; i < 3; i++ {
		req := httptest.NewRequest(http.MethodPost, "/internal/auth/signin", nil)
		req.RemoteAddr = "127.0.0.1:12345"
		res := httptest.NewRecorder()
		limited(res, req)
		if i < 2 && res.Code != http.StatusOK {
			t.Fatalf("req %d expected 200, got %d", i, res.Code)
		}
		if i == 2 && res.Code != http.StatusTooManyRequests {
			t.Fatalf("req 3 expected 429, got %d", res.Code)
		}
	}

	// Open when unset
	open := OptionalCollectorOrAPIKey(&fakeAPIKeyStore{}, "", "ingest", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	r1 := httptest.NewRecorder()
	open(r1, httptest.NewRequest(http.MethodPost, "/frontend/metrics", nil))
	if r1.Code != http.StatusOK {
		t.Fatalf("expected 200 when collector token unset, got %d", r1.Code)
	}

	// Enforced when set
	guarded := OptionalCollectorOrAPIKey(&fakeAPIKeyStore{}, "col-secret", "ingest", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	r2 := httptest.NewRecorder()
	guarded(r2, httptest.NewRequest(http.MethodPost, "/frontend/metrics", nil))
	if r2.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without collector token, got %d", r2.Code)
	}
	reqOk := httptest.NewRequest(http.MethodPost, "/frontend/metrics", nil)
	reqOk.Header.Set("x-collector-token", "col-secret")
	r3 := httptest.NewRecorder()
	guarded(r3, reqOk)
	if r3.Code != http.StatusOK {
		t.Fatalf("expected 200 with valid collector token, got %d", r3.Code)
	}
}

func (f *fakeAPIKeyStore) RevokeAPIKey(id string) error           { return nil }
func (f *fakeAPIKeyStore) RotateAPIKey(id string) (string, error) { return "rotated-fake-key", nil }

func TestRequireAPIKeyEnforcesAccess(t *testing.T) {
	viewerRaw := "fs_viewer"
	engineerRaw := "fs_engineer"

	viewerHash := sha256.Sum256([]byte(viewerRaw))
	engineerHash := sha256.Sum256([]byte(engineerRaw))

	store := &fakeAPIKeyStore{keys: map[string]*models.APIKey{
		hex.EncodeToString(viewerHash[:]): {
			ID:          "viewer-id",
			KeyHash:     hex.EncodeToString(viewerHash[:]),
			Environment: "dev",
			Role:        "viewer",
			CreatedAt:   time.Now(),
		},
		hex.EncodeToString(engineerHash[:]): {
			ID:          "engineer-id",
			KeyHash:     hex.EncodeToString(engineerHash[:]),
			Environment: "prod",
			Role:        "engineer",
			CreatedAt:   time.Now(),
		},
	}}

	protected := RequireAPIKey(store, []string{"engineer", "admin"}, "start_experiment", func(w http.ResponseWriter, r *http.Request) {
		ctx, ok := APIContextFromRequest(r)
		if !ok {
			t.Fatal("expected api context")
		}
		if ctx.KeyID != "engineer-id" {
			t.Fatalf("unexpected key id %s", ctx.KeyID)
		}
		w.WriteHeader(http.StatusOK)
	})

	missingReq := httptest.NewRequest(http.MethodPost, "/experiments/frontend/start", nil)
	missingRes := httptest.NewRecorder()
	protected(missingRes, missingReq)
	if missingRes.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for missing key, got %d", missingRes.Code)
	}

	invalidReq := httptest.NewRequest(http.MethodPost, "/experiments/frontend/start", nil)
	invalidReq.Header.Set("x-api-key", "fs_invalid")
	invalidRes := httptest.NewRecorder()
	protected(invalidRes, invalidReq)
	if invalidRes.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for invalid key, got %d", invalidRes.Code)
	}

	viewerReq := httptest.NewRequest(http.MethodPost, "/experiments/frontend/start", nil)
	viewerReq.Header.Set("x-api-key", viewerRaw)
	viewerRes := httptest.NewRecorder()
	protected(viewerRes, viewerReq)
	if viewerRes.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for viewer, got %d", viewerRes.Code)
	}

	engineerReq := httptest.NewRequest(http.MethodPost, "/experiments/frontend/start", nil)
	engineerReq.Header.Set("x-api-key", engineerRaw)
	engineerRes := httptest.NewRecorder()
	protected(engineerRes, engineerReq)
	if engineerRes.Code != http.StatusOK {
		t.Fatalf("expected 200 for engineer, got %d", engineerRes.Code)
	}
}

func TestCreateAPIKeyHandler(t *testing.T) {
	store := &fakeAPIKeyStore{}

	handler := CreateAPIKeyHandler(store, "bootstrap-secret")

	unauthReq := httptest.NewRequest(http.MethodPost, "/internal/api-keys/create", strings.NewReader(`{"environment":"dev","role":"engineer","name":"team-a"}`))
	unauthReq.Header.Set("Content-Type", "application/json")
	unauthRes := httptest.NewRecorder()
	handler(unauthRes, unauthReq)
	if unauthRes.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without bootstrap token, got %d", unauthRes.Code)
	}

	req := httptest.NewRequest(http.MethodPost, "/internal/api-keys/create", strings.NewReader(`{"environment":"dev","role":"engineer","name":"team-a"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-bootstrap-token", "bootstrap-secret")
	res := httptest.NewRecorder()
	handler(res, req)

	if res.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", res.Code, res.Body.String())
	}

	var body map[string]string
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if body["api_key"] != "fs_test_key" {
		t.Fatalf("unexpected api key response: %v", body)
	}
	if store.created.environment != "dev" || store.created.role != "engineer" || store.created.name != "team-a" {
		t.Fatalf("unexpected create params: %+v", store.created)
	}
}

func TestCreateAPIKeyHandlerAllowsAnySupportedRoleAndEnv(t *testing.T) {
	store := &fakeAPIKeyStore{}
	handler := CreateAPIKeyHandler(store, "bootstrap-secret")

	prodReq := httptest.NewRequest(http.MethodPost, "/internal/api-keys/create", strings.NewReader(`{"environment":"prod","role":"engineer","name":"team-a"}`))
	prodReq.Header.Set("Content-Type", "application/json")
	prodReq.Header.Set("x-bootstrap-token", "bootstrap-secret")
	prodRes := httptest.NewRecorder()
	handler(prodRes, prodReq)
	if prodRes.Code != http.StatusOK {
		t.Fatalf("expected 200 for creating prod key, got %d", prodRes.Code)
	}

	adminReq := httptest.NewRequest(http.MethodPost, "/internal/api-keys/create", strings.NewReader(`{"environment":"dev","role":"admin","name":"team-a"}`))
	adminReq.Header.Set("Content-Type", "application/json")
	adminReq.Header.Set("x-bootstrap-token", "bootstrap-secret")
	adminRes := httptest.NewRecorder()
	handler(adminRes, adminReq)
	if adminRes.Code != http.StatusOK {
		t.Fatalf("expected 200 for creating admin key, got %d", adminRes.Code)
	}
}
