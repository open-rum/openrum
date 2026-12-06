//go:build integration

package migrate

import (
	"context"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/chtopology"
	"openrum/migrations"
)

func TestClickHouseStandaloneAndReplicatedTopologiesEndToEnd(t *testing.T) {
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

	// 1. Verify the primary replicated test database resolves to replicated and is idempotent.
	replicatedDB, err := OpenClickHouse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = replicatedDB.Close() })
	resolvedReplicated, err := ClickHouseUpWithOptions(ctx, replicatedDB, migrations.Files, ClickHouseOptions{
		Topology: chtopology.ModeAuto,
		Cluster:  chtopology.DefaultCluster,
	})
	if err != nil {
		t.Fatalf("replicated ClickHouseUpWithOptions: %v", err)
	}
	if resolvedReplicated.Mode != chtopology.ModeReplicated || resolvedReplicated.Cluster != chtopology.DefaultCluster {
		t.Fatalf("replicated auto resolve = %+v", resolvedReplicated)
	}

	// 2. Create an isolated database and run all 14 migrations in standalone topology.
	standaloneDBName := "openrum_standalone_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12] + "_test"
	if _, err := replicatedDB.ExecContext(ctx, "CREATE DATABASE IF NOT EXISTS "+standaloneDBName); err != nil {
		t.Fatalf("create standalone test database: %v", err)
	}
	t.Cleanup(func() {
		_, _ = replicatedDB.ExecContext(context.Background(), "DROP DATABASE IF EXISTS "+standaloneDBName+" SYNC")
	})

	standaloneURL := *parsed
	standaloneURL.Path = "/" + standaloneDBName
	standaloneDB, err := OpenClickHouse(standaloneURL.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = standaloneDB.Close() })

	resolvedStandalone, err := ClickHouseUpWithOptions(ctx, standaloneDB, migrations.Files, ClickHouseOptions{
		Topology: chtopology.ModeStandalone,
		Cluster:  chtopology.DefaultCluster,
	})
	if err != nil {
		t.Fatalf("standalone ClickHouseUpWithOptions: %v", err)
	}
	if resolvedStandalone.Mode != chtopology.ModeStandalone {
		t.Fatalf("standalone topology = %+v", resolvedStandalone)
	}
	// Re-running migrations must be a no-op and auto detection must stay standalone
	// even though the ClickHouse server itself defines openrum_cluster.
	reDetected, err := ClickHouseUpWithOptions(ctx, standaloneDB, migrations.Files, ClickHouseOptions{
		Topology: chtopology.ModeAuto,
		Cluster:  chtopology.DefaultCluster,
	})
	if err != nil {
		t.Fatalf("standalone idempotent auto re-run: %v", err)
	}
	if reDetected.Mode != chtopology.ModeStandalone {
		t.Fatalf("auto detection on existing standalone DB = %+v, want standalone", reDetected)
	}

	var localTables uint64
	if err := standaloneDB.QueryRowContext(ctx, `
		SELECT count() FROM system.tables
		WHERE database = currentDatabase() AND endsWith(name, '_local')`).Scan(&localTables); err != nil {
		t.Fatal(err)
	}
	if localTables != 0 {
		t.Fatalf("standalone database unexpectedly created %d *_local tables", localTables)
	}

	var rumEngine, metricsEngine string
	if err := standaloneDB.QueryRowContext(ctx, `
		SELECT engine FROM system.tables WHERE database = currentDatabase() AND name = 'rum_events'`).Scan(&rumEngine); err != nil {
		t.Fatal(err)
	}
	if err := standaloneDB.QueryRowContext(ctx, `
		SELECT engine FROM system.tables WHERE database = currentDatabase() AND name = 'project_metrics_1m'`).Scan(&metricsEngine); err != nil {
		t.Fatal(err)
	}
	if rumEngine != "ReplacingMergeTree" || metricsEngine != "AggregatingMergeTree" {
		t.Fatalf("engines rum_events=%q project_metrics_1m=%q", rumEngine, metricsEngine)
	}

	// Verify writes into standalone rum_events fan out to materialized views.
	projectID := uuid.New()
	now := time.Now().UTC().Truncate(time.Second)
	if _, err := standaloneDB.ExecContext(ctx, `INSERT INTO rum_events
		(project_id,event_id,event_type,timestamp,received_at,raw_expires_at,aggregate_expires_at,
		session_id,page_id,sample_rate,country,environment,anonymous_user_id)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		projectID, uuid.New(), "page_view", now, now, now.Add(24*time.Hour), now.Add(90*24*time.Hour),
		uuid.New(), uuid.New(), 1, "US", "production", "visitor-1"); err != nil {
		t.Fatalf("insert into standalone rum_events: %v", err)
	}
	for _, table := range []string{"rum_events", "project_metrics_1m", "behavior_metrics_1m", "performance_metrics_1m", "session_metrics_1h"} {
		var rows uint64
		if err := standaloneDB.QueryRowContext(ctx, "SELECT count() FROM "+table+" WHERE project_id = ?", projectID).Scan(&rows); err != nil {
			t.Fatalf("query standalone %s: %v", table, err)
		}
		if rows == 0 {
			t.Fatalf("standalone %s received 0 rows from materialized view", table)
		}
	}
}
