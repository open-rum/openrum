package internal

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"openrum/internal/chtopology"
	"openrum/internal/metadata"
)

type EmergencyCleanupStore interface {
	ClaimStep(context.Context) (metadata.EmergencyCleanupJobStep, bool, error)
	CompleteStep(context.Context, metadata.EmergencyCleanupJobStep) error
	RetryStep(context.Context, metadata.EmergencyCleanupJobStep, error) error
}

type EmergencyPartitionCleaner interface {
	Drop(context.Context, metadata.EmergencyCleanupJobStep) error
}

type EmergencyCleanupJob struct {
	store   EmergencyCleanupStore
	cleaner EmergencyPartitionCleaner
}

func NewEmergencyCleanupJob(store EmergencyCleanupStore, cleaner EmergencyPartitionCleaner) *EmergencyCleanupJob {
	return &EmergencyCleanupJob{store: store, cleaner: cleaner}
}

func (job *EmergencyCleanupJob) RunOne(ctx context.Context) (bool, error) {
	step, found, err := job.store.ClaimStep(ctx)
	if err != nil || !found {
		return false, err
	}
	if err := job.cleaner.Drop(ctx, step); err != nil {
		return true, errors.Join(err, job.store.RetryStep(ctx, step, err))
	}
	if err := job.store.CompleteStep(ctx, step); err != nil {
		return true, errors.Join(err, job.store.RetryStep(ctx, step, err))
	}
	return true, nil
}

type ClickHouseEmergencyPartitionCleaner struct {
	database *sql.DB
	topology chtopology.Topology
}

func NewClickHouseEmergencyPartitionCleaner(database *sql.DB, topologies ...chtopology.Topology) *ClickHouseEmergencyPartitionCleaner {
	topology := chtopology.DefaultReplicated()
	if len(topologies) > 0 && topologies[0].Mode != "" {
		topology = topologies[0]
	}
	return &ClickHouseEmergencyPartitionCleaner{database: database, topology: topology}
}

func (cleaner *ClickHouseEmergencyPartitionCleaner) dropPartitionStatement(step metadata.EmergencyCleanupJobStep) (string, error) {
	if !cleaner.topology.IsAllowedAnalyticsTable(step.Table) || !validEmergencyPartitionID(step.PartitionID) {
		return "", fmt.Errorf("unsupported emergency cleanup partition")
	}
	return fmt.Sprintf("ALTER TABLE %s%s DROP PARTITION ID '%s'",
		step.Table, cleaner.topology.OnClusterClause(), step.PartitionID), nil
}

func (cleaner *ClickHouseEmergencyPartitionCleaner) Drop(
	ctx context.Context,
	step metadata.EmergencyCleanupJobStep,
) error {
	statement, err := cleaner.dropPartitionStatement(step)
	if err != nil {
		return err
	}
	var parts uint64
	if err := cleaner.database.QueryRowContext(ctx, `SELECT count() FROM system.parts
		WHERE database=currentDatabase() AND table=? AND partition_id=? AND active`,
		step.Table, step.PartitionID).Scan(&parts); err != nil {
		return fmt.Errorf("check emergency cleanup partition: %w", err)
	}
	if parts == 0 {
		return nil
	}
	if _, err := cleaner.database.ExecContext(ctx, statement); err != nil {
		return fmt.Errorf("drop %s partition %s: %w", step.Table, step.PartitionID, err)
	}
	return nil
}

func validEmergencyPartitionID(value string) bool {
	if len(value) != 32 || strings.Trim(value, "0123456789abcdef") != "" {
		return false
	}
	return true
}
