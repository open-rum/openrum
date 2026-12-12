//go:build integration

package consumerservice

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/filter"
	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/internal/query"
	"openrum/migrations"
)

func TestFilterStatsBatchRoundTrip(t *testing.T) {
	dsn := safeClickHouseIntegrationDSN(t)
	db, err := migrate.OpenClickHouse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	ctx := t.Context()
	if err := migrate.ClickHouseUp(ctx, db, migrations.Files); err != nil {
		t.Fatal(err)
	}
	writer, err := OpenBufferedClickHouseWriter(ctx, dsn, DefaultClickHouseWriterOptions())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = writer.Close() }()
	now := time.Now().UTC().Truncate(time.Minute)
	project := uuid.New()
	counts := map[filter.Match]uint64{
		{Reason: "total", Mode: filter.ModeEnforced}:                        3,
		{Reason: "total", Mode: filter.ModeDryRun}:                          2,
		{Reason: filter.ReasonBot, Mode: filter.ModeEnforced}:               3,
		{Reason: filter.ReasonRule, RuleID: "bot", Mode: filter.ModeDryRun}: 2,
	}
	batch := filterBatch{
		{project, now.Add(-time.Minute)}:    counts,
		{project, now.Add(-48 * time.Hour)}: counts,
		{uuid.New(), now.Add(-time.Minute)}: counts,
	}
	policies := fixedRetentionPolicies{policy: metadata.ProjectRetentionPolicy{AggregateDays: 30}}
	for range 2 {
		if err := writer.writeFilterStats(ctx, batch, policies); err != nil {
			t.Fatal(err)
		}
	}
	for days, want := range map[int]uint64{1: 2, 7: 4} {
		got, err := query.NewFilterStatsRepository(db).Get(ctx, project, now.AddDate(0, 0, -days), now)
		if err != nil {
			t.Fatal(err)
		}
		if got.Totals.Enforced != 3*want || got.Totals.DryRun != 2*want || got.Builtin["bot"].Enforced != 3*want || got.Rules["bot"].DryRun != 2*want {
			t.Errorf("%d days: %+v", days, got)
		}
	}

	// An all-dropped envelope must still contribute both its filtered counts
	// and its rejected usage, even when shutdown interrupts the flush timer.
	source, _, _, consumer := testConsumer(t, validQueuePayload(t))
	consumer.filters = NewCachedFilterSettingsProvider(&stubFilterRepository{settings: filter.Settings{
		Rules: []filter.Rule{{ID: "agent", Kind: filter.KindUserAgent, Pattern: "*Chrome*", Mode: filter.ModeEnforced}},
	}}, time.Minute)
	consumer.filterStats = NewFilterStats(ctx, writer, policies, zerolog.Nop())
	consumer.usage = writer
	current := &preparedMessage{message: source.message}
	err = consumer.processGroup(ctx, []*preparedMessage{current})
	consumer.filterStats.Close()
	if err != nil {
		t.Fatal(err)
	}
	id := current.hits.project
	got, err := query.NewFilterStatsRepository(db).Get(ctx, id, now.Add(-time.Hour), now.Add(time.Hour))
	if err != nil || got.Totals.Enforced != 5 || got.Rules["agent"].Enforced != 5 {
		t.Fatalf("committed counts %+v, %v", got, err)
	}
	var rejected uint64
	if err := db.QueryRowContext(ctx, "SELECT sum(event_count) FROM usage_records WHERE project_id=? AND outcome='rejected'", id).Scan(&rejected); err != nil || rejected != 5 {
		t.Fatalf("rejected usage %d: %v", rejected, err)
	}
}
