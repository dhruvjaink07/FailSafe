CREATE TABLE IF NOT EXISTS experiments (
    id UUID PRIMARY KEY,
    api_key_id UUID,
    fault_type TEXT,
    state TEXT,
    phase TEXT,
    created_at TIMESTAMP,
    updated_at TIMESTAMP,
    max_intensity INT,
    breaking_intensity INT,
    max_stable_intensity INT,
    baseline JSONB,
    dependency_graph JSONB,
    target_endpoint_map JSONB
);

ALTER TABLE IF EXISTS experiments
    ADD COLUMN IF NOT EXISTS api_key_id UUID;

ALTER TABLE IF EXISTS experiments
    ADD COLUMN IF NOT EXISTS share_token TEXT UNIQUE;

ALTER TABLE IF EXISTS experiments
    ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS api_keys (
    id UUID PRIMARY KEY,
    key_hash TEXT UNIQUE NOT NULL,
    environment TEXT NOT NULL,
    role TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT NOW()
);

ALTER TABLE IF EXISTS api_keys
    ADD COLUMN IF NOT EXISTS owner_id UUID;

ALTER TABLE IF EXISTS api_keys
    ADD COLUMN IF NOT EXISTS name TEXT DEFAULT '';

ALTER TABLE IF EXISTS api_keys
    ADD COLUMN IF NOT EXISTS key_prefix TEXT DEFAULT '';

ALTER TABLE IF EXISTS api_keys
    ADD COLUMN IF NOT EXISTS usage_count BIGINT NOT NULL DEFAULT 0;

ALTER TABLE IF EXISTS api_keys
    ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;

ALTER TABLE IF EXISTS api_keys
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

ALTER TABLE IF EXISTS api_keys
    ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT,
    password_hash TEXT,
    role TEXT,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS metrics_raw (
    id BIGSERIAL PRIMARY KEY,
    experiment_id UUID,
    endpoint TEXT,
    timestamp TIMESTAMP,
    latency_ms BIGINT,
    status INT,
    intensity INT,
    container_cpu FLOAT,
    container_memory FLOAT
);

CREATE TABLE IF NOT EXISTS metrics_aggregated (
    id BIGSERIAL PRIMARY KEY,
    experiment_id UUID,
    endpoint TEXT,
    requests_total INT,
    p50_ms FLOAT,
    p95_ms FLOAT,
    p99_ms FLOAT,
    avg_ms FLOAT,
    stddev_ms FLOAT,
    jitter_ms FLOAT,
    error_rate FLOAT,
    max_failure_streak INT,
    latency_ratio FLOAT,
    error_delta FLOAT,
    stability_score FLOAT,
    impact_order INT,
    degraded BOOLEAN,
    avg_cpu FLOAT,
    max_cpu FLOAT,
    avg_memory FLOAT,
    max_memory FLOAT
);

CREATE TABLE IF NOT EXISTS experiment_summary (
    experiment_id UUID PRIMARY KEY,
    blast_radius FLOAT,
    cascade_depth INT,
    system_severity TEXT,
    total_requests INT
);

