package internal

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"openrum/internal/chtopology"
	"openrum/internal/metadata"
)

type RetentionJobStore interface {
	ClaimRetentionStep(context.Context) (metadata.MaintenanceStep, bool, error)
	CompleteRetentionStep(context.Context, metadata.MaintenanceStep) error
	RetryRetentionStep(context.Context, metadata.MaintenanceStep, error) error
}

type RetentionStepCleaner interface {
	Apply(context.Context, metadata.MaintenanceStep) error
}

type RetentionCleanupJob struct {
	store   RetentionJobStore
	cleaner RetentionStepCleaner
}

func NewRetentionCleanupJob(store RetentionJobStore, cleaner RetentionStepCleaner) *RetentionCleanupJob {
	return &RetentionCleanupJob{store: store, cleaner: cleaner}
}

func (job *RetentionCleanupJob) RunOne(ctx context.Context) (bool, error) {
	step, found, err := job.store.ClaimRetentionStep(ctx)
	if err != nil || !found {
		return false, err
	}
	if err := job.cleaner.Apply(ctx, step); err != nil {
		return true, errors.Join(err, job.store.RetryRetentionStep(ctx, step, err))
	}
	if err := job.store.CompleteRetentionStep(ctx, step); err != nil {
		return true, errors.Join(err, job.store.RetryRetentionStep(ctx, step, err))
	}
	return true, nil
}

type ClickHouseRetentionCleaner struct {
	database *sql.DB
	topology chtopology.Topology
	now      func() time.Time
}

func NewClickHouseRetentionCleaner(database *sql.DB, topologies ...chtopology.Topology) *ClickHouseRetentionCleaner {
	topology := chtopology.DefaultReplicated()
	if len(topologies) > 0 && topologies[0].Mode != "" {
		topology = topologies[0]
	}
	return &ClickHouseRetentionCleaner{database: database, topology: topology, now: time.Now}
}

type retentionMutationDefinition struct {
	timeColumn    string
	expiryColumn  string
	maximumDays   int
	bucketSeconds int
}

var retentionMutationBaseTables = map[string]retentionMutationDefinition{
	"rum_events":                    {timeColumn: "timestamp", expiryColumn: "raw_expires_at", maximumDays: 90},
	"project_metrics_1m":            {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 60},
	"api_metrics_1m":                {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 60},
	"issue_metrics_5m":              {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 300},
	"behavior_metrics_1m":           {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 60},
	"performance_metrics_1m":        {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 60},
	"mobile_performance_metrics_1m": {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 60},
	"wechat_experience_1m":          {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 60},
	"resource_metrics_1m":           {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 60},
	"resource_country_1m":           {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 60},
	"filter_metrics_1m":             {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 60},
	"session_metrics_1h":            {timeColumn: "bucket", expiryColumn: "aggregate_expires_at", maximumDays: 730, bucketSeconds: 3600},
}

func (cleaner *ClickHouseRetentionCleaner) resolveDefinition(table string) (retentionMutationDefinition, bool) {
	for base, definition := range retentionMutationBaseTables {
		if cleaner.topology.StorageTable(base) == table {
			return definition, true
		}
	}
	return retentionMutationDefinition{}, false
}

func (cleaner *ClickHouseRetentionCleaner) buildStatements(step metadata.MaintenanceStep) (string, string, error) {
	definition, ok := cleaner.resolveDefinition(step.Table)
	if !ok || step.TimeColumn != definition.timeColumn || step.RetentionDays < 1 ||
		step.RetentionDays > definition.maximumDays {
		return "", "", fmt.Errorf("unsupported retention cleanup step")
	}
	baseExpiry := fmt.Sprintf("toDateTime64(%s,3,'UTC') + toIntervalDay(?)", definition.timeColumn)
	targetExpiry := baseExpiry + fmt.Sprintf(" + toIntervalSecond(%d)", definition.bucketSeconds)
	onCluster := cleaner.topology.OnClusterClause()
	deleteStatement := fmt.Sprintf(`ALTER TABLE %s%s DELETE WHERE
		project_id=? AND %s>=? AND %s<? AND %s<=? SETTINGS mutations_sync=2`,
		step.Table, onCluster, definition.timeColumn, definition.timeColumn, targetExpiry)
	updateStatement := fmt.Sprintf(`ALTER TABLE %s%s UPDATE %s=%s WHERE
		project_id=? AND %s>=? AND %s<? AND %s>? AND (%s<%s OR %s>%s) SETTINGS mutations_sync=2`,
		step.Table, onCluster, definition.expiryColumn, targetExpiry, definition.timeColumn, definition.timeColumn,
		targetExpiry, definition.expiryColumn, baseExpiry, definition.expiryColumn, targetExpiry)
	return deleteStatement, updateStatement, nil
}

func (cleaner *ClickHouseRetentionCleaner) Apply(ctx context.Context, step metadata.MaintenanceStep) error {
	deleteStatement, updateStatement, err := cleaner.buildStatements(step)
	if err != nil {
		return err
	}
	year, month := step.Month/100, step.Month%100
	if year < 2000 || month < 1 || month > 12 {
		return fmt.Errorf("invalid retention cleanup month")
	}
	from := time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.UTC)
	to := from.AddDate(0, 1, 0)
	cutoff := cleaner.now().UTC()
	if _, err := cleaner.database.ExecContext(ctx, deleteStatement, step.ProjectID, from, to, step.RetentionDays, cutoff); err != nil {
		return fmt.Errorf("delete expired rows from %s month %d: %w", step.Table, step.Month, err)
	}
	if _, err := cleaner.database.ExecContext(ctx, updateStatement,
		step.RetentionDays, step.ProjectID, from, to, step.RetentionDays, cutoff,
		step.RetentionDays, step.RetentionDays); err != nil {
		return fmt.Errorf("update retained rows in %s month %d: %w", step.Table, step.Month, err)
	}
	return nil
}
