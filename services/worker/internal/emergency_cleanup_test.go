package internal

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"openrum/internal/chtopology"
	"openrum/internal/metadata"
)

type emergencyCleanupStoreFixture struct {
	step      metadata.EmergencyCleanupJobStep
	found     bool
	completed bool
	retried   bool
}

func (fixture *emergencyCleanupStoreFixture) ClaimStep(context.Context) (metadata.EmergencyCleanupJobStep, bool, error) {
	return fixture.step, fixture.found, nil
}

func (fixture *emergencyCleanupStoreFixture) CompleteStep(context.Context, metadata.EmergencyCleanupJobStep) error {
	fixture.completed = true
	return nil
}

func (fixture *emergencyCleanupStoreFixture) RetryStep(context.Context, metadata.EmergencyCleanupJobStep, error) error {
	fixture.retried = true
	return nil
}

type emergencyPartitionCleanerFixture struct{ err error }

func (fixture emergencyPartitionCleanerFixture) Drop(context.Context, metadata.EmergencyCleanupJobStep) error {
	return fixture.err
}

func TestEmergencyCleanupJobCompletesDroppedPartition(t *testing.T) {
	store := &emergencyCleanupStoreFixture{found: true, step: metadata.EmergencyCleanupJobStep{
		ID: 1, JobID: uuid.New(), Table: "rum_events_local", PartitionID: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
	}}
	processed, err := NewEmergencyCleanupJob(store, emergencyPartitionCleanerFixture{}).RunOne(t.Context())
	if err != nil || !processed || !store.completed || store.retried {
		t.Fatalf("processed=%v completed=%v retried=%v err=%v", processed, store.completed, store.retried, err)
	}
}

func TestEmergencyCleanupJobRetriesFailedPartition(t *testing.T) {
	store := &emergencyCleanupStoreFixture{found: true, step: metadata.EmergencyCleanupJobStep{
		ID: 1, JobID: uuid.New(), Table: "rum_events_local", PartitionID: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
	}}
	processed, err := NewEmergencyCleanupJob(store, emergencyPartitionCleanerFixture{err: errors.New("disk unavailable")}).RunOne(t.Context())
	if !processed || err == nil || store.completed || !store.retried {
		t.Fatalf("processed=%v completed=%v retried=%v err=%v", processed, store.completed, store.retried, err)
	}
}

func TestEmergencyPartitionIDValidation(t *testing.T) {
	if !validEmergencyPartitionID("0123456789abcdef0123456789abcdef") {
		t.Fatal("valid partition id was rejected")
	}
	for _, value := range []string{"", "abc", "0123456789abcdef0123456789abcdeg", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"} {
		if validEmergencyPartitionID(value) {
			t.Fatalf("invalid partition id %q was accepted", value)
		}
	}
}

func TestEmergencyCleanupAndProjectDeleteStatementsRespectTopology(t *testing.T) {
	partID := "0123456789abcdef0123456789abcdef"

	replicatedCleaner := NewClickHouseEmergencyPartitionCleaner(nil, chtopology.Topology{Mode: chtopology.ModeReplicated, Cluster: "custom_cluster"})
	stmt, err := replicatedCleaner.dropPartitionStatement(metadata.EmergencyCleanupJobStep{
		Table: "rum_events_local", PartitionID: partID,
	})
	if err != nil || stmt != "ALTER TABLE rum_events_local ON CLUSTER custom_cluster DROP PARTITION ID '"+partID+"'" {
		t.Fatalf("replicated drop stmt=%q err=%v", stmt, err)
	}
	if _, err := replicatedCleaner.dropPartitionStatement(metadata.EmergencyCleanupJobStep{
		Table: "rum_events", PartitionID: partID,
	}); err == nil {
		t.Fatal("replicated cleaner should reject non-local table")
	}

	standaloneCleaner := NewClickHouseEmergencyPartitionCleaner(nil, chtopology.Topology{Mode: chtopology.ModeStandalone})
	stmt, err = standaloneCleaner.dropPartitionStatement(metadata.EmergencyCleanupJobStep{
		Table: "rum_events", PartitionID: partID,
	})
	if err != nil || stmt != "ALTER TABLE rum_events DROP PARTITION ID '"+partID+"'" {
		t.Fatalf("standalone drop stmt=%q err=%v", stmt, err)
	}
	if _, err := standaloneCleaner.dropPartitionStatement(metadata.EmergencyCleanupJobStep{
		Table: "rum_events_local", PartitionID: partID,
	}); err == nil {
		t.Fatal("standalone cleaner should reject _local table")
	}

	replicatedDeleter := NewClickHouseProjectDeleter(nil, chtopology.Topology{Mode: chtopology.ModeReplicated, Cluster: "custom_cluster"})
	if got := replicatedDeleter.deleteStatement("rum_events_local"); !strings.Contains(got, "ALTER TABLE rum_events_local ON CLUSTER custom_cluster DELETE") {
		t.Fatalf("replicated delete stmt=%q", got)
	}
	sharedDeleter := NewClickHouseProjectDeleter(nil, chtopology.Topology{Mode: chtopology.ModeShared})
	if got := sharedDeleter.deleteStatement("rum_events"); strings.Contains(got, "ON CLUSTER") || !strings.Contains(got, "ALTER TABLE rum_events DELETE") {
		t.Fatalf("shared delete stmt=%q", got)
	}
}
