package storage

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/dhruvjaink07/failsafe/internal/models"
	"github.com/google/uuid"
)

func GenerateAPIKey(environment, role, name string) (string, string) {
	entropy := make([]byte, 32)
	_, _ = rand.Read(entropy)

	parts := []string{"fs", normalizePart(environment), normalizePart(role)}
	if normalizedName := normalizePart(name); normalizedName != "" {
		parts = append(parts, normalizedName)
	}
	parts = append(parts, hex.EncodeToString(entropy))

	raw := strings.Join(parts, "_")
	hash := sha256.Sum256([]byte(raw))
	return raw, hex.EncodeToString(hash[:])
}

func MaskAPIKey(raw string) string {
	if len(raw) <= 12 {
		return "fs_****"
	}
	return raw[:10] + "..." + raw[len(raw)-4:]
}

func normalizePart(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	value = strings.ReplaceAll(value, " ", "-")
	value = strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return -1
	}, value)
	return strings.Trim(value, "-_")
}

func (p *Postgres) CreateAPIKey(environment, role, name, ownerID string) (string, error) {
	return p.CreateAPIKeyWithExpiry(environment, role, name, ownerID, nil)
}

func (p *Postgres) CreateAPIKeyWithExpiry(environment, role, name, ownerID string, expiresAt *time.Time) (string, error) {
	raw, hashHex := GenerateAPIKey(environment, role, name)
	prefix := MaskAPIKey(raw)
	keyID := uuid.New()
	cleanName := strings.TrimSpace(name)

	if strings.TrimSpace(ownerID) == "" {
		_, err := p.Pool.Exec(context.Background(), `
			INSERT INTO api_keys (id, key_hash, key_prefix, name, environment, role, expires_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
		`, keyID, hashHex, prefix, cleanName, strings.TrimSpace(environment), strings.TrimSpace(role), expiresAt)
		if err != nil {
			return "", err
		}
	} else {
		_, err := p.Pool.Exec(context.Background(), `
			INSERT INTO api_keys (id, key_hash, key_prefix, name, environment, role, owner_id, expires_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		`, keyID, hashHex, prefix, cleanName, strings.TrimSpace(environment), strings.TrimSpace(role), ownerID, expiresAt)
		if err != nil {
			return "", err
		}
	}

	return raw, nil
}

func (p *Postgres) LookupAPIKeyByHash(hashHex string) (*models.APIKey, error) {
	var apiKey models.APIKey
	err := p.Pool.QueryRow(context.Background(), `
		SELECT id, key_hash, COALESCE(key_prefix, ''), COALESCE(name, ''), environment, role, COALESCE(owner_id::text, ''), COALESCE(usage_count, 0), last_used_at, expires_at, revoked_at, created_at
		FROM api_keys
		WHERE key_hash = $1
	`, strings.TrimSpace(hashHex)).Scan(
		&apiKey.ID,
		&apiKey.KeyHash,
		&apiKey.KeyPrefix,
		&apiKey.Name,
		&apiKey.Environment,
		&apiKey.Role,
		&apiKey.OwnerID,
		&apiKey.UsageCount,
		&apiKey.LastUsedAt,
		&apiKey.ExpiresAt,
		&apiKey.RevokedAt,
		&apiKey.CreatedAt,
	)
	if err != nil {
		return nil, err
	}

	return &apiKey, nil
}

func (p *Postgres) CountAPIKeys() (int, error) {
	var count int
	err := p.Pool.QueryRow(context.Background(), `SELECT COUNT(1) FROM api_keys`).Scan(&count)
	if err != nil {
		return 0, err
	}
	return count, nil
}

func (p *Postgres) ListAPIKeys(environment string) ([]models.APIKey, error) {
	var rows pgx.Rows
	var err error
	if strings.TrimSpace(environment) == "" {
		rows, err = p.Pool.Query(context.Background(), `
			SELECT id, key_hash, COALESCE(key_prefix, ''), COALESCE(name, ''), environment, role, COALESCE(owner_id::text, ''), COALESCE(usage_count, 0), last_used_at, expires_at, revoked_at, created_at
			FROM api_keys WHERE revoked_at IS NULL ORDER BY created_at DESC
		`)
	} else {
		rows, err = p.Pool.Query(context.Background(), `
			SELECT id, key_hash, COALESCE(key_prefix, ''), COALESCE(name, ''), environment, role, COALESCE(owner_id::text, ''), COALESCE(usage_count, 0), last_used_at, expires_at, revoked_at, created_at
			FROM api_keys WHERE environment = $1 AND revoked_at IS NULL ORDER BY created_at DESC
		`, strings.TrimSpace(environment))
	}
	if err != nil {
		return nil, err
	}
	return scanAPIKeys(rows)
}

