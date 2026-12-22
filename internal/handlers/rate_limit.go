package handlers

import (
	"crypto/subtle"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

type rateBucket struct {
	count int
	reset time.Time
}

// RateLimit enforces a per-IP fixed-window limit without trusting spoofable forwarding headers.
func RateLimit(maxReqs int, window time.Duration, next http.HandlerFunc) http.HandlerFunc {
	var mu sync.Mutex
	buckets := make(map[string]*rateBucket)

	return func(w http.ResponseWriter, r *http.Request) {
		if maxReqs <= 0 || window <= 0 {
			next(w, r)
			return
		}
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil || host == "" {
			host = r.RemoteAddr
		}
		now := time.Now()

		mu.Lock()
		if len(buckets) > 1000 {
			for k, b := range buckets {
				if now.After(b.reset) {
					delete(buckets, k)
				}
			}
		}
		b, ok := buckets[host]
		if !ok || now.After(b.reset) {
			b = &rateBucket{count: 0, reset: now.Add(window)}
			buckets[host] = b
		}
		b.count++
		allowed := b.count <= maxReqs
		retryAfter := int(time.Until(b.reset).Seconds()) + 1
		mu.Unlock()

		if !allowed {
			if retryAfter < 1 {
				retryAfter = 1
			}
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			http.Error(w, "too many requests", http.StatusTooManyRequests)
			return
		}
		next(w, r)
	}
}

// OptionalCollectorOrAPIKey leaves collector/status routes open when COLLECTOR_INGEST_TOKEN is unset
// (for zero-friction local dev), and requires either a matching x-collector-token or a valid API key when set.
func OptionalCollectorOrAPIKey(store APIKeyStore, collectorToken string, action string, next http.HandlerFunc) http.HandlerFunc {
	expected := strings.TrimSpace(collectorToken)
	return func(w http.ResponseWriter, r *http.Request) {
		if expected == "" {
			next(w, r)
			return
		}
		provided := strings.TrimSpace(r.Header.Get("x-collector-token"))
		if len(provided) == len(expected) && subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) == 1 {
			next(w, r)
			return
		}
		RequireAPIKey(store, []string{"viewer", "engineer", "admin"}, action, next)(w, r)
	}
}
