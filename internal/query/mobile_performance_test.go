package query

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestNormalizeMobilePerformanceFilters(t *testing.T) {
	projectID := uuid.New()
	from := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	to := from.Add(24 * time.Hour)

	normalized, err := NormalizeMobilePerformanceFilters(MobilePerformanceFilters{
		ProjectID:   projectID,
		From:        from,
		To:          to,
		View:        " COMPARISON ",
		Environment: " production ",
		Metric:      "ttid",
		DeviceType:  " Mobile ",
		Country:     " cn ",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if normalized.View != "comparison" || normalized.Metric != "TTID" || normalized.DeviceType != "mobile" || normalized.Country != "CN" {
		t.Fatalf("unexpected normalized filters: %+v", normalized)
	}

	if _, err := NormalizeMobilePerformanceFilters(MobilePerformanceFilters{
		ProjectID: projectID,
		From:      from,
		To:        to,
		View:      "invalid",
	}); err == nil {
		t.Fatal("expected invalid view to be rejected")
	}

	if _, err := NormalizeMobilePerformanceFilters(MobilePerformanceFilters{
		ProjectID: projectID,
		From:      from,
		To:        to,
		Metric:    "LCP",
	}); err == nil {
		t.Fatal("expected web vital metric to be rejected")
	}
}

func TestMobileMetricBucketWidth(t *testing.T) {
	cases := map[string]float64{
		"APP_START_COLD":    250,
		"APP_START_WARM":    100,
		"TTID":              150,
		"TTFD":              250,
		"SLOW_FRAME_RATE":   2,
		"FROZEN_FRAME_RATE": 0.5,
	}
	for metric, want := range cases {
		if got := mobileMetricBucketWidth(metric); got != want {
			t.Fatalf("bucket width for %s = %v, want %v", metric, got, want)
		}
	}
}

func TestMobileRawWherePrunesSortKey(t *testing.T) {
	where, args := mobileRawWhere(MobilePerformanceFilters{
		ProjectID:   uuid.New(),
		From:        time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC),
		To:          time.Date(2026, 12, 21, 0, 0, 0, 0, time.UTC),
		Metric:      "TTID",
		Route:       "ProductDetailView",
		Environment: "production",
		Country:     "US",
	})
	for _, required := range []string{
		"project_id = ?",
		"event_type = 'mobile_vital'",
		"timestamp >= ?",
		"timestamp < ?",
		"metric_name = ?",
		"route = ?",
		"NOT has(ingest_flags, 'synthetic')",
		"environment = ?",
		"country = ?",
	} {
		if !strings.Contains(where, required) {
			t.Fatalf("expected where clause %q to contain %q", where, required)
		}
	}
	if len(args) != 7 {
		t.Fatalf("expected 7 args, got %d", len(args))
	}
}

func TestMobileReleaseSessionsScopedToWindowAndPlatform(t *testing.T) {
	from := time.Date(2026, 12, 19, 8, 5, 0, 0, time.UTC)
	f := MobilePerformanceFilters{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Environment: "qa", OS: "Android"}
	sql, args := mobileReleaseSessionsSQL(f, []string{"2.4.0", "build'B"})
	for _, part := range []string{"session_metrics_1h", "project_id=?", "bucket>=?", "bucket<?", "environment=?", "max(ended_at)>=?", "min(started_at)<?", "session_os=?", "session_release IN (?,?)", "countIf(error_count>0)"} {
		if !strings.Contains(sql, part) {
			t.Fatalf("missing %s in %s", part, sql)
		}
	}
	if strings.Contains(sql, "rum_events") || strings.Contains(sql, "build'B") || len(args) != 9 || args[6] != "Android" || args[8] != "build'B" {
		t.Fatalf("unexpected query %s / %v", sql, args)
	}
}

func TestWeChatFilterBoundaries(t *testing.T) {
	for _, f := range []MobilePerformanceFilters{
		{View: "wechat", Scene: "1011?token=x"},
		{View: "wechat", WeChatVersion: "unbounded-input"},
		{View: "wechat", BaseLibrary: "3.7.0-extra"},
		{View: "wechat", OSVersion: "ignored"},
		{View: "comparison", Scene: "1001"},
	} {
		f.ProjectID = uuid.New()
		f.To = time.Now()
		f.From = f.To.Add(-time.Hour)
		if _, err := NormalizeMobilePerformanceFilters(f); !errors.Is(err, ErrInvalidPerformanceFilters) {
			t.Fatalf("unexpected result for %+v: %v", f, err)
		}
	}
}
