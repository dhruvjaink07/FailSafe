package orchestrator

import (
	"testing"

	"github.com/dhruvjaink07/failsafe/internal/models"
)

func TestComputeFrontendScoreIncludesErrorsAndAPICalls(t *testing.T) {
	clean := models.FrontendMetrics{
		Phase: "baseline",
		Page:  "/",
	}
	clean.Metrics.LCP = 500
	clean.Metrics.CLS = 0.01
	clean.Metrics.INP = 50
	clean.APICalls = []struct {
		URL      string  `json:"url"`
		Duration float64 `json:"duration"`
		Status   int     `json:"status"`
	}{
		{URL: "/api/ok", Duration: 120, Status: 200},
	}

	degraded := models.FrontendMetrics{
		Phase: "injecting",
		Page:  "/checkout",
	}
	degraded.Metrics.LCP = 500
	degraded.Metrics.CLS = 0.01
	degraded.Metrics.INP = 50
	degraded.Metrics.LongTasks = 5
	degraded.Metrics.Errors = 3
	degraded.Metrics.UnhandledRejections = 2
	degraded.APICalls = []struct {
		URL      string  `json:"url"`
		Duration float64 `json:"duration"`
		Status   int     `json:"status"`
	}{
		{URL: "/api/pay", Duration: 1800, Status: 500},
		{URL: "/api/cart", Duration: 900, Status: 0},
	}

	cleanScore := computeFrontendScore([]models.FrontendMetrics{clean})["score"].(float64)
	mixed := computeFrontendScore([]models.FrontendMetrics{clean, degraded})
	mixedScore := mixed["score"].(float64)

	if mixedScore >= cleanScore {
		t.Fatalf("expected errors/long tasks/failed APIs to lower score: clean=%.2f mixed=%.2f", cleanScore, mixedScore)
	}

	breakdown := mixed["breakdown"].(map[string]interface{})
	if breakdown["errors"] != 3 || breakdown["unhandled_rejections"] != 2 || breakdown["long_tasks"] != 5 {
		t.Fatalf("unexpected error/task breakdown: %+v", breakdown)
	}
	if breakdown["api_calls_total"] != 3 || breakdown["api_calls_failed"] != 2 {
		t.Fatalf("unexpected api call breakdown: %+v", breakdown)
	}
	if breakdown["samples_count"] != 2 {
		t.Fatalf("expected samples_count=2, got %v", breakdown["samples_count"])
	}
}
