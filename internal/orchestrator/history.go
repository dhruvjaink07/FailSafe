package orchestrator

import "errors"

func (o *Orchestrator) GetExperimentHistory(apiKeyID string, limit int, offset int) ([]map[string]interface{}, error) {
	if o.db == nil {
		return nil, errors.New("storage not configured")
	}
	return o.db.GetExperimentHistoryByAPIKey(apiKeyID, limit, offset)
}

func (o *Orchestrator) GetExperimentHistoryCount(apiKeyID string) (int, error) {
	if o.db == nil {
		return 0, errors.New("storage not configured")
	}
	return o.db.GetExperimentHistoryCountByAPIKey(apiKeyID)
}

func (o *Orchestrator) GetExperimentHistoryDetail(apiKeyID string, experimentID string) (map[string]interface{}, error) {
	if o.db == nil {
		return nil, errors.New("storage not configured")
	}
	return o.db.GetExperimentHistoryDetailByAPIKey(apiKeyID, experimentID)
}

func (o *Orchestrator) CreateExperimentShareLink(apiKeyID string, experimentID string) (string, error) {
	if o.db == nil {
		return "", errors.New("storage not configured")
	}
	return o.db.CreateExperimentShareLink(experimentID, apiKeyID)
}

func (o *Orchestrator) RevokeExperimentShareLink(apiKeyID string, experimentID string) error {
	if o.db == nil {
		return errors.New("storage not configured")
	}
	return o.db.RevokeExperimentShareLink(experimentID, apiKeyID)
}

func (o *Orchestrator) GetSharedExperiment(shareToken string) (map[string]interface{}, error) {
	if o.db == nil {
		return nil, errors.New("storage not configured")
	}
	return o.db.GetSharedExperiment(shareToken)
}

func (o *Orchestrator) GetExperimentHistoryByOwner(ownerID string, limit int, offset int) ([]map[string]interface{}, error) {
	if o.db == nil {
		return nil, errors.New("storage not configured")
	}
	return o.db.GetExperimentHistoryByOwner(ownerID, limit, offset)
}

func (o *Orchestrator) GetExperimentHistoryCountByOwner(ownerID string) (int, error) {
	if o.db == nil {
		return 0, errors.New("storage not configured")
	}
	return o.db.GetExperimentHistoryCountByOwner(ownerID)
}

func (o *Orchestrator) GetExperimentHistoryDetailByOwner(ownerID string, experimentID string) (map[string]interface{}, error) {
	if o.db == nil {
		return nil, errors.New("storage not configured")
	}
	return o.db.GetExperimentHistoryDetailByOwner(ownerID, experimentID)
}

func (o *Orchestrator) CreateExperimentShareLinkByOwner(experimentID, ownerID string) (string, error) {
	if o.db == nil {
		return "", errors.New("storage not configured")
	}
	return o.db.CreateExperimentShareLinkByOwner(experimentID, ownerID)
}

func (o *Orchestrator) RevokeExperimentShareLinkByOwner(experimentID, ownerID string) error {
	if o.db == nil {
		return errors.New("storage not configured")
	}
	return o.db.RevokeExperimentShareLinkByOwner(experimentID, ownerID)
}
