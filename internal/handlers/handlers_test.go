package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/dhruvjaink07/failsafe/internal/models"
	"github.com/dhruvjaink07/failsafe/internal/orchestrator"
)

type FakeOrch struct {
	items      []map[string]interface{}
	logs       string
	sharedItem map[string]interface{}
	shareToken string
	revokedID  string
}

func (f *FakeOrch) StartExperiment(faultType string, targets []string, targetType string, observedEndpoints []string, observationType string, duration int, adaptive bool, stepIntensity int, maxIntensity int, deps models.DependencyGraph, targetMap map[string][]string, scheduledFaults []models.ScheduledFault, expected models.ExpectedState, androidOptions *orchestrator.AndroidRunOptions, androidApp *orchestrator.AndroidAppConfig, frontendRun *models.FrontendRunConfig, apiCtx *models.APIContext) (*models.Experiment, error) {
	return nil, nil
}
func (f *FakeOrch) GetExperiment(id string) (map[string]interface{}, error)    { return nil, nil }
func (f *FakeOrch) StopExperiment(id string) error                             { return nil }
func (f *FakeOrch) GetBackendMetrics(id string) (interface{}, error)           { return nil, nil }
func (f *FakeOrch) GetAndroidMetrics(id string) (interface{}, error)           { return nil, nil }
func (f *FakeOrch) GetAndroidStatus(id string) (map[string]interface{}, error) { return nil, nil }
func (f *FakeOrch) GetExperimentTargetType(id string) (string, error)          { return "", nil }
func (f *FakeOrch) GetFrontendMetrics(id string) (interface{}, error)          { return nil, nil }
func (f *FakeOrch) GetFrontendFaultCommand(id string) (map[string]interface{}, error) {
	return nil, nil
}

func (f *FakeOrch) GetExperimentHistory(apiKeyID string, limit int, offset int) ([]map[string]interface{}, error) {
	// emulate DB-backed items with offset/limit
	total := len(f.items)
	if offset < 0 {
		offset = 0
	}
	if offset >= total {
		return []map[string]interface{}{}, nil
	}
	end := offset + limit
	if end > total {
		end = total
	}
	return f.items[offset:end], nil
}

func (f *FakeOrch) GetExperimentHistoryCount(apiKeyID string) (int, error) {
	return len(f.items), nil
}

func (f *FakeOrch) GetExperimentHistoryDetail(apiKeyID string, experimentID string) (map[string]interface{}, error) {
	return nil, nil
}

func (f *FakeOrch) CreateExperimentShareLink(apiKeyID string, experimentID string) (string, error) {
	if f.shareToken == "" {
		return "tok_12345678901234567890123456789012", nil
	}
	return f.shareToken, nil
}

func (f *FakeOrch) RevokeExperimentShareLink(apiKeyID string, experimentID string) error {
	f.revokedID = experimentID
	return nil
}

func (f *FakeOrch) GetSharedExperiment(shareToken string) (map[string]interface{}, error) {
	return f.sharedItem, nil
}
func (f *FakeOrch) GetBackendLogs(apiKeyID string, experimentID string, tail int) (string, error) {
	return f.logs, nil
}
func (f *FakeOrch) StreamBackendLogs(apiKeyID string, experimentID string, tail int, w http.ResponseWriter, format string, follow bool) error {
	// For tests, just write logs to writer and return
	if format == "json" {
		lines := strings.Split(f.logs, "\n")
		if len(lines) > 0 && strings.TrimSpace(lines[len(lines)-1]) == "" {
			lines = lines[:len(lines)-1]
		}
		return json.NewEncoder(w).Encode(map[string]interface{}{"lines": lines, "count": len(lines)})
	}
	_, err := w.Write([]byte(f.logs))
	return err
}
func (f *FakeOrch) AddFrontendMetrics(data []models.FrontendMetrics) {}

func (f *FakeOrch) GetLatestSystemMetrics() (map[string]interface{}, error) {
	return map[string]interface{}{
		"backend":  map[string]interface{}{},
		"android":  map[string]interface{}{},
		"frontend": map[string]interface{}{},
	}, nil
}

func (f *FakeOrch) ListExperiments() ([]*models.Experiment, error) {
	return []*models.Experiment{}, nil
}

