//go:build integration

package query

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/migrate"
	"openrum/migrations"
)

func TestBehaviorEventDetail(t *testing.T) {
	database := openClickHouseIntegrationDatabase(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := migrate.ClickHouseUp(ctx, database, migrations.Files); err != nil {
		t.Fatal(err)
	}
	projectID := uuid.New()
	// Relative to now: raw events expire after 14 days. The event last occurs three days
	// before the end of a week-long range, so the range's final day holds none of it.
	to := time.Now().UTC().Truncate(time.Hour)
	from := to.Add(-7 * 24 * time.Hour)
	last := to.Add(-3 * 24 * time.Hour).Add(17 * time.Minute)
	plans := []string{"pro", "pro", "pro", "pro", "free", "free", "free", "team", "team", "edu", "trial", "gift"}
	for index, plan := range plans {
		at := last.Add(-time.Duration(index) * time.Minute)
		if _, err := database.ExecContext(ctx, `INSERT INTO rum_events
			(project_id,event_id,event_type,timestamp,received_at,environment,session_id,anonymous_user_id,page_id,sample_rate,custom_name,attributes,ingest_flags)
			VALUES (?,?,'custom',?,?,'production',?,?,?,1,'checkout',map('plan',?,'step','pay'),[])`,
			projectID, uuid.New(), at, at, uuid.New(), "user", uuid.New(), plan); err != nil {
			t.Fatal(err)
		}
	}
	// Two days before the last one: inside the range, outside the day the samples read.
	early := last.Add(-2 * 24 * time.Hour)
	if _, err := database.ExecContext(ctx, `INSERT INTO rum_events
		(project_id,event_id,event_type,timestamp,received_at,environment,session_id,anonymous_user_id,page_id,sample_rate,custom_name,attributes,ingest_flags)
		VALUES (?,?,'custom',?,?,'production',?,'user',?,1,'checkout',map('plan','early'),[])`,
		projectID, uuid.New(), early, early, uuid.New(), uuid.New()); err != nil {
		t.Fatal(err)
	}

	repository := NewBehaviorRepository(database)
	filters := BehaviorFilters{ProjectID: projectID, From: from, To: to, EventName: "checkout", Dimension: "country"}
	result, err := repository.Get(ctx, filters)
	if err != nil {
		t.Fatal(err)
	}
	var plan BehaviorPropertySummary
	for _, property := range result.Properties {
		if property.Name == "plan" {
			plan = property
		}
	}
	if len(plan.TopValues) != behaviorPropertyTopValues || plan.TopValues[0] != (BehaviorPropertyValue{Value: "pro", Events: 4}) ||
		plan.TopValues[1] != (BehaviorPropertyValue{Value: "free", Events: 3}) || plan.TopValues[2].Value != "team" {
		t.Fatalf("plan values=%+v", plan.TopValues)
	}
	// Across every event a property name means nothing in particular, so no values are read.
	all, err := repository.Get(ctx, BehaviorFilters{ProjectID: projectID, From: from, To: to, Dimension: "country"})
	if err != nil {
		t.Fatal(err)
	}
	for _, property := range all.Properties {
		if len(property.TopValues) != 0 {
			t.Fatalf("unselected event property=%+v", property)
		}
	}

	samples, err := repository.ListSamples(ctx, filters)
	if err != nil {
		t.Fatal(err)
	}
	if len(samples.Samples) != len(plans) || samples.Samples[0].Attributes["plan"] != "pro" {
		t.Fatalf("samples=%d first=%+v", len(samples.Samples), samples.Samples)
	}
	wantTo := last.Truncate(time.Minute).Add(time.Minute)
	if samples.Window == nil || !samples.Window.To.Equal(wantTo) || !samples.Window.From.Equal(wantTo.Add(-24*time.Hour)) {
		t.Fatalf("window=%+v want to %s", samples.Window, wantTo)
	}

	quiet, err := repository.ListSamples(ctx, BehaviorFilters{
		ProjectID: projectID, From: from, To: to, EventName: "never_sent", Dimension: "country",
	})
	if err != nil || len(quiet.Samples) != 0 || quiet.Window != nil {
		t.Fatalf("quiet=%+v err=%v", quiet, err)
	}
	if _, err := repository.ListSamples(ctx, BehaviorFilters{
		ProjectID: projectID, From: to.Add(-31 * 24 * time.Hour), To: to, EventName: "checkout", Dimension: "country",
	}); !errors.Is(err, ErrInvalidBehaviorFilters) {
		t.Fatalf("31-day range err=%v", err)
	}
}

func TestBehaviorComparison(t *testing.T) {
	db := openClickHouseIntegrationDatabase(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := migrate.ClickHouseUp(ctx, db, migrations.Files); err != nil {
		t.Fatal(err)
	}
	id := uuid.New()
	end := time.Now().UTC().Truncate(time.Minute)
	for i, offset := range []int{1, 2, 3, 62, 74, 80, 96} {
		name := "purchase"
		env := "production"
		if i == 2 {
			name = "signup"
		}
		if i == 6 {
			env = "staging"
		}
		at := end.Add(-time.Duration(offset) * time.Minute)
		if _, err := db.ExecContext(ctx, `INSERT INTO rum_events
  (project_id,event_id,event_type,timestamp,received_at,environment,session_id,anonymous_user_id,page_id,sample_rate,custom_name,ingest_flags)
  VALUES (?,?,'custom',?,?,?,?,'user',?,1,?,[])`, id, uuid.New(), at, at, env, uuid.New(), uuid.New(), name); err != nil {
			t.Fatal(err)
		}
	}
	r := NewBehaviorRepository(db)
	f := BehaviorFilters{ProjectID: id, From: end.Add(-61 * time.Minute), To: end, Environment: "production", Projection: "directory", MaxPoints: ConsoleSeriesMaxPoints}
	result, err := r.Get(ctx, f)
	if err != nil || len(result.Catalog) != 2 || len(result.Trend) != 0 || result.Totals.Events != 3 {
		t.Fatalf("directory %+v err=%v", result, err)
	}
	for i, count := range []uint64{3, 0} {
		got := result.Catalog[i].PreviousEvents
		if got == nil || *got != count {
			t.Fatalf("counts %+v", result.Catalog)
		}
	}
	if result.CustomChanges == nil || result.CustomChanges.Increase == nil || result.CustomChanges.Decrease == nil || result.CustomChanges.Increase.Name != "signup" || result.CustomChanges.Decrease.Name != "purchase" {
		t.Fatalf("unexpected changes: %+v", result.CustomChanges)
	}
	f.Projection, f.EventKind, f.EventName = "detail", "custom", "purchase"
	result, err = r.Get(ctx, f)
	if err != nil || len(result.Catalog) != 0 || result.Totals.Events != 2 || result.Previous == nil || result.Previous.Totals.Events != 3 || result.Previous.Totals.UniqueUsers != 1 || result.Previous.Totals.UniqueSessions != 3 {
		t.Fatalf("detail %+v previous %+v err=%v", result, result.Previous, err)
	}
	var count uint64
	for _, p := range result.Previous.Trend {
		if p.Bucket.Before(f.From.Add(-5*time.Minute)) || !p.Bucket.Before(end) {
			t.Fatal(p)
		}
		count += p.Metric.Events
	}
	if count != 3 {
		t.Fatal(count)
	}
	// Exercise the 200-row cap with a different ranking in the preceding period.
	if _, err := db.ExecContext(ctx, `INSERT INTO rum_events
 (project_id,event_id,event_type,timestamp,received_at,environment,session_id,anonymous_user_id,page_id,sample_rate,custom_name,ingest_flags)
 SELECT ?,generateUUIDv4(),'custom',addMinutes(toDateTime(?),-if(number<240,2,80)),now(),'production',generateUUIDv4(),'user',generateUUIDv4(),1,concat('action_',toString(number%240)),[] FROM numbers(480)`, id, end.Unix()); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO rum_events
 (project_id,event_id,event_type,timestamp,received_at,environment,session_id,anonymous_user_id,page_id,sample_rate,custom_name,ingest_flags)
 SELECT ?,generateUUIDv4(),'custom',addMinutes(toDateTime(?),-80),now(),'production',generateUUIDv4(),'user',generateUUIDv4(),1,'stopped',[] FROM numbers(7)`, id, end.Unix()); err != nil {
		t.Fatal(err)
	}
	f.Projection, f.EventKind, f.EventName = "directory", "", ""
	many, err := r.Get(ctx, f)
	if err != nil || len(many.Catalog) != 200 {
		t.Fatalf("catalog size %d: %v", len(many.Catalog), err)
	}
	if many.CustomChanges == nil || many.CustomChanges.Decrease == nil || *many.CustomChanges.Decrease != (CustomEventChange{Name: "stopped", PreviousEvents: 7}) || many.CustomChanges.Increase == nil || many.CustomChanges.Increase.Name != "signup" {
		t.Fatalf("missed changes outside top 200: %+v", many.CustomChanges)
	}
	for _, row := range many.Catalog {
		if row.PreviousEvents == nil || (row.Name != "purchase" && *row.PreviousEvents != 1) {
			t.Fatalf("missing previous count %+v", row)
		}
	}
	f.From = end.Add(-8 * 24 * time.Hour)
	long, err := r.Get(ctx, f)
	if err != nil || len(long.Catalog) != 200 || long.Catalog[0].PreviousEvents != nil {
		t.Fatalf("long range: %v", err)
	}

}
