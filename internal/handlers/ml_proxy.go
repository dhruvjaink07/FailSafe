package handlers

import (
	"io"
	"net/http"
	"net/url"
	"os"
	"time"
)

var mlProxyClient = &http.Client{Timeout: 30 * time.Second}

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
