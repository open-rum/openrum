package metadata

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"openrum/internal/capture"
	"openrum/internal/config"
	"openrum/internal/filter"
	"openrum/internal/replay"
)

var ErrInvalidProjectConfig = errors.New("invalid project SDK configuration")

type ProjectSDKConfig struct {
	ProjectID           uuid.UUID  `json:"projectId"`
	Version             int64      `json:"version"`
	EffectiveAt         time.Time  `json:"effectiveAt"`
	EventSampleRate     float64    `json:"eventSampleRate"`
	APISampleRate       float64    `json:"apiSampleRate"`
	ErrorSampleRate     float64    `json:"errorSampleRate"`
	ResourceSampleRate  float64    `json:"resourceSampleRate"`
	EmergencySampleRate *float64   `json:"emergencySampleRate,omitempty"`
	EmergencyExpiresAt  *time.Time `json:"emergencyExpiresAt,omitempty"`
	// Filters carries only the rules a browser should act on. The consumer
	// applies the full set, so this is a bandwidth optimisation rather than
	// the authoritative copy.
	Filters filter.Settings `json:"filters"`
	// APICapture is the browser's view of the project's header capture rules.
	// Empty for a project that never opted in, which tells the SDK to read no
	// header at all.
	APICapture capture.Settings `json:"apiCapture"`
	// ErrorDedupeWindowMs and MaxErrorsPerMinute override the Browser SDK's
	// error limits. Nil when the project kept the SDK's own values.
	ErrorDedupeWindowMs *int32 `json:"errorDedupeWindowMs,omitempty"`
	MaxErrorsPerMinute  *int32 `json:"maxErrorsPerMinute,omitempty"`
	// Replay holds the project's stored Session Replay settings. The SDK config
	// handler projects it with live object-storage readiness and storage pressure.
	Replay replay.Settings `json:"replay"`
}

type ProjectRetentionPolicy struct {
	RawDays       int
	AggregateDays int
	ReplayDays    int
}

type ProjectConfigRepository struct{ database *sql.DB }

func NewProjectConfigRepository(database *sql.DB) *ProjectConfigRepository {
	return &ProjectConfigRepository{database: database}
}

func (repository *ProjectConfigRepository) Get(ctx context.Context, projectID uuid.UUID, now time.Time) (ProjectSDKConfig, error) {
	var config ProjectSDKConfig
	var filters, captureRules, replaySettings []byte
	err := repository.database.QueryRowContext(ctx, `SELECT id,sdk_config_version,sdk_config_effective_at,
		event_sample_rate,api_sample_rate,error_sample_rate,resource_sample_rate,emergency_sample_rate,emergency_expires_at,inbound_filters,api_capture_rules,
		error_dedupe_window_ms,max_errors_per_minute,replay_settings
		FROM projects WHERE id=$1 AND status='active'`, projectID).Scan(&config.ProjectID, &config.Version,
		&config.EffectiveAt, &config.EventSampleRate, &config.APISampleRate, &config.ErrorSampleRate, &config.ResourceSampleRate,
		&config.EmergencySampleRate, &config.EmergencyExpiresAt, &filters, &captureRules,
		&config.ErrorDedupeWindowMs, &config.MaxErrorsPerMinute, &replaySettings)
	if errors.Is(err, sql.ErrNoRows) {
		return ProjectSDKConfig{}, ErrNotFound
	}
	if err != nil {
		return ProjectSDKConfig{}, err
	}
	stored, err := decodeFilterSettings(filters)
	if err != nil {
		return ProjectSDKConfig{}, err
	}
	config.Filters = stored.ClientEnforced()
	storedCapture, err := decodeCaptureSettings(captureRules)
	if err != nil {
		return ProjectSDKConfig{}, err
	}
	config.APICapture = storedCapture.ClientProjection()
	storedReplay, err := decodeReplaySettings(replaySettings)
	if err != nil {
		return ProjectSDKConfig{}, err
	}
	config.Replay = storedReplay
	config.EffectiveAt = config.EffectiveAt.UTC()
	if config.EmergencyExpiresAt != nil {
		expires := config.EmergencyExpiresAt.UTC()
		config.EmergencyExpiresAt = &expires
	}
	if config.EmergencyExpiresAt == nil || !now.UTC().Before(*config.EmergencyExpiresAt) {
		config.EmergencySampleRate, config.EmergencyExpiresAt = nil, nil
	}
	return config, nil
}

func (repository *ProjectConfigRepository) GetRetentionPolicy(
	ctx context.Context,
	projectID uuid.UUID,
	definitions []config.SystemSettingDefinition,
) (ProjectRetentionPolicy, error) {
	var projectRawDays int
	if err := repository.database.QueryRowContext(ctx,
		"SELECT retention_days FROM projects WHERE id=$1 AND status='active'", projectID,
	).Scan(&projectRawDays); errors.Is(err, sql.ErrNoRows) {
		return ProjectRetentionPolicy{}, ErrNotFound
	} else if err != nil {
		return ProjectRetentionPolicy{}, fmt.Errorf("read project retention override: %w", err)
	}

	return repository.retentionPolicy(ctx, projectRawDays, definitions)
}