func makeFakeItems(n int) []map[string]interface{} {
	out := make([]map[string]interface{}, 0, n)
	for i := 0; i < n; i++ {
		out = append(out, map[string]interface{}{"id": strconv.Itoa(i), "value": i})
	}
	return out
}

func TestExperimentHistoryHandler(t *testing.T) {
	fake := &FakeOrch{items: makeFakeItems(7)}
	h := ExperimentHistoryHandler(fake)

	req := httptest.NewRequest(http.MethodGet, "/experiments/history?limit=2&offset=0", nil)
	// inject permissive API context
	ctx := req.Context()
	ctx = contextWithAPI(ctx, models.APIContext{KeyID: ""})
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	h(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rr.Code, rr.Body.String())
	}

	var body map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil {
		t.Fatalf("invalid json: %v", err)
	}

	if tc, ok := body["total_count"].(float64); !ok || int(tc) != 7 {
		t.Fatalf("expected total_count=7, got %#v", body["total_count"])
	}
	if cnt, ok := body["count"].(float64); !ok || int(cnt) != 2 {
		t.Fatalf("expected count=2, got %#v", body["count"])
	}
}

func TestExperimentHistoryCountHandler(t *testing.T) {
	fake := &FakeOrch{items: makeFakeItems(7)}
	h := ExperimentHistoryCountHandler(fake)
	req := httptest.NewRequest(http.MethodGet, "/experiments/history/count", nil)
	ctx := req.Context()
	ctx = contextWithAPI(ctx, models.APIContext{KeyID: ""})
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	h(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rr.Code)
	}
	var body map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if tc, ok := body["total_count"].(float64); !ok || int(tc) != 7 {
		t.Fatalf("expected total_count=7, got %#v", body["total_count"])
	}
}

func TestExperimentBackendLogsHandler(t *testing.T) {
	fake := &FakeOrch{logs: "line1\nline2\n"}
	h := ExperimentBackendLogsHandler(fake)

	u := "/experiments/backend/logs"
	q := url.Values{}
	q.Set("id", "abc")
	q.Set("tail", "10")
	req := httptest.NewRequest(http.MethodGet, u+"?"+q.Encode(), nil)
	ctx := req.Context()
	ctx = contextWithAPI(ctx, models.APIContext{KeyID: ""})
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	h(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rr.Code)
	}
	if strings.TrimSpace(rr.Body.String()) != strings.TrimSpace(fake.logs) {
		t.Fatalf("unexpected logs: %q", rr.Body.String())
	}

	// test JSON format
	req2 := httptest.NewRequest(http.MethodGet, u+"?"+q.Encode()+"&format=json", nil)
	req2 = req2.WithContext(req2.Context())
	req2 = req2.WithContext(contextWithAPI(req2.Context(), models.APIContext{KeyID: ""}))
	rr2 := httptest.NewRecorder()
	h(rr2, req2)
	if rr2.Code != http.StatusOK {
		t.Fatalf("expected 200 for json, got %d", rr2.Code)
	}
	var jsonBody map[string]interface{}
	if err := json.Unmarshal(rr2.Body.Bytes(), &jsonBody); err != nil {
		t.Fatalf("invalid json logs: %v", err)
	}
	if cnt, ok := jsonBody["count"].(float64); !ok || int(cnt) != 2 {
		t.Fatalf("expected json count=2, got %#v", jsonBody["count"])
	}
}

// contextWithAPI is a small helper to inject APIContext into request context using
// the package's unexported key. Tests are in the same package so they can use it.
func contextWithAPI(ctx context.Context, a models.APIContext) context.Context {
	return context.WithValue(ctx, apiContextKey, a)
}

