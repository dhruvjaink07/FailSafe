package handlers

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/dhruvjaink07/failsafe/internal/models"
)

var mlProxyClient = &http.Client{Timeout: 30 * time.Second}

var allowedMLPaths = map[string]bool{
	"/ml/health":         true,
	"/ml/predict/latest": true,
	"/ml/forecast":       true,
	"/ml/explain/global": true,
	"/ml/explain/local":  true,
}

func mlTargetURL(mlAPIURL, reqPath, rawQuery string, apiCtx models.APIContext) (string, error) {
	if !allowedMLPaths[reqPath] {
		return "", fmt.Errorf("ml endpoint not allowed")
	}
	backendPath := "/api/" + strings.TrimPrefix(reqPath, "/ml/")
	target, err := url.Parse(strings.TrimRight(mlAPIURL, "/") + backendPath)
	if err != nil {
		return "", err
	}
	q, _ := url.ParseQuery(rawQuery)
	q.Del("owner_id")
	q.Del("api_key_id")
	if apiCtx.UserID != "" && !roleAllowed(apiCtx.Role, []string{"admin"}) {
		q.Set("owner_id", apiCtx.UserID)
	} else if apiCtx.KeyID != "" && !roleAllowed(apiCtx.Role, []string{"admin"}) {
		q.Set("api_key_id", apiCtx.KeyID)
	}
	target.RawQuery = q.Encode()
	return target.String(), nil
}

// MLScopedProxyHandler authenticates /ml/* via Go and forwards tenant-scoped requests to Flask.
func MLScopedProxyHandler(mlAPIURL string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		apiCtx, _ := APIContextFromRequest(r)
		targetURL, err := mlTargetURL(mlAPIURL, r.URL.Path, r.URL.RawQuery, apiCtx)
		if err != nil {
			http.Error(w, err.Error(), http.StatusForbidden)
			return
		}

		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, targetURL, nil)
		if err != nil {
			http.Error(w, "failed to create proxy request", http.StatusInternalServerError)
			return
		}
		if tok := strings.TrimSpace(os.Getenv("ML_INTERNAL_TOKEN")); tok != "" {
			req.Header.Set("x-ml-internal-token", tok)
		}

		resp, err := mlProxyClient.Do(req)
		if err != nil {
			http.Error(w, "ML API unreachable", http.StatusServiceUnavailable)
			return
		}
		defer resp.Body.Close()

		for k, vv := range resp.Header {
			for _, v := range vv {
				w.Header().Add(k, v)
			}
		}
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
	}
}

// MLProxyHandler proxies requests to the Python ML API running on port 5000.
func MLProxyHandler(mlAPIURL string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// shortcut: set CORS_ALLOWED_ORIGIN in prod instead of allowing wildcard
		allowOrigin := os.Getenv("CORS_ALLOWED_ORIGIN")
		if allowOrigin == "" {
			allowOrigin = "*"
		}
		w.Header().Set("Access-Control-Allow-Origin", allowOrigin)
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusOK)
			return
		}

		target, err := url.Parse(mlAPIURL + r.URL.Path)
		if err != nil {
			http.Error(w, "invalid ML API URL", http.StatusInternalServerError)
			return
		}
		target.RawQuery = r.URL.RawQuery

		req, err := http.NewRequest(r.Method, target.String(), r.Body)
		if err != nil {
			http.Error(w, "failed to create proxy request", http.StatusInternalServerError)
			return
		}
		req.Header = r.Header

		resp, err := mlProxyClient.Do(req)
		if err != nil {
			http.Error(w, "failed to reach ML API (is it running?)", http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()

		for k, vv := range resp.Header {
			for _, v := range vv {
				w.Header().Add(k, v)
			}
		}
		w.WriteHeader(resp.StatusCode)
		io.Copy(w, resp.Body)
	}
}
