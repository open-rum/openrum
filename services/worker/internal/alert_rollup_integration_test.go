//go:build integration

package internal

import (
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

func TestAlertMetricsReadExistingRollups(t *testing.T) {
	dsn := os.Getenv("TEST_CLICKHOUSE_DSN")
	if dsn == "" {
		t.Skip("TEST_CLICKHOUSE_DSN is required")
	}
	if !strings.HasSuffix(strings.Split(dsn, "?")[0], "_test") {
		t.Fatal("refusing alert integration test outside a *_test database")
	}
	ctx := t.Context()
	database, err := migrate.OpenClickHouse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = database.Close() }()
	if err := migrate.ClickHouseUp(ctx, database, migrations.Files); err != nil {
		t.Fatal(err)
	}
	project := uuid.New()
	end := time.Now().UTC().Add(-2 * time.Hour).Truncate(5 * time.Minute)
	window := AlertWindow{StartedAt: end.Add(-5 * time.Minute), EndedAt: end}
	var rows []string
	event := func(kind, environment string, fields map[string]any) {
		fields["event_id"], fields["project_id"] = uuid.NewString(), project.String()
		fields["event_type"], fields["environment"] = kind, environment
		fields["timestamp"], fields["route"] = end.Add(-2*time.Minute).Format("2006-01-02 15:04:05.000"), "/checkout"
		data, err := json.Marshal(fields)
		if err != nil {
			t.Fatal(err)
		}
		rows = append(rows, string(data))
	}
	for name, value := range map[string]float64{"INP": 225, "CLS": 0.125, "FCP": 1800, "TTFB": 800} {
		event("web_vital", "production", map[string]any{"metric_name": name, "metric_value": value})
		event("web_vital", "staging", map[string]any{"metric_name": name, "metric_value": 42})
	}
	event("web_vital", "quiet", map[string]any{"metric_name": "LCP", "metric_value": 100})
	event("page_view", "production", map[string]any{"sample_rate": 0.25})
	event("page_view", "staging", map[string]any{"sample_rate": 1})
	for _, status := range []int{200, 404, 410, 502} {
		event("api", "production", map[string]any{"api_method": "GET", "api_url_normalized": "https://api.example.com/checkout",
			"api_status": status, "duration_ms": 1500, "sample_rate": 1})
	}
	event("api", "staging", map[string]any{"api_method": "GET", "api_url_normalized": "https://api.example.com/checkout",
		"api_status": 200, "duration_ms": 50, "sample_rate": 1})
	if _, err := database.ExecContext(ctx, "INSERT INTO rum_events SETTINGS insert_distributed_sync=1,date_time_input_format='best_effort' FORMAT JSONEachRow\n"+
		strings.Join(rows, "\n")); err != nil {
		t.Fatal(err)
	}

	metrics := NewClickHouseAlertMetrics(database, nil)
	for _, test := range []struct {
		metric metadata.AlertMetric
		want   float64
	}{
		{metadata.AlertINPP75, 225}, {metadata.AlertCLSP75, 0.125},
		{metadata.AlertTTFBP75, 800}, {metadata.AlertFCPP75, 1800},
		{metadata.AlertAPIDurationP95, 1500}, {metadata.AlertAPI4xxRate, 50},
		{metadata.AlertPageViewCount, 4},
	} {
		t.Run(string(test.metric), func(t *testing.T) {
			rule := metadata.AlertRule{ProjectID: project, Metric: test.metric, Environment: "production", Comparator: "lte"}
			if value, err := metrics.Read(ctx, rule, window); err != nil || math.Abs(value-test.want) > 1e-9 || !alertBreached("lte", value, test.want) {
				t.Fatalf("rollup value=%v err=%v, want %v breaching at equality", value, err, test.want)
			}
			for _, environment := range []string{"quiet", "no_rows"} {
				rule.Environment = environment
				value, err := metrics.Read(ctx, rule, window)
				if rule.Metric == metadata.AlertPageViewCount {
					if err != nil || value != 0 || !alertBreached("lt", value, 10) {
						t.Errorf("%s: zero traffic must breach <10, value=%v err=%v", environment, value, err)
					}
				} else if !errors.Is(err, ErrInsufficientAlertSamples) {
					t.Errorf("%s: value=%v err=%v, want insufficient samples", environment, value, err)
				}
			}
		})
	}

	rule := metadata.AlertRule{
		ProjectID: project, Metric: metadata.AlertAPI4xxRate, Environment: "staging", Comparator: "lt", Threshold: 5,
	}
	if value, err := metrics.Read(ctx, rule, window); err != nil || value != 0 || !alertBreached(rule.Comparator, value, rule.Threshold) {
		t.Fatalf("an observed zero 4xx rate is valid, value=%v err=%v", value, err)
	}
}