func TestExperimentHistoryShareAndSharedHandlers(t *testing.T) {
	validToken := "abcdefghijklmnopqrstuvwxyz0123456789ABCD"
	fake := &FakeOrch{
		shareToken: validToken,
		sharedItem: map[string]interface{}{"experiment": map[string]interface{}{"id": "exp-1"}},
	}

	shareHandler := ExperimentHistoryShareHandler(fake)
	postReq := httptest.NewRequest(http.MethodPost, "/experiments/history/share?id=exp-1", nil)
	postReq = postReq.WithContext(contextWithAPI(postReq.Context(), models.APIContext{KeyID: "key-1"}))
	postRes := httptest.NewRecorder()
	shareHandler(postRes, postReq)
	if postRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on POST share, got %d: %s", postRes.Code, postRes.Body.String())
	}
	var shareBody map[string]string
	if err := json.Unmarshal(postRes.Body.Bytes(), &shareBody); err != nil {
		t.Fatalf("decode share response: %v", err)
	}
	if shareBody["share_token"] != validToken || shareBody["share_path"] != "/share/"+validToken {
		t.Fatalf("unexpected share body: %+v", shareBody)
	}

	delReq := httptest.NewRequest(http.MethodDelete, "/experiments/history/share?id=exp-1", nil)
	delReq = delReq.WithContext(contextWithAPI(delReq.Context(), models.APIContext{KeyID: "key-1"}))
	delRes := httptest.NewRecorder()
	shareHandler(delRes, delReq)
	if delRes.Code != http.StatusNoContent || fake.revokedID != "exp-1" {
		t.Fatalf("expected 204 and revokedID=exp-1, got %d / %q", delRes.Code, fake.revokedID)
	}

	sharedHandler := SharedExperimentHandler(fake)
	badReq := httptest.NewRequest(http.MethodGet, "/experiments/shared?token=short", nil)
	badRes := httptest.NewRecorder()
	sharedHandler(badRes, badReq)
	if badRes.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid token, got %d", badRes.Code)
	}

	okReq := httptest.NewRequest(http.MethodGet, "/experiments/shared?token="+validToken, nil)
	okRes := httptest.NewRecorder()
	sharedHandler(okRes, okReq)
	if okRes.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid shared token, got %d", okRes.Code)
	}

	fake.sharedItem = nil
	missReq := httptest.NewRequest(http.MethodGet, "/experiments/shared?token="+validToken, nil)
	missRes := httptest.NewRecorder()
	sharedHandler(missRes, missReq)
	if missRes.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing shared report, got %d", missRes.Code)
	}
}

type fakeOwnerOrch struct {
	*FakeOrch
	lastOwner string
	revokedBy string
}

func (f *fakeOwnerOrch) GetExperimentHistoryByOwner(ownerID string, limit int, offset int) ([]map[string]interface{}, error) {
	f.lastOwner = ownerID
	return []map[string]interface{}{{"id": "owned-1"}}, nil
}
func (f *fakeOwnerOrch) GetExperimentHistoryCountByOwner(ownerID string) (int, error) {
	f.lastOwner = ownerID
	return 1, nil
}
func (f *fakeOwnerOrch) GetExperimentHistoryDetailByOwner(ownerID string, experimentID string) (map[string]interface{}, error) {
	f.lastOwner = ownerID
	return map[string]interface{}{"id": experimentID}, nil
}
func (f *fakeOwnerOrch) CreateExperimentShareLinkByOwner(experimentID, ownerID string) (string, error) {
	f.lastOwner = ownerID
	return "owner_tok_12345678901234567890123456789012", nil
}
func (f *fakeOwnerOrch) RevokeExperimentShareLinkByOwner(experimentID, ownerID string) error {
	f.revokedBy = ownerID
	return nil
}

