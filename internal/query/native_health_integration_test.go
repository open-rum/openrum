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
		_, err := db.ExecContext(ctx, `INSERT INTO rum_events (project_id,session_id,event_id,timestamp,environment,os,sdk_name,release,dist,anonymous_user_id,event_type,custom_name,error_mechanism,fingerprint) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, project, id, uuid.New(), at, "production", "Android", "@openrum/react-native", "2.4", dist, user, typ, custom, kind, "same-issue")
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
	result, err := repo.GetMobile(ctx, MobilePerformanceFilters{ProjectID: project, From: from, To: f.To, View: "native"})
	if err != nil || result.Native == nil || result.Native.Sessions != 4 || result.Native.AndroidSessions != 4 || result.Native.ANRSessions != 1 || result.Native.Users != 2 || result.Native.CrashedUsers != 1 || len(result.Native.Trend) != 1 || result.Native.Trend[0].CrashedSessions != 1 {
		t.Fatalf("overview=%+v err=%v", result.Native, err)
	}
	marker, err := repo.GetMobile(ctx, MobilePerformanceFilters{ProjectID: project, From: from, To: f.To, View: "native-marker"})
	if err != nil || marker.NativeMarker == nil || !marker.NativeMarker.Equal(from) {
		t.Fatalf("marker=%v err=%v", marker.NativeMarker, err)
	}
	missing, err := repo.GetMobile(ctx, MobilePerformanceFilters{ProjectID: project, From: from, To: f.To, Environment: "staging", View: "native-marker"})
	if err != nil || missing.NativeMarker != nil {
		t.Fatalf("unexpected marker=%v err=%v", missing.NativeMarker, err)
	}
	empty, err := repo.GetMobile(ctx, MobilePerformanceFilters{ProjectID: project, From: from, To: f.To, View: "native", Environment: "staging"})
	if err != nil || empty.Native == nil || empty.Native.Sessions != 0 || len(empty.Native.Trend) != 0 {
		t.Fatalf("empty=%+v err=%v", empty.Native, err)
	}
	add(uuid.New(), "c", "1", "rn.android.oom", from)
	add(uuid.New(), "c", "1", "rn.ios.signal", from)
	for category, want := range map[string]uint64{"crash": 4, "oom": 1, "anr": 1, "js": 1} {
		filter, err := NormalizeIssueFilters(IssueFilters{ProjectID: project, From: from, To: f.To, Query: "error.kind:" + category})
		if err != nil || issueUsesRawEvents(filter) {
			t.Fatalf("filter %s: %v", category, err)
		}
		for _, raw := range []bool{false, true} {
			where, args := issueWhere(filter)
			sql := "SELECT uniqCombined64Merge(events) FROM issue_metrics_5m WHERE "
			if raw {
				where, args = issueEventWhere(filter)
				sql = "SELECT count() FROM rum_events WHERE "
			}
			var got uint64
			if err := db.QueryRowContext(ctx, sql+where, args...).Scan(&got); err != nil || got != want {
				t.Fatalf("category=%s raw=%t got=%d want=%d err=%v", category, raw, got, want, err)
			}
		}
	}
	f.OS = "iOS"
	if rows, err = repo.nativeBuilds(ctx, f); err != nil || len(rows) != 0 {
		t.Fatalf("unmonitored platform: %+v %v", rows, err)
	}
}
