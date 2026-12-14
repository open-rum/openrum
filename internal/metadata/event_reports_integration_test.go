//go:build integration

package metadata

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/google/uuid"
	"testing"
)

func TestEventReportLibrary(t *testing.T) {
	db := integrationDatabase(t)
	owner, project := seedIssueProject(t, db)
	member, otherProject := seedIssueProject(t, db)
	viewer, _ := seedIssueProject(t, db)
	ctx := context.Background()
	repo := NewEventReportRepository(db)
	run := func(user uuid.UUID, a *EventReportAction, want error) EventLibrary {
		t.Helper()
		got, err := repo.Library(ctx, user, project, a)
		if !errors.Is(err, want) {
			t.Fatalf("%+v: expected %v, got %v", a, want, err)
		}
		return got
	}
	run(member, nil, ErrNotFound)
	for user, role := range map[uuid.UUID]string{member: "member", viewer: "viewer"} {
		if _, err := db.ExecContext(ctx, `INSERT INTO organization_members(organization_id,user_id,role) SELECT organization_id,$1,$2 FROM projects WHERE id=$3`, user, role, project); err != nil {
			t.Fatal(err)
		}
	}
	cfg := EventReportConfig{Event: "支付完成", Kind: "custom", Name: "Channels", Rank: "property:psp", Fields: []ReportField{{ID: "property:psp"}, {ID: "count"}}, Days: 7, Metric: "count", Sort: "count", Filters: map[string]string{}, Chart: "line"}
	create := EventReportAction{Action: "create", Report: cfg}
	private := run(viewer, &create, nil).Items[0]
	system := cfg
	system.Kind, system.Event = "click", "click"
	run(viewer, &EventReportAction{Action: "create", Report: system}, ErrInvalidEventReport)
	run(viewer, &EventReportAction{Action: "import", Report: system, LegacyID: "old"}, ErrInvalidEventReport)
	run(viewer, &EventReportAction{Action: "update", ID: private.ID, Revision: 1, Report: system}, ErrInvalidEventReport)
	oldID := uuid.New()
	raw, err := json.Marshal(system)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.ExecContext(ctx, `INSERT INTO event_reports(project_id,id,owner_id,config) VALUES($1,$2,$3,$4)`, project, oldID, viewer, raw); err != nil {
		t.Fatal(err)
	}
	system.Name = "Existing clicks"
	run(viewer, &EventReportAction{Action: "update", ID: oldID, Revision: 1, Report: system}, nil)
	run(viewer, &EventReportAction{Action: "delete", ID: oldID, Revision: 2}, nil)
	if got := run(owner, nil, nil); len(got.Items) > 0 {
		t.Fatal("private report visible to owner")
	}
	run(owner, &EventReportAction{Action: "delete", ID: private.ID, Revision: 1}, ErrNotFound)
	create.Shared = true
	run(viewer, &create, ErrForbidden)
	shared := run(member, &create, nil).Items[0]
	if !shared.Shared || !shared.Editable {
		t.Fatal(shared)
	}
	if got, err := repo.Library(ctx, member, otherProject, &EventReportAction{Action: "delete", ID: shared.ID, Revision: 1}); !errors.Is(err, ErrNotFound) {
		t.Fatal(got, err)
	}
	yes := true
	pref := EventReportAction{Action: "preferences", ID: shared.ID, Favorite: &yes, Pinned: &yes}
	userItems := run(viewer, &pref, nil).Items
	if len(userItems) != 2 || userItems[0].Editable || !userItems[0].Pinned || !userItems[0].Favorite {
		t.Fatal(userItems)
	}
	if item := run(member, nil, nil).Items[0]; item.Pinned || item.Favorite {
		t.Fatal("preference leak")
	}
	edit := EventReportAction{Action: "update", ID: shared.ID, Revision: 1, Report: cfg}
	edit.Report.Name = "Updated"
	run(viewer, &edit, ErrForbidden)
	run(member, &edit, nil)
	run(owner, &edit, ErrConfigVersionConflict)
	label := EventReportAction{Action: "label", Label: EventLabel{Kind: cfg.Kind, Event: cfg.Event, DisplayName: "Success"}}
	run(member, &label, ErrForbidden)
	run(owner, &label, nil)
	run(owner, &label, ErrConfigVersionConflict)
	got := run(viewer, nil, nil)
	if len(got.Labels) != 1 || got.Labels[0].DisplayName != "Success" || got.Items[0].Report.Name != "Updated" {
		t.Fatal(got)
	}
	run(owner, &EventReportAction{Action: "delete", ID: shared.ID, Revision: 2}, nil)
	legacy := EventReportAction{Action: "import", Report: cfg, LegacyID: "123", Favorite: &yes}
	run(member, &legacy, nil)
	if got := run(member, &legacy, nil); len(got.Items) != 1 || !got.Items[0].Favorite || got.Items[0].Shared {
		t.Fatal(got)
	}
	if len(run(viewer, nil, nil).Items) != 1 {
		t.Fatal("private import was shared")
	}
}
