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

func TestResourceRepositoryAggregatesFiltersSortsAndSamples(t *testing.T) {
	database := openClickHouseIntegrationDatabase(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := migrate.ClickHouseUp(ctx, database, migrations.Files); err != nil {
		t.Fatal(err)
	}
	truncateOverviewTables(t, ctx, database)
	fixture := readProtocolFixture(t)
	projectID := uuid.MustParse("018f4d9c-83a1-76c9-81c2-3020ab660000")
	from := time.Now().UTC().Truncate(time.Hour).Add(-3 * time.Hour)
	filters := ResourceFilters{ProjectID: projectID, From: from, To: from.Add(time.Hour)}
	repository := NewResourceRepository(database)

	empty, err := repository.Overview(ctx, filters)
	if err != nil {
		t.Fatal(err)
	}
	if empty.Summary.Loads != 0 || empty.Summary.P75 != nil || len(empty.Trend) != 0 || len(empty.Types) != 0 ||
		len(empty.TopSlow) != 0 || len(empty.TopFailing) != 0 || empty.IntervalSeconds != 120 {
		t.Fatalf("empty overview=%+v", empty)
	}

	base := fixtureRow(t, fixture, fixture.Events[0], from.Add(10*time.Minute))
	resource := func(kind, url string, duration float64, success bool, rate float64, environment string) map[string]any {
		row := cloneRow(t, base)
		row["event_id"], row["event_type"], row["navigation_type"] = uuid.NewString(), "resource", ""
		row["resource_type"], row["resource_url"], row["resource_host"] = kind, url, "cdn.example.com"
		row["duration_ms"], row["resource_success"], row["sample_rate"], row["environment"] = duration, success, rate, environment
		row["transfer_size"], row["resource_encoded_body_size"], row["resource_status"] = 1000, 900, 200
		if !success {
			// An error page's bytes must not count toward the asset's size.
			row["duration_ms"], row["transfer_size"], row["resource_encoded_body_size"], row["resource_status"] = 0.0, 500, 400, 404
		}
		return row
	}
	const script, image = "https://cdn.example.com/app.:hash.js", "https://cdn.example.com/hero.png"
	rows := make([]map[string]any, 0, 40)
	for index := range 25 {
		row := resource("script", script, float64(100+index), true, 0.1, "production")
		row["country"] = map[bool]string{true: "US", false: "DE"}[index%5 != 0]
		if index == 0 {
			// A cross-origin load without Timing-Allow-Origin: no size is known.
			row["transfer_size"], row["resource_encoded_body_size"] = 0, 0
		}
		rows = append(rows, row)
	}
	for range 4 {
		row := resource("image", image, 900, true, 0.1, "production")
		row["country"] = "JP"
		rows = append(rows, row)
	}
	for range 2 {
		row := resource("image", image, 0, false, 1, "production")
		row["country"] = "JP"
		rows = append(rows, row)
	}
	rows = append(rows, resource("font", "https://cdn.example.com/inter.woff2", 50, true, 0.1, "staging"))
	insertOverviewRows(t, ctx, database, rows)

	production := filters
	production.Environment = "production"
	overview, err := repository.Overview(ctx, production)
	if err != nil {
		t.Fatal(err)
	}
	summary := overview.Summary
	previousFilters := production
	previousFilters.SummaryOnly = true
	previous, err := repository.Overview(ctx, previousFilters)
	if err != nil || previous.Summary.Loads != summary.Loads || previous.Summary.P95 == nil || summary.P95 == nil || *previous.Summary.P95 != *summary.P95 || previous.Trend != nil || previous.Types != nil || previous.TopSlow != nil || previous.TopFailing != nil || previous.Countries != nil {
		t.Fatalf("summary-only overview=%+v err=%v", previous, err)
	}
	// 29 sampled successes at 0.1 stand for 290 loads; the 2 failures count once each.
	if summary.Loads != 31 || summary.Failures != 2 || summary.Resources != 2 || !near(summary.Estimated, 292) ||
		summary.FailureRate == nil || !near(*summary.FailureRate, 2.0/292) || summary.P75 == nil || summary.SizedLoads != 28 || summary.AvgTransferBytes == nil || *summary.AvgTransferBytes != 1000 ||
		summary.CacheHitRate == nil || *summary.CacheHitRate != 0 {
		t.Fatalf("summary=%+v", summary)
	}
	if len(overview.Types) != 2 || overview.Types[0].Type != "script" || len(overview.Trend) != 1 || overview.Trend[0].Failures != 2 {
		t.Fatalf("types=%+v trend=%+v", overview.Types, overview.Trend)
	}
	if len(overview.TopFailing) != 1 || overview.TopFailing[0].URL != image || len(overview.TopSlow) != 1 || overview.TopSlow[0].URL != script {
		t.Fatalf("topFailing=%+v topSlow=%+v", overview.TopFailing, overview.TopSlow)
	}

	list, err := repository.List(ctx, ResourceFilters{ProjectID: projectID, From: from, To: from.Add(time.Hour), Sort: "failureRate", Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if list.Total != 3 || len(list.Resources) != 2 || list.Resources[0].URL != image {
		t.Fatalf("list=%+v", list)
	}
	paged, err := repository.List(ctx, ResourceFilters{ProjectID: projectID, From: from, To: from.Add(time.Hour), Limit: 2, Offset: 2})
	if err != nil || len(paged.Resources) != 1 {
		t.Fatalf("paged=%+v err=%v", paged, err)
	}
	failed, err := repository.List(ctx, ResourceFilters{ProjectID: projectID, From: from, To: from.Add(time.Hour), OnlyFailed: true})
	if err != nil || failed.Total != 1 || len(failed.Resources) != 1 || failed.Resources[0].Failures != 2 {
		t.Fatalf("failed=%+v err=%v", failed, err)
	}
	fonts, err := repository.List(ctx, ResourceFilters{ProjectID: projectID, From: from, To: from.Add(time.Hour), Type: "font", Search: "INTER"})
	if err != nil || fonts.Total != 1 || fonts.Resources[0].Type != "font" {
		t.Fatalf("fonts=%+v err=%v", fonts, err)
	}

	samples, err := repository.Samples(ctx, ResourceFilters{ProjectID: projectID, From: from, To: from.Add(time.Hour), URL: image, Sample: "failed"})
	if err != nil || len(samples.Samples) != 2 || samples.Samples[0].Success || samples.Samples[0].Status != 404 {
		t.Fatalf("failed samples=%+v err=%v", samples, err)
	}
	if samples.Summary == nil || samples.Summary.Failures != 2 || samples.Summary.Host != "cdn.example.com" ||
		len(samples.Countries) != 1 || samples.Countries[0].Country != "JP" || samples.Countries[0].Loads != 6 || samples.Samples[0].Country != "JP" {
		t.Fatalf("image summary=%+v countries=%+v", samples.Summary, samples.Countries)
	}
	slow, err := repository.Samples(ctx, ResourceFilters{ProjectID: projectID, From: from, To: from.Add(time.Hour), URL: script, Sample: "slow"})
	if err != nil || len(slow.Samples) != 25 || slow.Samples[0].DurationMS != 124 || slow.Samples[0].PageURL == "" {
		t.Fatalf("slow samples=%+v err=%v", slow.Samples[:1], err)
	}
	if len(slow.Countries) != 2 || slow.Countries[0].Country != "US" || slow.Countries[0].Loads != 20 || slow.Countries[1].Loads != 5 {
		t.Fatalf("script countries=%+v", slow.Countries)
	}
	german, err := repository.Samples(ctx, ResourceFilters{ProjectID: projectID, From: from, To: from.Add(time.Hour), URL: script, Country: "de"})
	if err != nil || len(german.Samples) != 5 || german.Samples[0].Country != "DE" {
		t.Fatalf("german samples=%d err=%v", len(german.Samples), err)
	}
	// Countries stay complete while one is selected; routes follow the selection.
	if len(german.Countries) != 2 || len(german.Routes) != 1 || german.Routes[0].Loads != 5 || german.Routes[0].Route == "" {
		t.Fatalf("german countries=%+v routes=%+v", german.Countries, german.Routes)
	}
	if len(slow.Trend) != 1 || slow.Trend[0].Loads != 25 || slow.Trend[0].P95 == nil || slow.IntervalSeconds != 120 {
		t.Fatalf("script trend=%+v interval=%d", slow.Trend, slow.IntervalSeconds)
	}
	if len(samples.Routes) != 1 || samples.Routes[0].Failures != 2 || samples.Routes[0].P95 == nil {
		t.Fatalf("image routes=%+v", samples.Routes)
	}

	// Countries come from resource_country_1m; a country narrows the summary, trend and types.
	byCountry := map[string]uint64{}
	for _, country := range overview.Countries {
		byCountry[country.Country] = country.Loads
	}
	if len(overview.Countries) != 3 || byCountry["US"] != 20 || byCountry["DE"] != 5 || byCountry["JP"] != 6 || overview.Countries[0].Country != "US" {
		t.Fatalf("countries=%+v", overview.Countries)
	}
	japan := production
	japan.Country = "JP"
	japanese, err := repository.Overview(ctx, japan)
	if err != nil {
		t.Fatal(err)
	}
	if japanese.Country != "JP" || japanese.Summary.Loads != 6 || japanese.Summary.Failures != 2 || len(japanese.Types) != 1 ||
		japanese.Types[0].Type != "image" || len(japanese.Trend) != 1 || japanese.Trend[0].Failures != 2 || len(japanese.Countries) != 3 {
		t.Fatalf("japan overview=%+v", japanese)
	}
	// The country rollup has no url, so a search there matches the host.
	japan.Search = "hero.png"
	if hidden, err := repository.Overview(ctx, japan); err != nil || hidden.Summary.Loads != 0 {
		t.Fatalf("url search in country rollup=%+v err=%v", hidden.Summary, err)
	}
}
