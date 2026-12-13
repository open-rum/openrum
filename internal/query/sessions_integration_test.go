//go:build integration

package query

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/migrate"
	"openrum/migrations"
)

func TestSessionRepositoryRollupCrossHourFacetsAndRawFallback(t *testing.T) {
	database := openClickHouseIntegrationDatabase(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := migrate.ClickHouseUp(ctx, database, migrations.Files); err != nil {
		t.Fatal(err)
	}
	truncateOverviewTables(t, ctx, database)

	fixture := readProtocolFixture(t)
	projectID := uuid.New()
	// Use a relative timestamp inside the 14-day raw TTL window.
	hourStart := time.Now().UTC().Truncate(time.Hour).Add(-24 * time.Hour)
	crossHourSession := uuid.New()
	outsideWindowSession := uuid.New()
	syntheticSession := uuid.New()

	makeRow := func(templateIndex int, sessionID uuid.UUID, at time.Time) map[string]any {
		row := fixtureRow(t, fixture, fixture.Events[templateIndex], at)
		row["project_id"] = projectID.String()
		row["event_id"] = uuid.NewString()
		row["session_id"] = sessionID.String()
		row["user_id"] = ""
		return row
	}

	// Session 1 spans across an hour boundary: 00:50 -> 01:10.
	entry := makeRow(0, crossHourSession, hourStart.Add(50*time.Minute))
	entry["route"], entry["page_url_normalized"] = "/landing", "/landing"
	entry["user_id"], entry["browser"], entry["country"] = "user-42", "Chrome", "CN"

	midCustom := makeRow(1, crossHourSession, hourStart.Add(55*time.Minute))
	midCustom["route"], midCustom["page_url_normalized"] = "/pricing", "/pricing"
	midCustom["custom_name"] = "checkout.submit"
	midCustom["browser"], midCustom["country"] = "Chrome", "CN"

	slowAPI := makeRow(3, crossHourSession, hourStart.Add(62*time.Minute))
	slowAPI["route"], slowAPI["page_url_normalized"] = "/checkout", "/checkout"
	slowAPI["api_status"], slowAPI["duration_ms"] = 502, 1450.0
	slowAPI["browser"], slowAPI["country"] = "Chrome", "CN"

	poorVital := metricRow(t, makeRow(2, crossHourSession, hourStart.Add(65*time.Minute)), "LCP", 4200, uuid.NewString())
	poorVital["project_id"] = projectID.String()
	poorVital["session_id"] = crossHourSession.String()
	poorVital["metric_rating"] = "poor"
	poorVital["route"], poorVital["page_url_normalized"] = "/checkout", "/checkout"
	poorVital["browser"], poorVital["country"] = "Chrome", "CN"

	exitErr := makeRow(4, crossHourSession, hourStart.Add(70*time.Minute))
	exitErr["route"], exitErr["page_url_normalized"] = "/confirm", "/confirm"
	exitErr["error_message"] = "payment gateway timeout"
	exitErr["browser"], exitErr["country"] = "Chrome", "CN"

	// Session 2 lives in the same hour bucket (00:05) but before the [00:30, 01:30) query window.
	early := makeRow(0, outsideWindowSession, hourStart.Add(5*time.Minute))
	early["browser"], early["country"] = "Safari", "US"

	// Session 3 is synthetic and must be excluded from both rollup and facets.
	synthetic := makeRow(0, syntheticSession, hourStart.Add(60*time.Minute))
	synthetic["ingest_flags"] = []string{"synthetic"}
	synthetic["browser"], synthetic["country"] = "BotBrowser", "FR"

	insertOverviewRows(t, ctx, database, []map[string]any{entry, midCustom, slowAPI, poorVital, exitErr, early, synthetic})

	repo := NewSessionRepository(database)
	from, to := hourStart.Add(30*time.Minute), hourStart.Add(90*time.Minute)

	page, err := repo.List(ctx, SessionFilters{ProjectID: projectID, From: from, To: to})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Sessions) != 1 || page.HasMore {
		t.Fatalf("expected 1 in-window session, got %+v", page)
	}
	got := page.Sessions[0]
	if got.SessionID != crossHourSession || got.UserID != "user-42" ||
		got.Events != 5 || got.PageViews != 1 || got.CustomEvents != 1 || got.APIFailures != 1 || got.Errors != 1 ||
		got.DurationSeconds != 1200 || got.EntryRoute != "/landing" || got.ExitRoute != "/confirm" ||
		got.SlowestAPI != 1450 || got.PoorVitals != 1 || got.LCP != 4200 || got.Country != "CN" {
		t.Fatalf("unexpected merged cross-hour session: %+v", got)
	}
	if len(page.Facets.Browsers) != 1 || page.Facets.Browsers[0].Value != "Chrome" || page.Facets.Browsers[0].Sessions != 1 ||
		len(page.Facets.Countries) != 1 || page.Facets.Countries[0].Value != "CN" {
		t.Fatalf("unexpected facets: %+v", page.Facets)
	}

	// Signal and dimension filters work on the session_metrics_1h rollup path.
	for _, signal := range []string{"error", "api_failure", "slow_api", "poor_vital"} {
		filtered, err := repo.List(ctx, SessionFilters{
			ProjectID: projectID, From: from, To: to,
			Environment: "production", Browser: "Chrome", Country: "CN",
			Signal: signal, MinimumEvents: 5, MinimumDuration: 1000, Sort: "errors",
		})
		if err != nil || len(filtered.Sessions) != 1 || filtered.Sessions[0].SessionID != crossHourSession {
			t.Fatalf("rollup signal %s=%+v err=%v", signal, filtered, err)
		}
	}

	for _, sort := range []string{"latest", "events"} {
		filtered, err := repo.List(ctx, SessionFilters{ProjectID: projectID, From: from, To: to, Sort: sort, Query: "errors:>0 AND api_failures:>0 AND slowest_api:>=1s AND poor_vitals:>0"})
		if err != nil || len(filtered.Sessions) != 1 || filtered.Sessions[0].SessionID != crossHourSession || filtered.Sessions[0].PoorVitals != 1 {
			t.Fatalf("combined signals sort=%s result=%+v err=%v", sort, filtered, err)
		}
	}
	// Event-level filters (intermediate route, error message search, structured query) fall back to raw rum_events.
	for _, rawFilter := range []SessionFilters{
		{ProjectID: projectID, From: from, To: to, Route: "/pricing"},
		{ProjectID: projectID, From: from, To: to, Search: "gateway timeout"},
		{ProjectID: projectID, From: from, To: to, Query: "event:checkout.submit"},
	} {
		filtered, err := repo.List(ctx, rawFilter)
		if err != nil || len(filtered.Sessions) != 1 || filtered.Sessions[0].SessionID != crossHourSession {
			t.Fatalf("raw fallback %+v=%+v err=%v", rawFilter, filtered, err)
		}
	}
}
