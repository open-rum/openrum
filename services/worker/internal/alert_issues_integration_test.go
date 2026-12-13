//go:build integration

package internal

import (
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/migrations"
)

func TestErrorAlertsExcludeIgnoredIssueWeights(t *testing.T) {
	pgDSN, chDSN := os.Getenv("TEST_POSTGRES_DSN"), os.Getenv("TEST_CLICKHOUSE_DSN")
	if pgDSN == "" || chDSN == "" {
		t.Skip("TEST_POSTGRES_DSN and TEST_CLICKHOUSE_DSN are required")
	}
	for _, dsn := range []string{pgDSN, chDSN} {
		parsed, err := url.Parse(dsn)
		if err != nil || !strings.HasSuffix(parsed.Path, "_test") {
			t.Fatal("refusing to run outside a *_test database")
		}
	}
	ctx := t.Context()
	postgres, err := sql.Open("pgx", pgDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = postgres.Close() }()
	clickHouse, err := migrate.OpenClickHouse(chDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = clickHouse.Close() }()
	if err := migrate.PostgresUp(ctx, postgres, migrations.Files); err != nil {
		t.Fatal(err)
	}
	if err := migrate.ClickHouseUp(ctx, clickHouse, migrations.Files); err != nil {
		t.Fatal(err)
	}

	user, org, project, otherProject := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	for _, statement := range []struct {
		query string
		args  []any
	}{
		{"INSERT INTO users (id,email,display_name,password_hash) VALUES ($1,$2,'Alert test','hash')", []any{user, user.String() + "@example.com"}},
		{"INSERT INTO organizations (id,name,slug,created_by) VALUES ($1,'Alert test',$2,$3)", []any{org, org.String(), user}},
		{"INSERT INTO projects (id,organization_id,name,slug) VALUES ($1,$3,'One','one'), ($2,$3,'Two','two')", []any{project, otherProject, org}},
	} {
		if _, err := postgres.ExecContext(ctx, statement.query, statement.args...); err != nil {
			t.Fatal(err)
		}
	}
	issues := metadata.NewIssueRepository(postgres)
	setStatus := func(fingerprint string, status metadata.IssueStatus) {
		t.Helper()
		if _, err := issues.PutIssueState(ctx, metadata.IssueState{
			ProjectID: project, Fingerprint: fingerprint, FingerprintVersion: 1, Status: status,
		}); err != nil {
			t.Fatal(err)
		}
	}
	setStatus("v1:ignored", metadata.IssueStatusIgnored)
	setStatus("v1:resolved", metadata.IssueStatusResolved)

	end := time.Now().UTC().Add(-2 * time.Hour).Truncate(5 * time.Minute)
	window := AlertWindow{StartedAt: end.Add(-5 * time.Minute), EndedAt: end}
	var rows []string
	insert := func(projectID uuid.UUID, environment, kind string, at time.Time, fields map[string]any) {
		t.Helper()
		fields["event_id"], fields["project_id"] = uuid.NewString(), projectID.String()
		fields["event_type"], fields["environment"] = kind, environment
		fields["timestamp"] = at.Format("2006-01-02 15:04:05.000")
		data, err := json.Marshal(fields)
		if err != nil {
			t.Fatal(err)
		}
		rows = append(rows, string(data))
	}
	for _, item := range []struct {
		project                  uuid.UUID
		environment, fingerprint string
		at                       time.Time
		rate                     float64
		repeats                  int
		synthetic                bool
	}{
		{project, "production", "v1:ignored", window.StartedAt, 0.25, 8, false},
		{project, "production", "v1:active", window.StartedAt, 0.5, 3, false},
		{project, "production", "v1:active", end.Add(-time.Second), 0.25, 2, false},
		{project, "production", "v1:resolved", end.Add(-time.Second), 1, 2, false},
		{project, "production", "", end.Add(-time.Second), 1, 0, false},
		{project, "production", "v1:active", end.Add(-time.Second), 1, 100, true},
		{project, "production", "v1:active", end, 1, 100, false},
		{project, "staging", "v1:active", end.Add(-time.Second), 1, 4, false},
		{project, "quiet", "v1:ignored", end.Add(-time.Second), 0.5, 3, false},
		{otherProject, "production", "v1:ignored", end.Add(-time.Second), 1, 3, false},
	} {
		fields := map[string]any{"fingerprint": item.fingerprint, "sample_rate": item.rate, "error_repeat_count": item.repeats}
		if item.synthetic {
			fields["ingest_flags"] = []string{"synthetic"}
		}
		insert(item.project, item.environment, "error", item.at, fields)
	}
	insert(project, "production", "page_view", end.Add(-time.Second), map[string]any{"sample_rate": 0.25})
	insert(project, "staging", "page_view", end.Add(-time.Second), map[string]any{"sample_rate": 0.5})
	insert(project, "quiet", "page_view", end.Add(-time.Second), map[string]any{"sample_rate": 1})
	if _, err := clickHouse.ExecContext(ctx, "INSERT INTO rum_events SETTINGS insert_distributed_sync=1,date_time_input_format='best_effort' FORMAT JSONEachRow\n"+
		strings.Join(rows, "\n")); err != nil {
		t.Fatal(err)
	}

	metrics := NewClickHouseAlertMetrics(clickHouse, NewPostgresAlertStore(postgres))
	check := func(projectID uuid.UUID, environment string, metric metadata.AlertMetric, want float64) {
		t.Helper()
		value, err := metrics.Read(ctx, metadata.AlertRule{ProjectID: projectID, Environment: environment, Metric: metric}, window)
		if err != nil || math.Abs(value-want) > 1e-9 {
			t.Fatalf("%s %s: value=%v err=%v, want %v", environment, metric, value, err, want)
		}
	}
	check(project, "production", metadata.AlertErrorCount, 17)
	check(project, "production", metadata.AlertErrorRate, 425)
	check(project, "staging", metadata.AlertErrorCount, 4)
	check(project, "quiet", metadata.AlertErrorCount, 0)
	check(project, "quiet", metadata.AlertErrorRate, 0)
	check(project, "", metadata.AlertErrorCount, 21)
	check(otherProject, "production", metadata.AlertErrorCount, 3)
	if _, err := metrics.Read(ctx, metadata.AlertRule{ProjectID: project, Environment: "empty", Metric: metadata.AlertErrorCount}, window); !errors.Is(err, ErrInsufficientAlertSamples) {
		t.Fatalf("empty window: got %v, want insufficient samples", err)
	}

	var total float64
	if err := clickHouse.QueryRowContext(ctx, `SELECT sumMerge(error_estimated) FROM project_metrics_1m
		WHERE project_id=? AND environment='production' AND bucket>=? AND bucket<?`, project, window.StartedAt, window.EndedAt).Scan(&total); err != nil || total != 49 {
		t.Fatalf("unfiltered monitoring error count=%v err=%v, want 49", total, err)
	}
	setStatus("v1:ignored", metadata.IssueStatusUnresolved)
	check(project, "production", metadata.AlertErrorCount, 49)
	check(project, "production", metadata.AlertErrorRate, 1225)

	// Rollup rows written before the migration have the project total only.
	if _, err := clickHouse.ExecContext(ctx, `INSERT INTO project_metrics_1m (project_id,bucket,environment,error_estimated)
		SELECT toUUID(?), toDateTime(?), 'production', sumState(toFloat64(2)) SETTINGS insert_distributed_sync=1`, project.String(), window.StartedAt); err != nil {
		t.Fatal(err)
	}
	check(project, "production", metadata.AlertErrorCount, 51)
	setStatus("v1:ignored", metadata.IssueStatusIgnored)
	if _, err := metrics.Read(ctx, metadata.AlertRule{ProjectID: project, Environment: "production", Metric: metadata.AlertErrorRate}, window); err == nil || errors.Is(err, ErrInsufficientAlertSamples) {
		t.Fatalf("partially covered window: got %v, want metric error", err)
	}
}