// DefaultRetentionPolicy resolves the instance and deployment defaults before
// a new project has a stored raw retention period.
func (repository *ProjectConfigRepository) DefaultRetentionPolicy(ctx context.Context, definitions []config.SystemSettingDefinition) (ProjectRetentionPolicy, error) {
	return repository.retentionPolicy(ctx, 0, definitions)
}

func (repository *ProjectConfigRepository) retentionPolicy(ctx context.Context, projectRawDays int, definitions []config.SystemSettingDefinition) (ProjectRetentionPolicy, error) {
	instanceSettings, err := NewInstanceSettingRepository(repository.database).List(ctx)
	if err != nil {
		return ProjectRetentionPolicy{}, fmt.Errorf("read instance retention settings: %w", err)
	}
	stored := make([]config.StoredSystemSetting, 0, len(instanceSettings))
	for _, setting := range instanceSettings {
		stored = append(stored, config.StoredSystemSetting{
			ID: config.SettingID{Namespace: setting.Namespace, Key: setting.Key}, Value: setting.Value,
			Version: setting.Version, UpdatedAt: setting.UpdatedAt,
		})
	}
	return resolveProjectRetentionPolicy(projectRawDays, definitions, stored)
}

func resolveProjectRetentionPolicy(
	projectRawDays int,
	definitions []config.SystemSettingDefinition,
	stored []config.StoredSystemSetting,
) (ProjectRetentionPolicy, error) {
	rawID := config.SettingID{Namespace: "retention", Key: "rawDays"}
	aggregateID := config.SettingID{Namespace: "retention", Key: "aggregateDays"}
	replayID := config.SettingID{Namespace: "retention", Key: "replayDays"}
	var overrides map[config.SettingID]json.RawMessage
	if projectRawDays != 0 {
		override, err := json.Marshal(projectRawDays)
		if err != nil {
			return ProjectRetentionPolicy{}, err
		}
		overrides = map[config.SettingID]json.RawMessage{rawID: override}
	}
	resolved := config.ResolveSystemSettings(definitions, stored, overrides)
	policy := ProjectRetentionPolicy{ReplayDays: replay.DefaultRetentionDays}
	replayDefined := false
	for _, setting := range resolved {
		switch setting.ID {
		case rawID:
			if err := json.Unmarshal(setting.Value, &policy.RawDays); err != nil {
				return ProjectRetentionPolicy{}, fmt.Errorf("decode effective raw retention: %w", err)
			}
		case aggregateID:
			if err := json.Unmarshal(setting.Value, &policy.AggregateDays); err != nil {
				return ProjectRetentionPolicy{}, fmt.Errorf("decode effective aggregate retention: %w", err)
			}
		case replayID:
			replayDefined = true
			if err := json.Unmarshal(setting.Value, &policy.ReplayDays); err != nil {
				return ProjectRetentionPolicy{}, fmt.Errorf("decode effective replay retention: %w", err)
			}
		}
	}
	if policy.RawDays < 1 || policy.RawDays > 90 || policy.AggregateDays < 1 || policy.AggregateDays > 730 ||
		(replayDefined && (policy.ReplayDays < 1 || policy.ReplayDays > 90)) {
		return ProjectRetentionPolicy{}, fmt.Errorf("effective retention policy is incomplete or outside supported bounds")
	}
	return policy, nil
}

func (repository *ProjectConfigRepository) SetEmergency(ctx context.Context, actorID, projectID uuid.UUID, rate *float64, expiresAt *time.Time) (ProjectSDKConfig, error) {
	now := time.Now().UTC()
	if (rate == nil) != (expiresAt == nil) || rate != nil && (*rate < 0 || *rate > 1 || !expiresAt.After(now) || expiresAt.After(now.Add(24*time.Hour))) {
		return ProjectSDKConfig{}, ErrInvalidProjectConfig
	}
	transaction, err := repository.database.BeginTx(ctx, nil)
	if err != nil {
		return ProjectSDKConfig{}, err
	}
	defer func() { _ = transaction.Rollback() }()
	var organizationID uuid.UUID
	err = transaction.QueryRowContext(ctx, "SELECT organization_id FROM projects WHERE id=$1 FOR UPDATE", projectID).Scan(&organizationID)
	if errors.Is(err, sql.ErrNoRows) {
		return ProjectSDKConfig{}, ErrNotFound
	}
	if err != nil {
		return ProjectSDKConfig{}, err
	}
	actorRole, err := lockMembership(ctx, transaction, organizationID, actorID)
	if err != nil {
		return ProjectSDKConfig{}, err
	}
	if !canManageProjectSettings(actorRole) {
		return ProjectSDKConfig{}, ErrForbidden
	}
	if _, err := transaction.ExecContext(ctx, `UPDATE projects SET emergency_sample_rate=$1,emergency_expires_at=$2,
		sdk_config_version=sdk_config_version+1,sdk_config_effective_at=$3,updated_at=now() WHERE id=$4`,
		rate, expiresAt, now, projectID); err != nil {
		return ProjectSDKConfig{}, fmt.Errorf("update emergency SDK configuration: %w", err)
	}
	if err := insertAudit(ctx, transaction, organizationID, actorID, "project.sdk_config.emergency_updated", "project", projectID); err != nil {
		return ProjectSDKConfig{}, err
	}
	if err := transaction.Commit(); err != nil {
		return ProjectSDKConfig{}, err
	}
	return repository.Get(ctx, projectID, now)
}
