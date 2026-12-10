package query

import (
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func validResourceFilters() ResourceFilters {
	to := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	return ResourceFilters{ProjectID: uuid.New(), From: to.Add(-time.Hour), To: to}
}

func TestNormalizeResourceFiltersDefaultsAndBounds(t *testing.T) {
	filters, err := NormalizeResourceFilters(validResourceFilters())
	if err != nil || filters.Sort != "loads" || filters.Limit != resourceListDefaultLimit || filters.Sample != "recent" {
		t.Fatalf("filters=%+v err=%v", filters, err)
	}
	for name, change := range map[string]func(*ResourceFilters){
		"unknown sort":      func(f *ResourceFilters) { f.Sort = "random()" },
		"unknown type":      func(f *ResourceFilters) { f.Type = "fetch" },
		"unknown sample":    func(f *ResourceFilters) { f.Sample = "all" },
		"range too long":    func(f *ResourceFilters) { f.From = f.To.Add(-31 * 24 * time.Hour) },
		"reversed range":    func(f *ResourceFilters) { f.From = f.To },
		"limit too large":   func(f *ResourceFilters) { f.Limit = resourceListMaxLimit + 1 },
		"negative offset":   func(f *ResourceFilters) { f.Offset = -1 },
		"offset too large":  func(f *ResourceFilters) { f.Offset = resourceListMaxOffset + 1 },
		"control in search": func(f *ResourceFilters) { f.Search = "a\x00b" },
		"missing project":   func(f *ResourceFilters) { f.ProjectID = uuid.Nil },
	} {
		filters := validResourceFilters()
		change(&filters)
		if _, err := NormalizeResourceFilters(filters); !errors.Is(err, ErrInvalidResourceFilters) {
			t.Errorf("%s: err=%v", name, err)
		}
	}
	for _, sort := range []string{"loads", "failures", "failureRate", "p75Duration", "p95Duration", "avgTransferSize"} {
		filters := validResourceFilters()
		filters.Sort = sort
		if _, err := NormalizeResourceFilters(filters); err != nil {
			t.Errorf("sort %s rejected: %v", sort, err)
		}
	}
}

// Failures are kept at sample rate 1 and successes are weighted up, so the
// failure rate divides by the estimated loads, not the stored rows.
func TestFinishResourceStatsWeighsSampledLoads(t *testing.T) {
	stats := ResourceStats{Loads: 30, Estimated: 255, Failures: 5, CacheHits: 10, SizedLoads: 20, TransferBytes: 50_000}
	finishResourceStats(&stats, sql.NullFloat64{Float64: 10, Valid: true}, sql.NullFloat64{Float64: 20, Valid: true}, sql.NullFloat64{Float64: 40, Valid: true})
	if *stats.FailureRate != 5.0/255 || *stats.CacheHitRate != 10.0/20 || *stats.AvgTransferBytes != 2500 || *stats.P95 != 40 || !stats.Sufficient {
		t.Fatalf("stats=%+v", stats)
	}
	// Failures without a sampled success: how many loads succeeded is unknown.
	onlyFailures := ResourceStats{Loads: 3, Estimated: 3, Failures: 3}
	finishResourceStats(&onlyFailures, sql.NullFloat64{}, sql.NullFloat64{Float64: 0, Valid: true}, sql.NullFloat64{})
	if onlyFailures.FailureRate != nil || onlyFailures.P75 != nil || onlyFailures.CacheHitRate != nil || onlyFailures.AvgTransferBytes != nil {
		t.Fatalf("only failures=%+v", onlyFailures)
	}
	// Successes whose sizes were all opaque have durations but no byte figures.
	opaque := ResourceStats{Loads: 4, Estimated: 40, Failures: 0}
	finishResourceStats(&opaque, sql.NullFloat64{}, sql.NullFloat64{Float64: 30, Valid: true}, sql.NullFloat64{Float64: 50, Valid: true})
	if *opaque.FailureRate != 0 || opaque.P75 == nil || opaque.CacheHitRate != nil || opaque.AvgTransferBytes != nil {
		t.Fatalf("opaque=%+v", opaque)
	}
	empty := ResourceStats{}
	finishResourceStats(&empty, sql.NullFloat64{}, sql.NullFloat64{}, sql.NullFloat64{})
	if empty.FailureRate != nil || empty.Sufficient {
		t.Fatalf("empty=%+v", empty)
	}
}

func TestResourceAggregateWhereBindsEveryValue(t *testing.T) {
	filters := validResourceFilters()
	filters.Environment, filters.Type, filters.Search = "production", "image", "cdn'; DROP"
	where, arguments := resourceAggregateWhere(filters)
	if want := "project_id=? AND bucket>=? AND bucket<? AND environment=? AND resource_type=? AND (positionCaseInsensitive(url,?)>0 OR positionCaseInsensitive(host,?)>0)"; where != want {
		t.Fatalf("where=%s", where)
	}
	if len(arguments) != 7 || arguments[5] != "cdn'; DROP" {
		t.Fatalf("arguments=%v", arguments)
	}
}

func TestResourceCountryFilterReadsTheCountryRollup(t *testing.T) {
	filters := validResourceFilters()
	filters.Country = " us "
	normalized, err := NormalizeResourceFilters(filters)
	if err != nil || normalized.Country != "US" {
		t.Fatalf("country=%q err=%v", normalized.Country, err)
	}
	for _, bad := range []string{"USA", "1A", "u"} {
		filters.Country = bad
		if _, err := NormalizeResourceFilters(filters); !errors.Is(err, ErrInvalidResourceFilters) {
			t.Errorf("country %q accepted", bad)
		}
	}
	normalized.Search = "cdn"
	table, where, arguments := resourceSource(normalized)
	if table != "resource_country_1m" || where != "project_id=? AND bucket>=? AND bucket<? AND country=? AND positionCaseInsensitive(host,?)>0" || len(arguments) != 5 {
		t.Fatalf("table=%s where=%s arguments=%v", table, where, arguments)
	}
	normalized.Country = ""
	if table, _, _ := resourceSource(normalized); table != "resource_metrics_1m" {
		t.Fatalf("table=%s", table)
	}
}