CREATE TABLE IF NOT EXISTS android_experiment_summary (
    experiment_id UUID PRIMARY KEY,
    target_package TEXT,
    scenario TEXT,
    failure_type TEXT,
    health_status TEXT,
    severity TEXT,
    crash_reason TEXT,
    recovered BOOLEAN,
    auto_recovered BOOLEAN,
    stable_recovered BOOLEAN,
    manual_intervention_required BOOLEAN,
    running BOOLEAN,
    recovery_time_ms BIGINT,
    first_impact_at TIMESTAMP,
    recovered_at TIMESTAMP,
    crash_rate_percent FLOAT,
    uptime_percent FLOAT,
    anr_detected BOOLEAN,
    warning_signals INT,
    unexpected_restarts INT,
    validation_configured BOOLEAN,
    validation_passed BOOLEAN,
    validation_reasons JSONB,
    summary_result TEXT,
    summary_reason TEXT,
    summary_suggestion TEXT,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS android_experiment_report (
    experiment_id UUID PRIMARY KEY,
    target_package TEXT,
    scenario TEXT,
    report JSONB NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS backend_experiments (
    experiment_id UUID PRIMARY KEY,
    fault_type TEXT,
    state TEXT,
    phase TEXT,
    targets JSONB,
    observed_endpoints JSONB,
    created_at TIMESTAMP,
    updated_at TIMESTAMP
);

ALTER TABLE IF EXISTS backend_experiments
    ADD COLUMN IF NOT EXISTS expected_service_down BOOLEAN DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS android_experiments (
    experiment_id UUID PRIMARY KEY,
    fault_type TEXT,
    state TEXT,
    phase TEXT,
    package_name TEXT,
    activity TEXT,
    apk_path TEXT,
    targets JSONB,
    created_at TIMESTAMP,
    updated_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS frontend_experiments (
    experiment_id UUID PRIMARY KEY,
    fault_type TEXT,
    state TEXT,
    phase TEXT,
    base_url TEXT,
    metrics_endpoint TEXT,
    target_urls JSONB,
    targets JSONB,
    created_at TIMESTAMP,
    updated_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS backend_metrics_raw (
    id BIGSERIAL PRIMARY KEY,
    experiment_id UUID NOT NULL,
    endpoint TEXT,
    timestamp TIMESTAMP,
    latency_ms BIGINT,
    status INT,
    intensity INT,
    container_cpu FLOAT,
    container_memory FLOAT
);

CREATE TABLE IF NOT EXISTS android_metrics_raw (
    id BIGSERIAL PRIMARY KEY,
    experiment_id UUID NOT NULL,
    endpoint TEXT,
    timestamp TIMESTAMP,
    app_state TEXT,
    crash BOOLEAN,
    anr BOOLEAN,
    crash_reason TEXT,
    memory_mb FLOAT,
    frame_drops INT,
    latency_ms BIGINT,
    status INT,
    intensity INT
);

CREATE TABLE IF NOT EXISTS frontend_metrics_raw (
    id BIGSERIAL PRIMARY KEY,
    experiment_id UUID NOT NULL,
    phase TEXT,
    page TEXT,
    lcp FLOAT,
    cls FLOAT,
    inp FLOAT,
    long_tasks INT,
    errors INT,
    unhandled_rejections INT,
    api_calls JSONB,
    event_timestamp BIGINT,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS backend_status_metrics (
    experiment_id UUID PRIMARY KEY,
    state TEXT,
    phase TEXT,
    blast_radius FLOAT,
    cascade_depth INT,
    system_severity TEXT,
    failsafe_score FLOAT,
    status_payload JSONB,
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS android_status_metrics (
    experiment_id UUID PRIMARY KEY,
    state TEXT,
    phase TEXT,
    health_status TEXT,
    severity TEXT,
    recovered BOOLEAN,
    recovery_time_ms BIGINT,
    validation_passed BOOLEAN,
    summary_result TEXT,
    failsafe_score FLOAT,
    status_payload JSONB,
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS frontend_status_metrics (
    experiment_id UUID PRIMARY KEY,
    state TEXT,
    phase TEXT,
    frontend_score FLOAT,
    frontend_status TEXT,
    failsafe_score FLOAT,
    status_payload JSONB,
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_metrics_raw_experiment_id ON metrics_raw (experiment_id);
CREATE INDEX IF NOT EXISTS idx_metrics_aggregated_experiment_id ON metrics_aggregated (experiment_id);
CREATE INDEX IF NOT EXISTS idx_backend_metrics_raw_experiment_id ON backend_metrics_raw (experiment_id);
CREATE INDEX IF NOT EXISTS idx_android_metrics_raw_experiment_id ON android_metrics_raw (experiment_id);
CREATE INDEX IF NOT EXISTS idx_frontend_metrics_raw_experiment_id ON frontend_metrics_raw (experiment_id);
CREATE INDEX IF NOT EXISTS idx_experiments_api_key_id ON experiments (api_key_id);

CREATE TABLE IF NOT EXISTS api_key_usage_events (
    id BIGSERIAL PRIMARY KEY,
    api_key_id UUID NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    status_code INT NOT NULL DEFAULT 200,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_key_usage_events_key_created
    ON api_key_usage_events (api_key_id, created_at DESC);