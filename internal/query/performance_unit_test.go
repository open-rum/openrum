package query

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestPerformanceWhereUsesRollupBucketAndDimensions(t *testing.T) {
	from := time.Now().UTC()
	where, args := performanceAggregateWhere(PerformanceFilters{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Environment: "production", Route: "/checkout"}, false)
	for _, predicate := range []string{"project_id=?", "bucket>=?", "bucket<?", "environment=?", "route=?"} {
		if !strings.Contains(where, predicate) {
			t.Fatalf("missing %s: %s", predicate, where)
		}
	}
	if len(args) != 5 || args[3] != "production" || args[4] != "/checkout" {
		t.Fatalf("arguments=%v", args)
	}
	rawWhere, rawArgs := performanceRawWhere(PerformanceFilters{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Metric: "LCP", Route: "/checkout"})
	for _, predicate := range []string{"event_type='web_vital'", "NOT has(ingest_flags,'synthetic')", "metric_name=?", "route=?"} {
		if !strings.Contains(rawWhere, predicate) {
			t.Fatalf("missing raw predicate %s: %s", predicate, rawWhere)
		}
	}
	if len(rawArgs) != 5 || rawArgs[3] != "LCP" || rawArgs[4] != "/checkout" {
		t.Fatalf("raw arguments=%v", rawArgs)
	}
}

func TestNormalizePerformanceFilters(t *testing.T) {
	from := time.Date(2026, 9, 1, 0, 0, 0, 0, time.FixedZone("Asia/Shanghai", 8*60*60))
	filters, err := NormalizePerformanceFilters(PerformanceFilters{ProjectID: uuid.New(), From: from, To: from.Add(24 * time.Hour), Metric: "inp", Route: " /checkout ", Country: " cn ", DeviceType: " MOBILE ", Percentile: " P95 "})
	if err != nil || filters.Metric != "INP" || filters.Route != "/checkout" || filters.From.Location() != time.UTC {
		t.Fatalf("filters=%+v err=%v", filters, err)
	}
	if filters.Country != "CN" || filters.DeviceType != "mobile" || filters.Percentile != "p95" {
		t.Fatalf("dimensions=%+v", filters)
	}
	for _, invalid := range []PerformanceFilters{
		{ProjectID: uuid.Nil, From: from, To: from.Add(time.Hour)},
		{ProjectID: uuid.New(), From: from, To: from.Add(31 * 24 * time.Hour)},
		{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Metric: "FID"},
		{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Route: "/bad\nroute"},
		{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Percentile: "p95); DROP TABLE rum_events"},
		{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Country: "China"},
		{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Browser: "Chr\nome"},
	} {
		if _, err := NormalizePerformanceFilters(invalid); err == nil {
			t.Fatalf("invalid filters accepted: %+v", invalid)
		}
	}
}

func TestPerformanceIntervalsAndLowSampleLabel(t *testing.T) {
	// The shared ~30-bucket policy: 1 h → 2 min, 6 h → 15 min, 24 h → 1 h, 7 d → 6 h, 30 d → 1 d.
	if performanceInterval(time.Hour) != 2*time.Minute || performanceInterval(6*time.Hour) != 15*time.Minute ||
		performanceInterval(24*time.Hour) != time.Hour || performanceInterval(7*24*time.Hour) != 6*time.Hour ||
		performanceInterval(30*24*time.Hour) != 24*time.Hour || performanceIntervalSQL(time.Hour) != "60 MINUTE" {
		t.Fatal("unexpected performance interval")
	}
	if legacySeriesInterval(6*time.Hour) != "1 MINUTE" || legacySeriesInterval(7*time.Hour) != "15 MINUTE" || legacySeriesInterval(3*24*time.Hour) != "1 HOUR" || legacySeriesInterval(20*24*time.Hour) != "6 HOUR" {
		t.Fatal("legacy analytics/API density changed")
	}
	value := finalizeMetric(1250, 74)
	if value.P75 == nil || value.Sufficient {
		t.Fatalf("low sample metric=%+v", value)
	}
	if !finalizeMetric(1250, 75).Sufficient {
		t.Fatal("75 samples should be sufficient")
	}
}

func TestAuxiliaryPerformanceMetrics(t *testing.T) {
	from := time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)
	for _, name := range []string{"FCP", "TTFB"} {
		filters, err := NormalizePerformanceFilters(PerformanceFilters{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Metric: name})
		if err != nil || filters.Metric != name {
			t.Fatalf("metric %s: %+v %v", name, filters, err)
		}
		prefix := strings.ToLower(name)
		if got := performanceSampleColumn(name); got != "uniqCombined64IfMerge("+prefix+"_samples)" {
			t.Fatalf("sample column for %s: %s", name, got)
		}
		if got := performanceQuantileColumn(name, "p95"); got != "quantilesTDigestIfMerge(0.5,0.75,0.9,0.95,0.99)("+prefix+"_quantiles)[4]" {
			t.Fatalf("quantile column for %s: %s", name, got)
		}
	}
}