func (p *Postgres) ListAPIKeysByOwner(ownerID, environment string) ([]models.APIKey, error) {
	var rows pgx.Rows
	var err error
	if strings.TrimSpace(environment) == "" {
		rows, err = p.Pool.Query(context.Background(), `
			SELECT id, key_hash, COALESCE(key_prefix, ''), COALESCE(name, ''), environment, role, COALESCE(owner_id::text, ''), COALESCE(usage_count, 0), last_used_at, expires_at, revoked_at, created_at
			FROM api_keys WHERE owner_id = $1::uuid AND revoked_at IS NULL ORDER BY created_at DESC
		`, strings.TrimSpace(ownerID))
	} else {
		rows, err = p.Pool.Query(context.Background(), `
			SELECT id, key_hash, COALESCE(key_prefix, ''), COALESCE(name, ''), environment, role, COALESCE(owner_id::text, ''), COALESCE(usage_count, 0), last_used_at, expires_at, revoked_at, created_at
			FROM api_keys WHERE owner_id = $1::uuid AND environment = $2 AND revoked_at IS NULL ORDER BY created_at DESC
		`, strings.TrimSpace(ownerID), strings.TrimSpace(environment))
	}
	if err != nil {
		return nil, err
	}
	return scanAPIKeys(rows)
}

func scanAPIKeys(rows pgx.Rows) ([]models.APIKey, error) {
	defer rows.Close()
	result := make([]models.APIKey, 0)
	for rows.Next() {
		var k models.APIKey
		if err := rows.Scan(&k.ID, &k.KeyHash, &k.KeyPrefix, &k.Name, &k.Environment, &k.Role, &k.OwnerID, &k.UsageCount, &k.LastUsedAt, &k.ExpiresAt, &k.RevokedAt, &k.CreatedAt); err != nil {
			return nil, err
		}
		result = append(result, k)
	}
	if rows.Err() != nil {
		return nil, rows.Err()
	}
	return result, nil
}

func (p *Postgres) PingAPIKeyStore() error {
	if p == nil || p.Pool == nil {
		return fmt.Errorf("postgres not initialized")
	}
	return nil
}

func (p *Postgres) RecordAPIKeyUsage(id string) error {
	if strings.TrimSpace(id) == "" {
		return nil
	}
	_, err := p.Pool.Exec(context.Background(), `
		UPDATE api_keys
		SET usage_count = COALESCE(usage_count, 0) + 1,
		    last_used_at = NOW()
		WHERE id = $1::uuid
	`, strings.TrimSpace(id))
	return err
}

func (p *Postgres) RecordAPIKeyUsageEvent(id, action, endpoint string, statusCode int) error {
	cleanID := strings.TrimSpace(id)
	if cleanID == "" {
		return nil
	}
	if statusCode <= 0 {
		statusCode = 200
	}
	ctx := context.Background()
	if err := p.RecordAPIKeyUsage(cleanID); err != nil {
		return err
	}
	_, err := p.Pool.Exec(ctx, `
		INSERT INTO api_key_usage_events (api_key_id, action, endpoint, status_code)
		VALUES ($1::uuid, $2, $3, $4)
	`, cleanID, strings.TrimSpace(action), strings.TrimSpace(endpoint), statusCode)
	return err
}

