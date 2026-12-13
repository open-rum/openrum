//go:build integration

package query

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/migrate"
	"openrum/migrations"
)

func TestProjectListSummariesKeepTheWindowAndProjectScope(t *testing.T) {
	database := openClickHouseIntegrationDatabase(t)
	ctx := t.Context()
	if err := migrate.ClickHouseUp(ctx, database, migrations.Files); err != nil {
		t.Fatal(err)
	}
	active, old, empty, excluded := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	to := time.Now().UTC().Truncate(time.Hour)
	from := to.Add(-24 * time.Hour)
	event := func(id uuid.UUID, at time.Time, kind string) map[string]any {
		return map[string]any{
			"project_id": id, "event_id": uuid.New(), "anonymous_user_id": "same-visitor",
			"timestamp": at.Format(time.RFC3339Nano), "received_at": at.Format(time.RFC3339Nano),
			"event_type": kind, "sample_rate": 1,
		}
	}
	sampledError := event(active, to.Add(-time.Hour), "error")
	sampledError["sample_rate"] = 0.5
	insertOverviewRows(t, ctx, database, []map[string]any{
		event(active, from, "page_view"),
		event(active, to.Add(-time.Hour), "page_view"),
		sampledError,
		event(active, to, "page_view"),
		event(old, from.Add(-time.Hour), "page_view"),
		event(excluded, from, "page_view"),
	})
	repository := NewOverviewRepository(database)
	repository.now = func() time.Time { return to.Add(20 * time.Minute) }
	result, err := repository.ProjectList(ctx, []uuid.UUID{active, old, empty})
	if err != nil {
		t.Fatal(err)
	}
	if !result.From.Equal(from) || !result.To.Equal(to) || result.IntervalSeconds != 3600 {
		t.Fatalf("unexpected window %v to %v / %d", result.From, result.To, result.IntervalSeconds)
	}
	got := result.Summaries[active]
	if !got.HasData || got.PageViews != 2 || got.UniqueUsers != 1 || got.ErrorEvents != 1 || len(got.Series) != 2 {
		t.Fatalf("window totals, deduplicated UV and hours = %+v", got)
	}
	if !got.Series[0].Bucket.Equal(from) || got.Series[0].ErrorEvents != 0 ||
		!got.Series[1].Bucket.Equal(to.Add(-time.Hour)) || got.Series[1].ErrorEvents != 1 ||
		got.LatestReceivedAt == nil || !got.LatestReceivedAt.Equal(to.Add(-time.Hour)) {
		t.Fatalf("trend and independent freshness = %+v", got)
	}
	if summary := result.Summaries[old]; summary.LatestReceivedAt != nil || summary.HasData || len(summary.Series) != 0 {
		t.Fatalf("historical reporter = %+v", summary)
	}
	if summary, ok := result.Summaries[empty]; !ok || summary.LatestReceivedAt != nil {
		t.Fatalf("unreported project = %+v", summary)
	}
	if _, ok := result.Summaries[excluded]; ok || len(result.Summaries) != 3 {
		t.Fatal("returned a project outside the requested scope")
	}
}
