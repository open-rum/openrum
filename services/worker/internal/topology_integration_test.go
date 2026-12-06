//go:build integration

package internal

import (
	"context"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/chtopology"
	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/migrations"
)

func TestWorkerClickHouseOperationsInStandaloneTopology(t *testing.T) {
	dsn := os.Getenv("TEST_CLICKHOUSE_DSN")
	if dsn == "" {
		t.Skip("TEST_CLICKHOUSE_DSN is not set")
	}
	parsed, err := url.Parse(dsn)
	if err != nil {
		t.Fatalf("parse TEST_CLICKHOUSE_DSN: %v", err)
	}
	host := parsed.Hostname()
	baseDB := strings.TrimPrefix(parsed.Path, "/")
	if (host != "127.0.0.1" && host != "localhost" && host != "::1") || !strings.HasSuffix(baseDB, "_test") {
		t.Fatalf("refusing integration test against host=%q database=%q", host, baseDB)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 60*time.Second)
	defer cancel()

	adminDB, err := migrate.OpenClickHouse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = adminDB.Close() })

	dbName := "openrum_worker_standalone_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:10] + "_test"
	if _, err := adminDB.ExecContext(ctx, "CREATE DATABASE IF NOT EXISTS "+dbName); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = adminDB.ExecContext(context.Background(), "DROP DATABASE IF EXISTS "+dbName+" SYNC")
	})

	standaloneURL := *parsed
	standaloneURL.Path = "/" + dbName
	clickHouse, err := migrate.OpenClickHouse(standaloneURL.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = clickHouse.Close() })

	topology, err := migrate.ClickHouseUpWithOptions(ctx, clickHouse, migrations.Files, migrate.ClickHouseOptions{
		Topology: chtopology.ModeStandalone,
	})
	if err != nil {
		t.Fatal(err)
	}

	projectID := uuid.New()
	now := time.Now().UTC().Truncate(time.Second)
	oldTimestamp := now.Add(-48 * time.Hour)
	for _, ts := range []time.Time{oldTimestamp, now} {
		if _, err := clickHouse.ExecContext(ctx, `INSERT INTO rum_events
			(project_id,event_id,event_type,timestamp,received_at,raw_expires_at,aggregate_expires_at,
			session_id,page_id,country,environment,sample_rate)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
			projectID, uuid.New(), "page_view", ts, ts, ts.Add(14*24*time.Hour), ts.Add(90*24*time.Hour),
			uuid.New(), uuid.New(), "ZZ", "test", 1); err != nil {
			t.Fatal(err)
		}
	}

	// 1. Retention cleanup in standalone topology (no _local, no ON CLUSTER).
	cleaner := NewClickHouseRetentionCleaner(clickHouse, topology)
	months := map[int]bool{
		oldTimestamp.Year()*100 + int(oldTimestamp.Month()): true,
		now.Year()*100 + int(now.Month()):                   true,
	}
	for month := range months {
		if err := cleaner.Apply(ctx, metadata.MaintenanceStep{
			ProjectID: projectID, Table: "rum_events", TimeColumn: "timestamp", Month: month, RetentionDays: 1,
		}); err != nil {
			t.Fatalf("standalone retention Apply month %d: %v", month, err)
		}
	}
	var remaining uint64
	if err := clickHouse.QueryRowContext(ctx, "SELECT count() FROM rum_events WHERE project_id=?", projectID).Scan(&remaining); err != nil {
		t.Fatal(err)
	}
	if remaining != 1 {
		t.Fatalf("standalone retention remaining rows=%d, want 1", remaining)
	}

	// 2. Emergency partition drop in standalone topology.
	var partID string
	if err := clickHouse.QueryRowContext(ctx, `SELECT partition_id FROM system.parts
		WHERE database=currentDatabase() AND table='rum_events' AND active LIMIT 1`).Scan(&partID); err != nil {
		t.Fatal(err)
	}
	emergencyCleaner := NewClickHouseEmergencyPartitionCleaner(clickHouse, topology)
	if err := emergencyCleaner.Drop(ctx, metadata.EmergencyCleanupJobStep{
		Table: "rum_events", PartitionID: partID,
	}); err != nil {
		t.Fatalf("standalone emergency partition drop: %v", err)
	}

	// 3. Project deletion in standalone topology cleans remaining rollup tables.
	deleter := NewClickHouseProjectDeleter(clickHouse, topology)
	if err := deleter.DeleteProject(ctx, projectID); err != nil {
		t.Fatalf("standalone DeleteProject: %v", err)
	}
	total, err := deleter.CountProject(ctx, projectID)
	if err != nil || total != 0 {
		t.Fatalf("standalone CountProject=%d err=%v", total, err)
	}
}
