package handlers

import (
	"net/http"

	"github.com/dhruvjaink07/failsafe/internal/models"
	"github.com/dhruvjaink07/failsafe/internal/orchestrator"
)

type ExperimentService interface {
	StartExperiment(
		faultType string,
		targets []string,
		targetType string,
		observedEndpoints []string,
		observationType string,
		duration int,
		adaptive bool,
		stepIntensity int,
		maxIntensity int,
		deps models.DependencyGraph,
		targetMap map[string][]string,
		scheduledFaults []models.ScheduledFault,
		expected models.ExpectedState,
		androidOptions *orchestrator.AndroidRunOptions,
		androidApp *orchestrator.AndroidAppConfig,
		frontendRun *models.FrontendRunConfig,
		apiCtx *models.APIContext,
	) (*models.Experiment, error)
	GetExperiment(id string) (map[string]interface{}, error)
	StopExperiment(id string) error
	GetBackendMetrics(id string) (interface{}, error)
	GetAndroidMetrics(id string) (interface{}, error)
	GetAndroidStatus(id string) (map[string]interface{}, error)
	GetExperimentTargetType(id string) (string, error)
	GetFrontendMetrics(id string) (interface{}, error)
	GetFrontendFaultCommand(id string) (map[string]interface{}, error)
	GetExperimentHistory(apiKeyID string, limit int, offset int) ([]map[string]interface{}, error)
	GetExperimentHistoryCount(apiKeyID string) (int, error)
	GetExperimentHistoryDetail(apiKeyID string, experimentID string) (map[string]interface{}, error)
	CreateExperimentShareLink(apiKeyID string, experimentID string) (string, error)
	RevokeExperimentShareLink(apiKeyID string, experimentID string) error
	GetSharedExperiment(shareToken string) (map[string]interface{}, error)
	GetBackendLogs(apiKeyID string, experimentID string, tail int) (string, error)
	// StreamBackendLogs streams backend container logs to the provided ResponseWriter.
	StreamBackendLogs(apiKeyID string, experimentID string, tail int, w http.ResponseWriter, format string, follow bool) error
	AddFrontendMetrics(data []models.FrontendMetrics)
	GetLatestSystemMetrics() (map[string]interface{}, error)
	ListExperiments() ([]*models.Experiment, error)
}
