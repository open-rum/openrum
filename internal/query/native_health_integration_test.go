//go:build integration

package query

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/migrate"
	"openrum/migrations"
)

func TestNativeBuildHealth(t *testing.T) {
	db := openClickHouseIntegrationDatabase(t)
	ctx := t.Context()
	if err := migrate.ClickHouseUp(ctx, db, migrations.Files); err != nil {
		t.Fatal(err)
	}
	from := time.Now().UTC().Truncate(time.Hour).Add(-4 * time.Hour)
	project := uuid.New()
	add := func(id uuid.UUID, user, dist, kind string, at time.Time) {
		t.Helper()
		typ, custom := "error", ""
		if kind == "monitor" {
			typ, custom = "custom", "rn.native.monitored"
		}
		_, err := db.ExecContext(ctx, `INSERT INTO rum_events (project_id,session_id,event_id,timestamp,environment,os,sdk_name,release,dist,anonymous_user_id,event_type,custom_name,error_mechanism) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, project, id, uuid.New(), at, "production", "Android", "@openrum/react-native", "2.4", dist, user, typ, custom, kind)
		if err != nil {
			t.Fatal(err)
		}
	}
	first := uuid.New()
	add(first, "a", "1", "monitor", from)
	add(first, "a", "1", "rn.android.crash", from.Add(time.Hour))
	add(first, "a", "1", "rn.android.crash", from.Add(time.Hour))
	add(uuid.New(), "a", "1", "monitor", from)
	second := uuid.New()
	add(second, "b", "1", "monitor", from)
	add(second, "b", "1", "rn.android.anr", from)
	add(second, "b", "1", "rn.fatal_error", from)
	add(uuid.New(), "c", "1", "rn.android.crash", from)
	add(uuid.New(), "a", "2", "monitor", from)
	repo := NewPerformanceRepository(db)
	f := MobilePerformanceFilters{ProjectID: project, Environment: "production", From: from, To: from.Add(2 * time.Hour), OS: "Android", Release: "2.4"}
	rows, err := repo.nativeBuilds(ctx, f)
	if err != nil || len(rows) != 2 || rows[0].Sessions != 3 || rows[0].CrashedSessions != 1 || rows[0].Users != 2 || rows[0].CrashedUsers != 1 || rows[1].Dist != "2" || rows[1].CrashedUsers != 0 {
		t.Fatalf("rows=%+v err=%v", rows, err)
	}
	f.OS = "iOS"
	if rows, err = repo.nativeBuilds(ctx, f); err != nil || len(rows) != 0 {
		t.Fatalf("unmonitored platform: %+v %v", rows, err)
	}
}
