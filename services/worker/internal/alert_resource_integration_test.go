//go:build integration

package internal

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/migrations"
)

// Static resource rules read resource_metrics_1m with the Resources page's
// semantics, honour their environment, type and host filters, and never fire on
// a window too thin to judge.
func TestStaticResourceAlertsEvaluateTheResourceRollup(t *testing.T) {
	postgresDSN, clickHouseDSN := os.Getenv("TEST_POSTGRES_DSN"), os.Getenv("TEST_CLICKHOUSE_DSN")
	if postgresDSN == "" || clickHouseDSN == "" {
		t.Skip("TEST_POSTGRES_DSN and TEST_CLICKHOUSE_DSN are required")
	}
	if !strings.HasSuffix(strings.Split(postgresDSN, "?")[0], "_test") || !strings.HasSuffix(strings.Split(clickHouseDSN, "?")[0], "_test") {
		t.Fatal("refusing resource alert integration test outside *_test databases")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 90*time.Second)
	defer cancel()
	postgres, err := metadata.OpenPostgres(ctx, postgresDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = postgres.Close() })
	clickHouse, err := migrate.OpenClickHouse(clickHouseDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = clickHouse.Close() })
	if err := migrate.PostgresUp(ctx, postgres, migrations.Files); err != nil {
		t.Fatal(err)
	}
	if err := migrate.ClickHouseUp(ctx, clickHouse, migrations.Files); err != nil {
		t.Fatal(err)
	}

	owner, organization, project := uuid.New(), uuid.New(), uuid.New()
	mustExec := func(query string, arguments ...any) {
		t.Helper()
		if _, err := postgres.ExecContext(ctx, query, arguments...); err != nil {
			t.Fatal(err)
		}
	}
	mustExec("INSERT INTO users (id,email,display_name,password_hash) VALUES ($1,$2,'Owner','hash')", owner, owner.String()+"@example.test")
	t.Cleanup(func() {
		for _, table := range []string{"resource_metrics_1m_local", "resource_country_1m_local", "rum_events_local"} {
			_, _ = clickHouse.ExecContext(context.Background(),
				"ALTER TABLE "+table+" DELETE WHERE project_id=? SETTINGS mutations_sync=2", project)
		}
		_, _ = postgres.ExecContext(context.Background(), "DELETE FROM organizations WHERE id=$1", organization)
		_, _ = postgres.ExecContext(context.Background(), "DELETE FROM users WHERE id=$1", owner)
	})
	mustExec("INSERT INTO organizations (id,name,slug,created_by) VALUES ($1,'R',$2,$3)", organization, "r-"+organization.String(), owner)
	mustExec("INSERT INTO projects (id,organization_id,name,slug,resource_sample_rate) VALUES ($1,$2,'Web',$3,0.1)",
		project, organization, "web-"+project.String())

	end := time.Now().UTC().Add(-2 * time.Hour).Truncate(10 * time.Minute)
	window := AlertWindow{StartedAt: end.Add(-10 * time.Minute), EndedAt: end}
	rows := make([]string, 0, 256)
	load := func(environment, kind, host string, success bool, rate, duration float64, sized, hit bool) {
		var bodySize int
		if sized {
			bodySize = 100
		}
		row, _ := json.Marshal(map[string]any{
			"event_id": uuid.NewString(), "project_id": project.String(), "event_type": "resource",
			"timestamp": end.Add(-5 * time.Minute).Format("2006-01-02 15:04:05.000"), "environment": environment,
			"resource_type": kind, "resource_host": host, "resource_url": "https://" + host + "/asset." + kind,
			"resource_success": success, "sample_rate": rate, "duration_ms": duration,
			"resource_encoded_body_size": bodySize, "resource_cache_hit": hit,
		})
		rows = append(rows, string(row))
	}
	// Own CDN scripts in production: 30 sampled successes at 0.1 stand for 300
	// loads, and 15 failures are reported in full.
	for index := range 30 {
		load("production", "script", "cdn.example.com", true, 0.1, float64(100+index), index < 20, index < 10)
	}
	for range 15 {
		load("production", "script", "cdn.example.com", false, 1, 0, false, false)
	}
	// Noise the filters must leave out: third-party images, another host's
	// scripts, and the same scripts in staging.
	for range 50 {
		load("production", "image", "ads.example.net", false, 1, 0, false, false)
	}
	for range 40 {
		load("production", "script", "widgets.example.org", false, 1, 0, false, false)
	}
	for range 40 {
		load("staging", "script", "cdn.example.com", false, 1, 0, false, false)
	}
	// Too few stylesheet loads to judge: 3 sampled successes and 2 failures.
	for index := range 5 {
		if index < 3 {
			load("production", "stylesheet", "cdn.example.com", true, 0.1, 900, true, true)
		} else {
			load("production", "stylesheet", "cdn.example.com", false, 1, 0, false, false)
		}
	}
	if _, err := clickHouse.ExecContext(ctx, "INSERT INTO rum_events SETTINGS insert_distributed_sync=1,date_time_input_format='best_effort' FORMAT JSONEachRow\n"+
		strings.Join(rows, "\n")); err != nil {
		t.Fatal(err)
	}

	metrics := NewClickHouseAlertMetrics(clickHouse, nil)
	base := metadata.AlertRule{ID: uuid.New(), ProjectID: project, Metric: metadata.AlertResourceFailureRate,
		Comparator: "gte", WindowMinutes: 10, Environment: "production", ResourceSampleRate: 0.1}
	read := func(mutate func(*metadata.AlertRule)) (float64, error) {
		rule := base
		mutate(&rule)
		return metrics.Read(ctx, rule, window)
	}
	// sample_rate is a Float32, so 1 / 0.1 is not exactly 10.
	near := func(got, want float64) bool { return math.Abs(got-want) < 1e-4 }

	if value, err := read(func(rule *metadata.AlertRule) {
		rule.ResourceType, rule.ResourceHost = "script", "cdn.example.com"
	}); err != nil || !near(value, 15.0/315*100) {
		t.Fatalf("own CDN script failure rate=%v err=%v, want %v", value, err, 15.0/315*100)
	}
	// Without type and host filters the noise counts: 107 failures over 437 loads.
	if value, err := read(func(*metadata.AlertRule) {}); err != nil || !near(value, 107.0/437*100) {
		t.Fatalf("production failure rate=%v err=%v", value, err)
	}
	if value, err := read(func(rule *metadata.AlertRule) { rule.ResourceHost = "widgets.example.org" }); err != nil || !near(value, 100) {
		t.Fatalf("a host filter alone=%v err=%v", value, err)
	}
	for name, mutate := range map[string]func(*metadata.AlertRule){
		// Only failures arrive when no successful load is sampled; that would read as 100%.
		"project samples no successful loads": func(rule *metadata.AlertRule) {
			rule.ResourceSampleRate, rule.ResourceType = 0, "script"
		},
		"no loads at all": func(rule *metadata.AlertRule) { rule.ResourceType = "font" },
		"too few loads":   func(rule *metadata.AlertRule) { rule.ResourceType = "stylesheet" },
		"p95 with few loads": func(rule *metadata.AlertRule) {
			rule.Metric, rule.ResourceType = metadata.AlertResourceP95, "stylesheet"
		},
		"p95 without successes": func(rule *metadata.AlertRule) { rule.Metric, rule.ResourceType = metadata.AlertResourceP95, "image" },
		"cache without sized loads": func(rule *metadata.AlertRule) {
			rule.Metric, rule.ResourceType = metadata.AlertResourceCacheHitRate, "image"
		},
		"cache with too few sized loads": func(rule *metadata.AlertRule) {
			rule.Metric, rule.ResourceType = metadata.AlertResourceCacheHitRate, "stylesheet"
		},
		"another environment": func(rule *metadata.AlertRule) {
			rule.Environment, rule.ResourceType = "preview", "script"
		},
	} {
		if value, err := read(mutate); !errors.Is(err, ErrInsufficientAlertSamples) {
			t.Fatalf("%s: value=%v err=%v, want insufficient samples", name, value, err)
		}
	}
	if value, err := read(func(rule *metadata.AlertRule) {
		rule.Metric, rule.ResourceType, rule.ResourceHost = metadata.AlertResourceP95, "script", "cdn.example.com"
	}); err != nil || value < 120 || value > 130 {
		t.Fatalf("own CDN script P95=%v err=%v, want the slowest successful loads (100-129 ms)", value, err)
	}
	if value, err := read(func(rule *metadata.AlertRule) {
		rule.Metric, rule.ResourceType, rule.ResourceHost = metadata.AlertResourceCacheHitRate, "script", "cdn.example.com"
	}); err != nil || value != 50 || !alertBreached("lt", value, 60) {
		t.Fatalf("own CDN script hit rate=%v err=%v, want 10 of 20 sized loads (50%%)", value, err)
	}

	// End to end: the scheduler's store loads the filters and the project's
	// sample rate, a breach is recorded with its value and a thin window as ok
	// without one.
	insert := func(name string, metric metadata.AlertMetric, threshold float64, kind string) uuid.UUID {
		id := uuid.New()
		mustExec(`INSERT INTO alert_rules (id,project_id,name,metric,threshold,window_minutes,environment,resource_type,resource_host)
			VALUES ($1,$2,$3,$4,$5,10,'production',$6,'cdn.example.com')`, id, project, name, metric, threshold, kind)
		return id
	}
	breaching := insert("核心 JS 失败率", metadata.AlertResourceFailureRate, 4, "script")
	thin := insert("CSS 失败率", metadata.AlertResourceFailureRate, 1, "stylesheet")
	store := NewPostgresAlertStore(postgres)
	enabled, err := store.ListEnabled(ctx)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, rule := range enabled {
		if rule.ID == breaching {
			found = rule.ResourceType == "script" && rule.ResourceHost == "cdn.example.com" && rule.ResourceSampleRate == 0.1
		}
	}
	if !found {
		t.Fatalf("enabled rules lost the resource filters or sample rate: %+v", enabled)
	}
	evaluator := NewAlertEvaluator(projectRules{store: store, project: project}, metrics, store, nil)
	evaluator.now = func() time.Time { return end.Add(30 * time.Second) }
	if err := evaluator.Evaluate(ctx); err != nil {
		t.Fatal(err)
	}
	for id, want := range map[uuid.UUID]struct {
		status, code string
		value        bool
	}{breaching: {"breached", "", true}, thin: {"ok", "insufficient_samples", false}} {
		var status, code string
		var value *float64
		if err := postgres.QueryRowContext(ctx, `SELECT status,error_code,value FROM alert_evaluations
			WHERE rule_id=$1 AND window_started_at=$2 AND window_ended_at=$3`, id, window.StartedAt, window.EndedAt).
			Scan(&status, &code, &value); err != nil {
			t.Fatal(err)
		}
		if status != want.status || code != want.code || (value != nil) != want.value {
			t.Fatalf("rule %s: status=%s code=%q value=%v", id, status, code, value)
		}
	}
}

// projectRules narrows the enabled rules to one project, so rules other tests
// left behind are not evaluated here.
type projectRules struct {
	store   *PostgresAlertStore
	project uuid.UUID
}

func (rules projectRules) ListEnabled(ctx context.Context) ([]metadata.AlertRule, error) {
	all, err := rules.store.ListEnabled(ctx)
	selected := make([]metadata.AlertRule, 0, len(all))
	for _, rule := range all {
		if rule.ProjectID == rules.project {
			selected = append(selected, rule)
		}
	}
	return selected, err
}
