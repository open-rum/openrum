//go:build integration

package query

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"openrum/internal/migrate"
	"openrum/migrations"
)

func TestReportJointAndRollup(t *testing.T) {
	db := openClickHouseIntegrationDatabase(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := migrate.ClickHouseUp(ctx, db, migrations.Files); err != nil {
		t.Fatal(err)
	}
	project := uuid.New()
	at := time.Now().UTC().Truncate(time.Hour).Add(-time.Hour)
	rows := []string{
		measurementFixture(project, "custom", "purchase", at, 1, `{"psp":"Stripe","platform":"Web"}`, `{"amount":20}`),
		measurementFixture(project, "custom", "purchase", at.Add(time.Minute), 0.5, `{"psp":"Airwallex","platform":"H5"}`, `{"amount":80}`),
		measurementFixture(project, "custom", "purchase", at.Add(2*time.Minute), 1, `{"psp":"Stripe","platform":"H5"}`, `{}`),
		measurementFixture(project, "custom", "other", at, 1, `{"psp":"Stripe","platform":"Web"}`, `{"amount":100}`),
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO rum_events SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n"+strings.Join(rows, "\n")); err != nil {
		t.Fatal(err)
	}
	r := NewBehaviorRepository(db)
	f := BehaviorFilters{ProjectID: project, From: at, To: at.Add(time.Hour), EventKind: "custom", EventName: "purchase", Environment: "production"}
	t.Run("carry source from the detail into the report and samples", func(t *testing.T) {
		report, err := r.EventReport(ctx, f, EventReportOptions{Groups: []string{"source"}, Rank: "source"})
		if err != nil || report.Raw {
			t.Fatalf("source rollup: %v, raw=%v", err, report.Raw)
		}
		var count float64
		for _, point := range report.Points {
			if point.Key[0] == "row" && point.Key[1] == "direct" {
				count = point.Values["count"]
			}
		}
		filters := f
		filters.Query = "source:direct"
		samples, err := r.ListSamples(ctx, filters)
		if err != nil || count != 3 || len(samples.Samples) != 3 {
			t.Fatalf("report=%v samples=%d err=%v", count, len(samples.Samples), err)
		}
	})
	for i, groups := range [][]string{{"property:platform"}, {"property:platform", "property:psp"}} {
		opts := EventReportOptions{Groups: groups, Rank: "property:psp", Measures: []string{"amount"}}
		res, err := r.EventReport(ctx, f, opts)
		if err != nil {
			t.Fatal(err)
		}
		if res.Raw != (i == 1) {
			t.Fatal("unexpected source")
		}
		var total map[string]float64
		var n int
		for _, pt := range res.Points {
			switch pt.Key[0] {
			case "total":
				total = pt.Values
			case "row":
				n++
			}
		}
		if n != 2+i || total["count"] != 3 || total["users"] != 1 || total["sum.amount"] != 100 || total["avg.amount"] != 50 || total["p95.amount"] != 80 || total["latest"] != float64(at.Add(2*time.Minute).Unix()) {
			t.Fatalf("wrong aggregation: %+v", res)
		}
		opts.Filters = map[string]string{"property:platform": "H5", "property:psp": "Airwallex"}
		filtered, err := r.EventReport(ctx, f, opts)
		if err != nil {
			t.Fatal(err)
		}
		if len(filtered.Points) != 4 {
			t.Fatalf("expected one row per scope: %+v", filtered)
		}
		for _, pt := range filtered.Points {
			if pt.Values["count"] != 1 || pt.Values["sum.amount"] != 80 {
				t.Fatalf("incorrect intersection: %+v", pt)
			}
		}
	}
	for _, filtered := range []bool{false, true} {
		opts := EventReportOptions{Groups: []string{"property:platform", "property:psp"}, Rank: "property:psp", TrendValues: []string{"Stripe"}, Measures: []string{"amount"}}
		if filtered {
			opts.Filters = map[string]string{"property:platform": "Web"}
		}
		got, err := r.EventReport(ctx, f, opts)
		if err != nil || got.Raw != filtered || len(got.Points) == 0 {
			t.Fatalf("series raw=%t %+v %v", filtered, got, err)
		}
		var count, sum float64
		for _, pt := range got.Points {
			if len(pt.Key) != 3 || pt.Key[0] != "series" || pt.Key[1] != "Stripe" {
				t.Fatal(pt)
			}
			count += pt.Values["count"]
			sum += pt.Values["sum.amount"]
		}
		if sum != 20 || count != map[bool]float64{true: 1, false: 2}[filtered] {
			t.Fatal(got)
		}
	}
	series, err := r.EventReport(ctx, f, EventReportOptions{Rank: "property:psp", TrendValues: []string{"Stripe", "Airwallex"}, Measures: []string{"amount"}})
	if err != nil || series.IntervalSeconds != 120 || !series.From.Equal(f.From) || !series.To.Equal(f.To) || len(series.Points) != 4 {
		t.Fatalf("unexpected ranked buckets %+v %v", series, err)
	}
	for i, p := range series.Points {
		if p.Key[1] != []string{"Stripe", "Airwallex"}[i%2] || p.Values["count"] != []float64{1, 1, 1, 0}[i] {
			t.Fatal(p)
		}
		if _, present := p.Values["sum.amount"]; present != (i < 2) {
			t.Fatal(p)
		}
	}
	if (EventReportOptions{Rank: "country", TrendValues: []string{"1", "2", "3", "4", "5", "6"}}).valid() {
		t.Fatal("unbounded ranked trends")
	}

}