func (p *Postgres) GetAPIKeyUsageSummary(id string, windowHours int) (map[string]interface{}, error) {
	cleanID := strings.TrimSpace(id)
	if cleanID == "" {
		return nil, fmt.Errorf("api key id required")
	}
	if windowHours <= 0 {
		windowHours = 24
	}
	if windowHours > 720 {
		windowHours = 720
	}
	ctx := context.Background()

	var total, errorsCount int
	err := p.Pool.QueryRow(ctx, `
		SELECT
			COUNT(*)::int,
			COALESCE(SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END), 0)::int
		FROM api_key_usage_events
		WHERE api_key_id = $1::uuid
		  AND created_at >= NOW() - make_interval(hours => $2)
	`, cleanID, windowHours).Scan(&total, &errorsCount)
	if err != nil {
		return nil, err
	}

	byActionRows, err := p.Pool.Query(ctx, `
		SELECT
			action,
			endpoint,
			COUNT(*)::int AS count,
			COALESCE(SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END), 0)::int AS error_count,
			MAX(created_at) AS last_seen
		FROM api_key_usage_events
		WHERE api_key_id = $1::uuid
		  AND created_at >= NOW() - make_interval(hours => $2)
		GROUP BY action, endpoint
		ORDER BY count DESC, last_seen DESC
		LIMIT 25
	`, cleanID, windowHours)
	if err != nil {
		return nil, err
	}
	defer byActionRows.Close()

	byAction := make([]map[string]interface{}, 0)
	for byActionRows.Next() {
		var action, endpoint string
		var count, errCnt int
		var lastSeen time.Time
		if err := byActionRows.Scan(&action, &endpoint, &count, &errCnt, &lastSeen); err != nil {
			return nil, err
		}
		byAction = append(byAction, map[string]interface{}{
			"action":      action,
			"endpoint":    endpoint,
			"count":       count,
			"error_count": errCnt,
			"last_seen":   lastSeen,
		})
	}
	if err := byActionRows.Err(); err != nil {
		return nil, err
	}

	recentRows, err := p.Pool.Query(ctx, `
		SELECT action, endpoint, status_code, created_at
		FROM api_key_usage_events
		WHERE api_key_id = $1::uuid
		  AND created_at >= NOW() - make_interval(hours => $2)
		ORDER BY created_at DESC
		LIMIT 20
	`, cleanID, windowHours)
	if err != nil {
		return nil, err
	}
	defer recentRows.Close()

	recent := make([]map[string]interface{}, 0)
	for recentRows.Next() {
		var action, endpoint string
		var statusCode int
		var createdAt time.Time
		if err := recentRows.Scan(&action, &endpoint, &statusCode, &createdAt); err != nil {
			return nil, err
		}
		recent = append(recent, map[string]interface{}{
			"action":      action,
			"endpoint":    endpoint,
			"status_code": statusCode,
			"created_at":  createdAt,
		})
	}
	if err := recentRows.Err(); err != nil {
		return nil, err
	}

	return map[string]interface{}{
		"window_hours":   windowHours,
		"total_requests": total,
		"error_requests": errorsCount,
		"by_action":      byAction,
		"recent":         recent,
	}, nil
}

func (p *Postgres) IsAPIKeyOwnedBy(id, ownerID string) (bool, error) {
	if strings.TrimSpace(id) == "" || strings.TrimSpace(ownerID) == "" {
		return false, nil
	}
	var exists bool
	err := p.Pool.QueryRow(context.Background(), `
		SELECT EXISTS(SELECT 1 FROM api_keys WHERE id = $1::uuid AND owner_id = $2::uuid)
	`, strings.TrimSpace(id), strings.TrimSpace(ownerID)).Scan(&exists)
	return exists, err
}

// RevokeAPIKey soft-revokes an API key so linked experiments remain owned by the user.
func (p *Postgres) RevokeAPIKey(id string) error {
	_, err := p.Pool.Exec(context.Background(), `UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL`, id)
	return err
}

// RotateAPIKey generates a new raw key and replaces the stored hash and masked prefix for an active key.
func (p *Postgres) RotateAPIKey(id string) (string, error) {
	var env, role, name string
	err := p.Pool.QueryRow(context.Background(), `SELECT environment, role, COALESCE(name, '') FROM api_keys WHERE id = $1 AND revoked_at IS NULL`, id).Scan(&env, &role, &name)
	if err != nil {
		return "", err
	}
	raw, hashHex := GenerateAPIKey(env, role, name)
	prefix := MaskAPIKey(raw)
	_, err = p.Pool.Exec(context.Background(), `UPDATE api_keys SET key_hash = $1, key_prefix = $2 WHERE id = $3 AND revoked_at IS NULL`, hashHex, prefix, id)
	if err != nil {
		return "", err
	}
	return raw, nil
}
