package query

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestNormalizeSessionFiltersDefaults(t *testing.T) {
	from := time.Date(2026, 9, 4, 0, 0, 0, 0, time.FixedZone("CST", 8*60*60))
	filters, err := NormalizeSessionFilters(SessionFilters{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour)})
	if err != nil {
		t.Fatal(err)
	}
	if filters.Limit != 50 || filters.Page != 1 || filters.Sort != "latest" || filters.From.Location() != time.UTC {
		t.Fatalf("unexpected defaults: %+v", filters)
	}
}

func TestNormalizeSessionFiltersRejectsUnboundedValues(t *testing.T) {
	from := time.Now().UTC()
	tests := []SessionFilters{
		{ProjectID: uuid.New(), From: from, To: from.Add(31 * 24 * time.Hour)},
		{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Search: string(make([]byte, 129))},
		{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Signal: "unknown"},
		{ProjectID: uuid.New(), From: from, To: from.Add(time.Hour), Page: 101},
	}
	for _, filters := range tests {
		if _, err := NormalizeSessionFilters(filters); !errors.Is(err, ErrInvalidSessionFilters) {
			t.Fatalf("expected invalid filters for %+v, got %v", filters, err)
		}
	}
}

func TestSessionHavingKeepsSummaryRowsIntact(t *testing.T) {
	having, arguments := sessionHaving(SessionFilters{Route: "/checkout", Search: "alice", Signal: "error", MinimumEvents: 3, MinimumDuration: 60})
	if having == "" || len(arguments) != 11 {
		t.Fatalf("having=%q arguments=%v", having, arguments)
	}
}

func TestSessionHavingUsesWebVitalEvents(t *testing.T) {
	clause, _ := sessionHaving(SessionFilters{Signal: "poor_vital"})
	if !strings.Contains(clause, "event_type='web_vital'") {
		t.Fatalf("expected poor vital filter to use web_vital events, got %q", clause)
	}
}

func TestBuildSessionListQueryUsesRollupUnlessEventFilterPresent(t *testing.T) {
	from := time.Date(2026, 9, 4, 10, 30, 0, 0, time.UTC)
	to := from.Add(time.Hour)
	base := SessionFilters{
		ProjectID: uuid.New(), From: from, To: to,
		Environment: "production", Release: "2.18.0", Browser: "Chrome",
		Signal: "poor_vital", MinimumEvents: 3, MinimumDuration: 60, Limit: 50, Page: 1,
	}
	rollupQuery, rollupArgs := buildSessionListQuery(base, "latest")
	if !strings.Contains(rollupQuery, "FROM session_metrics_1h") {
		t.Fatalf("expected session_metrics_1h query, got %s", rollupQuery)
	}
	if !rollupArgs[1].(time.Time).Equal(from.Truncate(time.Hour)) {
		t.Fatalf("expected hour-truncated bucket lower bound, got %v", rollupArgs[1])
	}
	if !strings.Contains(rollupQuery, "sum(poor_vitals)>0") {
		t.Fatalf("expected rollup poor_vital predicate, got %s", rollupQuery)
	}

	twoPhase, _ := buildSessionListQuery(SessionFilters{
		ProjectID: base.ProjectID, From: from, To: to,
		Environment: "production", Signal: "error", Limit: 50, Page: 1,
	}, "latest")
	if !strings.Contains(twoPhase, "session_id IN (") {
		t.Fatalf("expected two-phase Top-K rollup query, got %s", twoPhase)
	}

	for _, rawCase := range []SessionFilters{
		{ProjectID: base.ProjectID, From: from, To: to, Route: "/checkout", Limit: 50, Page: 1},
		{ProjectID: base.ProjectID, From: from, To: to, Search: "timeout", Limit: 50, Page: 1},
		{ProjectID: base.ProjectID, From: from, To: to, Query: "event:checkout.submit", Limit: 50, Page: 1},
	} {
		rawQuery, _ := buildSessionListQuery(rawCase, "latest")
		if !strings.Contains(rawQuery, "FROM rum_events") {
			t.Fatalf("expected raw rum_events fallback for %+v, got %s", rawCase, rawQuery)
		}
	}
}

func TestSessionSignalSearchUsesExistingRollup(t *testing.T) {
	for _, sort := range []string{"latest", "events"} {
		filters := SessionFilters{Query: "errors:>0 AND api_failures:>0 AND slowest_api:>=1s AND poor_vitals:>0", Sort: sort, Page: 1, Limit: 50}
		query, args := buildSessionListQuery(filters, sort)
		for _, part := range []string{"FROM session_metrics_1h", "sum(errors)", "sum(api_failures)", "max(slowest_api)", "sum(poor_vitals)"} {
			if !strings.Contains(query, part) {
				t.Fatalf("missing %s in %s", part, query)
			}
		}
		if strings.Count(query, "?") != len(args) {
			t.Fatalf("placeholder count mismatch: %s %v", query, args)
		}
		filters.Query += " AND route:/cart"
		raw, _ := buildSessionListQuery(filters, sort)
		if !strings.Contains(raw, "FROM rum_events") || !strings.Contains(raw, "countIf(event_type='web_vital' AND metric_rating='poor')") {
			t.Fatal(raw)
		}
	}
}