func TestExperimentHistoryOwnerScopingAndJWTRoleGuard(t *testing.T) {
	ownerFake := &fakeOwnerOrch{FakeOrch: &FakeOrch{items: makeFakeItems(5)}}

	// Viewer JWT cannot share or revoke
	shareHandler := ExperimentHistoryShareHandler(ownerFake)
	viewerPost := httptest.NewRequest(http.MethodPost, "/experiments/history/share?id=exp-1", nil)
	viewerPost = viewerPost.WithContext(contextWithAPI(viewerPost.Context(), models.APIContext{UserID: "user-viewer", Role: "viewer"}))
	viewerRes := httptest.NewRecorder()
	shareHandler(viewerRes, viewerPost)
	if viewerRes.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for viewer JWT share, got %d", viewerRes.Code)
	}

	// Engineer JWT routes through owner-scoped history
	histHandler := ExperimentHistoryHandler(ownerFake)
	engHist := httptest.NewRequest(http.MethodGet, "/experiments/history?limit=10&offset=0", nil)
	engHist = engHist.WithContext(contextWithAPI(engHist.Context(), models.APIContext{UserID: "user-alice", Role: "engineer"}))
	histRes := httptest.NewRecorder()
	histHandler(histRes, engHist)
	if histRes.Code != http.StatusOK || ownerFake.lastOwner != "user-alice" {
		t.Fatalf("expected 200 and lastOwner=user-alice, got %d / %q", histRes.Code, ownerFake.lastOwner)
	}

	// Engineer JWT routes share + revoke through owner-scoped methods
	ownerFake.lastOwner = ""
	engShare := httptest.NewRequest(http.MethodPost, "/experiments/history/share?id=exp-1", nil)
	engShare = engShare.WithContext(contextWithAPI(engShare.Context(), models.APIContext{UserID: "user-alice", Role: "engineer"}))
	engShareRes := httptest.NewRecorder()
	shareHandler(engShareRes, engShare)
	if engShareRes.Code != http.StatusOK || ownerFake.lastOwner != "user-alice" {
		t.Fatalf("expected 200 and owner-scoped share for user-alice, got %d / %q", engShareRes.Code, ownerFake.lastOwner)
	}

	engDel := httptest.NewRequest(http.MethodDelete, "/experiments/history/share?id=exp-1", nil)
	engDel = engDel.WithContext(contextWithAPI(engDel.Context(), models.APIContext{UserID: "user-alice", Role: "engineer"}))
	engDelRes := httptest.NewRecorder()
	shareHandler(engDelRes, engDel)
	if engDelRes.Code != http.StatusNoContent || ownerFake.revokedBy != "user-alice" {
		t.Fatalf("expected 204 and owner-scoped revoke for user-alice, got %d / %q", engDelRes.Code, ownerFake.revokedBy)
	}
}

func TestMLScopedProxyHandlerTenantInjection(t *testing.T) {
	var gotQuery string
	var gotToken string
	var gotPath string
	mlSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotQuery = r.URL.RawQuery
		gotToken = r.Header.Get("x-ml-internal-token")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[]`))
	}))
	defer mlSrv.Close()

	t.Setenv("ML_INTERNAL_TOKEN", "ml-secret-123")
	h := MLScopedProxyHandler(mlSrv.URL)

	// Disallowed path
	badReq := httptest.NewRequest(http.MethodGet, "/ml/admin", nil)
	badRes := httptest.NewRecorder()
	h(badRes, badReq)
	if badRes.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for disallowed ML path, got %d", badRes.Code)
	}

	// Non-admin JWT overwrites spoofed owner_id
	engReq := httptest.NewRequest(http.MethodGet, "/ml/predict/latest?limit=15&owner_id=spoofed", nil)
	engReq = engReq.WithContext(contextWithAPI(engReq.Context(), models.APIContext{UserID: "alice-id", Role: "engineer"}))
	engRes := httptest.NewRecorder()
	h(engRes, engReq)
	if engRes.Code != http.StatusOK || gotPath != "/api/predict/latest" || gotToken != "ml-secret-123" {
		t.Fatalf("unexpected proxy result code=%d path=%q token=%q", engRes.Code, gotPath, gotToken)
	}
	if !strings.Contains(gotQuery, "owner_id=alice-id") || strings.Contains(gotQuery, "spoofed") {
		t.Fatalf("expected owner_id=alice-id without spoofed, got %q", gotQuery)
	}

	// API key caller scopes by api_key_id
	keyReq := httptest.NewRequest(http.MethodGet, "/ml/forecast?steps=5", nil)
	keyReq = keyReq.WithContext(contextWithAPI(keyReq.Context(), models.APIContext{KeyID: "key-99", Role: "viewer"}))
	keyRes := httptest.NewRecorder()
	h(keyRes, keyReq)
	if keyRes.Code != http.StatusOK || !strings.Contains(gotQuery, "api_key_id=key-99") {
		t.Fatalf("expected api_key_id=key-99, got code=%d query=%q", keyRes.Code, gotQuery)
	}

	// Admin caller is unscoped
	admReq := httptest.NewRequest(http.MethodGet, "/ml/explain/global", nil)
	admReq = admReq.WithContext(contextWithAPI(admReq.Context(), models.APIContext{UserID: "admin-1", Role: "admin"}))
	admRes := httptest.NewRecorder()
	h(admRes, admReq)
	if admRes.Code != http.StatusOK || strings.Contains(gotQuery, "owner_id") || strings.Contains(gotQuery, "api_key_id") {
		t.Fatalf("expected unscoped admin query, got %q", gotQuery)
	}
}
