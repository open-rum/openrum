package query

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestNormalizeBehaviorFiltersDefaultsAndBoundsDimension(t *testing.T) {
	to := time.Date(2026, 9, 3, 12, 0, 0, 0, time.UTC)
	filters, err := NormalizeBehaviorFilters(BehaviorFilters{ProjectID: uuid.New(), From: to.Add(-time.Hour), To: to})
	if err != nil || filters.Dimension != "country" {
		t.Fatalf("filters=%+v err=%v", filters, err)
	}
	for _, dimension := range []string{"country", "device", "browser", "source", "property:plan.name"} {
		if _, err := NormalizeBehaviorFilters(BehaviorFilters{ProjectID: uuid.New(), From: to.Add(-time.Hour), To: to, Dimension: dimension}); err != nil {
			t.Errorf("dimension %q rejected: %v", dimension, err)
		}
	}
	for _, dimension := range []string{"route", "property:", "property:bad key", "property:value') OR 1=1--"} {
		if _, err := NormalizeBehaviorFilters(BehaviorFilters{ProjectID: uuid.New(), From: to.Add(-time.Hour), To: to, Dimension: dimension}); !errors.Is(err, ErrInvalidBehaviorFilters) {
			t.Errorf("dimension %q error=%v", dimension, err)
		}
	}
}

func TestBehaviorBudgetRejectsBroadAndHighCardinalityQueriesPredictably(t *testing.T) {
	to := time.Date(2026, 9, 3, 12, 0, 0, 0, time.UTC)
	base := BehaviorFilters{ProjectID: uuid.New(), From: to.Add(-8 * 24 * time.Hour), To: to, Dimension: "country"}
	if err := CheckBehaviorBudget(base); !errors.Is(err, ErrBehaviorQueryTooExpensive) {
		t.Fatalf("broad query error=%v", err)
	}
	base.From = to.Add(-24 * time.Hour)
	base.Dimension = "property:campaign"
	if err := CheckBehaviorBudget(base); err != nil {
		t.Fatalf("bounded property query rejected: %v", err)
	}
	base.From = to.Add(-48 * time.Hour)
	if err := CheckBehaviorBudget(base); !errors.Is(err, ErrBehaviorQueryTooExpensive) {
		t.Fatalf("wide property query error=%v", err)
	}
	base.EventName = "signup"
	if err := CheckBehaviorBudget(base); err != nil {
		t.Fatalf("filtered property query rejected: %v", err)
	}
}

func TestBehaviorBudgetAllowsThirtyDayConsoleRollups(t *testing.T) {
	to := time.Date(2026, 9, 3, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name        string
		dimension   string
		environment string
		query       string
		measurement string
		want        error
	}{
		{name: "all environments", dimension: "country"},
		{name: "one environment", dimension: "country", environment: "development"},
		{name: "rollup search", dimension: "country", query: "country:US"},
		{name: "raw search", dimension: "country", query: "route:/checkout", want: ErrBehaviorQueryTooExpensive},
		{name: "property split", dimension: "property:campaign", want: ErrBehaviorQueryTooExpensive},
		{name: "measurement breakdown", dimension: "country", measurement: "value", want: ErrBehaviorQueryTooExpensive},
	} {
		t.Run(tc.name, func(t *testing.T) {
			filters := BehaviorFilters{
				ProjectID: uuid.New(), From: to.Add(-behaviorMaxRange), To: to, MaxPoints: ConsoleSeriesMaxPoints,
				Dimension: tc.dimension, Environment: tc.environment, Query: tc.query, Measurement: tc.measurement,
			}
			if err := CheckBehaviorBudget(filters); !errors.Is(err, tc.want) {
				t.Fatalf("budget error = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestBehaviorFreshness(t *testing.T) {
	now := time.Date(2026, 9, 3, 12, 0, 0, 0, time.UTC)
	latest := now.Add(-3 * time.Minute)
	result := behaviorFreshness(&latest, now)
	if result.AgeSeconds == nil || *result.AgeSeconds != 180 || !result.Stale {
		t.Fatalf("freshness=%+v", result)
	}
}

func TestBehaviorCountryBudgetFitsWorldMap(t *testing.T) {
	if got := behaviorDimensionLimit("country"); got != 250 {
		t.Fatalf("country row limit=%d", got)
	}
	for _, dimension := range []string{"device", "browser", "source", "property:plan"} {
		if got := behaviorDimensionLimit(dimension); got != 100 {
			t.Fatalf("%s row limit=%d", dimension, got)
		}
	}
}

func TestPreviousWindowUsesBoundedRollupsOnly(t *testing.T) {
	end := time.Now().UTC().Truncate(time.Minute)
	f := BehaviorFilters{From: end.Add(-7 * 24 * time.Hour), To: end, Dimension: "country"}
	prev, ok := previousWindow(f)
	if !ok || !prev.To.Equal(f.From) || !prev.From.Equal(end.Add(-14*24*time.Hour)) {
		t.Fatal(prev)
	}
	f.From = f.From.Add(-time.Minute)
	if _, ok := previousWindow(f); ok {
		t.Fatal("long range must skip comparison")
	}
	f.From = end.Add(-time.Hour)
	f.Query = "country:US"
	if _, ok := previousWindow(f); !ok {
		t.Fatal("matching rollup should work")
	}
	for _, filter := range []string{"route:/checkout", "attributes.plan:pro", "country:US AND browser:Chrome"} {
		f.Query = filter
		if _, ok := previousWindow(f); ok {
			t.Fatalf("raw search %q must skip comparison", filter)
		}
	}
}
