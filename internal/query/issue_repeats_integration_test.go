//go:build integration

package query

import (
	"context"
	"sort"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/migrate"
	"openrum/migrations"
)

// The Browser SDK folds repeats of one error into a summary event carrying
// `repeat_count`. Issue counts and the Overview's estimated errors must count
// the occurrences, not the rows, whether they read the rollup or raw events.
func TestIssueCountsIncludeFoldedRepeats(t *testing.T) {
	database := openClickHouseIntegrationDatabase(t)
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	if err := migrate.ClickHouseUp(ctx, database, migrations.Files); err != nil {
		t.Fatal(err)
	}
	projectID := uuid.New()
	at := time.Now().UTC().Truncate(time.Minute).Add(-2 * time.Hour)
	from, to := at.Add(-time.Hour), at.Add(time.Hour)
	errorRow := func(repeats int, user string) map[string]any {
		row := map[string]any{
			"fingerprint": "fp-repeat", "fingerprint_version": 1, "error_type": "TypeError",
			"error_message": "render loop", "user_id": user, "sample_rate": 0.5,
		}
		// Rows from an SDK that predates the field leave the column at its default.
		if repeats > 0 {
			row["error_repeat_count"] = repeats
		}
		return metricsEvent(projectID.String(), "error", at, row)
	}
	insert := "INSERT INTO rum_events SETTINGS insert_distributed_sync=1,date_time_input_format='best_effort' FORMAT JSONEachRow\n" +
		encodeMetricsRows(t, []map[string]any{errorRow(0, "alice"), errorRow(1, "alice"), errorRow(40, "alice")})
	if _, err := database.ExecContext(ctx, insert); err != nil {
		t.Fatal(err)
	}

	repository := NewIssuesRepository(database, noIssueStates{})
	for name, filters := range map[string]IssueFilters{
		"rollup": {ProjectID: projectID, From: from, To: to},
		"raw":    {ProjectID: projectID, From: from, To: to, UserID: "alice"},
	} {
		page, err := repository.List(ctx, filters)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if len(page.Issues) != 1 || page.Issues[0].Events != 42 {
			t.Fatalf("%s: issues=%+v, want one Issue with 42 occurrences", name, page.Issues)
		}
	}
	trend, err := repository.Trend(ctx, IssueFilters{ProjectID: projectID, From: from, To: to}, "fp-repeat")
	if err != nil {
		t.Fatal(err)
	}
	var total uint64
	for _, point := range trend {
		total += point.Events
	}
	if total != 42 {
		t.Fatalf("trend total=%d, want 42", total)
	}

	var estimated float64
	if err := database.QueryRowContext(ctx, `SELECT sumMerge(error_estimated) FROM project_metrics_1m WHERE project_id = ?`, projectID).Scan(&estimated); err != nil {
		t.Fatal(err)
	}
	if !near(estimated, 84) {
		t.Fatalf("error_estimated=%v, want 42 occurrences at a 0.5 sample rate", estimated)
	}

	// Sessions count occurrences too, on the rollup and on the raw fallback.
	sessions := NewSessionRepository(database)
	for name, filters := range map[string]SessionFilters{
		"rollup": {ProjectID: projectID, From: from, To: to},
		"raw":    {ProjectID: projectID, From: from, To: to, Route: "/"},
	} {
		page, err := sessions.List(ctx, filters)
		if err != nil {
			t.Fatalf("%s sessions: %v", name, err)
		}
		if len(page.Sessions) != 1 || page.Sessions[0].Errors != 42 {
			t.Fatalf("%s sessions=%+v, want one Session with 42 errors", name, page.Sessions)
		}
	}
	sessionID := uuid.NewSHA1(uuid.NameSpaceOID, []byte("s-default"))
	timeline, err := sessions.ListSession(ctx, SessionTimelineFilters{ProjectID: projectID, SessionID: sessionID, From: from, To: to, Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	repeats := make([]uint32, 0, len(timeline.Events))
	for _, event := range timeline.Events {
		repeats = append(repeats, event.RepeatCount)
	}
	sort.Slice(repeats, func(a, b int) bool { return repeats[a] < repeats[b] })
	if timeline.Session.Errors != 42 || len(repeats) != 3 || repeats[0] != 1 || repeats[1] != 1 || repeats[2] != 40 {
		t.Fatalf("timeline errors=%d repeats=%v", timeline.Session.Errors, repeats)
	}

	// Event detail and the Issue's sample list carry each event's count.
	events := NewEventRepository(database)
	samples, err := events.ListIssueEvents(ctx, IssueFilters{ProjectID: projectID, From: from, To: to, Limit: 10}, "fp-repeat")
	if err != nil {
		t.Fatal(err)
	}
	var folded uuid.UUID
	for _, sample := range samples.Events {
		if sample.RepeatCount == 40 {
			folded = sample.EventID
		} else if sample.RepeatCount != 1 {
			t.Fatalf("sample repeat=%d, want 1 for a single occurrence", sample.RepeatCount)
		}
	}
	detail, err := events.Get(ctx, folded)
	if err != nil {
		t.Fatal(err)
	}
	if detail.RepeatCount != 40 {
		t.Fatalf("detail repeat=%d", detail.RepeatCount)
	}
}
