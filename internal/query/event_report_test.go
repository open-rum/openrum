package query

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestReportConstraintsBeforeQuery(t *testing.T) {
	end := time.Now().UTC()
	base := BehaviorFilters{ProjectID: uuid.New(), From: end.Add(-8 * 24 * time.Hour), To: end, EventKind: "custom", EventName: "purchase"}
	repo := NewBehaviorRepository(nil)
	for _, opts := range []EventReportOptions{
		{Rank: "other"},
		{Rank: "country", Groups: []string{"property:bad key"}},
		{Rank: "country", Filters: map[string]string{"attributes.psp": "test"}},
		{Rank: "country", Excludes: map[string][]string{"attributes.psp": {"test"}}},
		{Rank: "device", Measures: []string{"bad key"}},
		{Rank: "browser", Groups: make([]string, 11)},
	} {
		if _, err := repo.EventReport(context.Background(), base, opts); !errors.Is(err, ErrInvalidBehaviorFilters) {
			t.Fatalf("invalid fields accepted: %+v %v", opts, err)
		}
	}
	for _, opts := range []EventReportOptions{
		{Rank: "property:platform", Groups: []string{"property:psp", "property:payment_method"}},
		{Rank: "country", Filters: map[string]string{"property:platform": "H5"}},
		{Rank: "country", Excludes: map[string][]string{"country": {"US"}}},
	} {
		if _, err := repo.EventReport(context.Background(), base, opts); !errors.Is(err, ErrBehaviorQueryTooExpensive) {
			t.Fatalf("expected time budget: %+v %v", opts, err)
		}
	}
	base.EventName = ""
	if _, err := repo.EventReport(context.Background(), base, EventReportOptions{Rank: "browser"}); !errors.Is(err, ErrInvalidBehaviorFilters) {
		t.Fatal("missing event must be rejected")
	}
}
