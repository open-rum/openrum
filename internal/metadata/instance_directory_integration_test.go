//go:build integration

package metadata

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestInstanceDirectoryListsUsersOrganizationsAndProjects(t *testing.T) {
	database := openIntegrationDatabase(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	marker := "dir" + uuid.NewString()[:8]
	ownerID, adminID, memberID := uuid.New(), uuid.New(), uuid.New()
	firstOrganizationID, secondOrganizationID := uuid.New(), uuid.New()
	base := time.Now().UTC().Add(-time.Hour)
	users := []struct {
		id    uuid.UUID
		email string
		name  string
		at    time.Time
	}{
		{ownerID, marker + "-owner@example.com", "Owner " + marker, base},
		{adminID, marker + "-admin@example.com", "Admin", base.Add(time.Minute)},
		{memberID, marker + "-member@example.com", "Percent_100%", base.Add(2 * time.Minute)},
	}
	for _, user := range users {
		mustExecDatabase(t, ctx, database,
			"INSERT INTO users (id,email,display_name,password_hash,created_at) VALUES ($1,$2,$3,'secret-hash',$4)",
			user.id, user.email, user.name, user.at)
	}
	defer func() {
		cleanup := context.WithoutCancel(ctx)
		_, _ = database.ExecContext(cleanup, "DELETE FROM organizations WHERE id=ANY($1)",
			[]uuid.UUID{firstOrganizationID, secondOrganizationID})
		_, _ = database.ExecContext(cleanup, "DELETE FROM instance_members WHERE user_id=ANY($1)",
			[]uuid.UUID{ownerID, adminID})
		_, _ = database.ExecContext(cleanup, "DELETE FROM users WHERE id=ANY($1)",
			[]uuid.UUID{ownerID, adminID, memberID})
	}()
	mustExecDatabase(t, ctx, database,
		"INSERT INTO instance_members (user_id,role,created_by) VALUES ($1,'instance_owner',$1),($2,'instance_admin',$1)",
		ownerID, adminID)
	mustExecDatabase(t, ctx, database,
		`INSERT INTO organizations (id,name,slug,created_by,created_at)
		 VALUES ($1,'First '||$3::text,$3||'-first',$4,$5),($2,'Second',$3||'-second',$4,$6)`,
		firstOrganizationID, secondOrganizationID, marker, ownerID, base, base.Add(time.Minute))
	mustExecDatabase(t, ctx, database,
		`INSERT INTO organization_members (organization_id,user_id,role)
		 VALUES ($1,$3,'owner'),($1,$4,'member'),($2,$3,'owner')`,
		firstOrganizationID, secondOrganizationID, ownerID, memberID)
	mustExecDatabase(t, ctx, database,
		`INSERT INTO projects (organization_id,name,slug,description,status,created_at)
		 VALUES ($1,'Web','web','Storefront','active',$3),($1,'Admin','admin','','disabled',$4),
		        ($2,'Checkout '||$5::text,'checkout','','active',$3)`,
		firstOrganizationID, secondOrganizationID, base, base.Add(time.Minute), marker)

	repository := NewInstanceDirectoryRepository(database)
	userPage, err := repository.ListUsers(ctx, DirectoryQuery{Search: marker})
	if err != nil {
		t.Fatal(err)
	}
	if userPage.Total != 3 || len(userPage.Items) != 3 || userPage.Items[0].ID != memberID || userPage.Items[2].ID != ownerID {
		t.Fatalf("users page=%+v", userPage)
	}
	owner := userPage.Items[2]
	if owner.InstanceRole != InstanceRoleOwner || owner.OrganizationCount != 2 || owner.AccessStatus != "approved" ||
		userPage.Items[0].InstanceRole != "" || userPage.Items[1].InstanceRole != InstanceRoleAdmin {
		t.Fatalf("user details=%+v", userPage.Items)
	}

	paged, err := repository.ListUsers(ctx, DirectoryQuery{Search: marker, Limit: 1, Offset: 1})
	if err != nil || paged.Total != 3 || len(paged.Items) != 1 || paged.Items[0].ID != adminID {
		t.Fatalf("paged users=%+v err=%v", paged, err)
	}
	escaped, err := repository.ListUsers(ctx, DirectoryQuery{Search: "nt_100%"})
	if err != nil || escaped.Total != 1 || escaped.Items[0].ID != memberID {
		t.Fatalf("escaped search=%+v err=%v", escaped, err)
	}
	wildcard, err := repository.ListUsers(ctx, DirectoryQuery{Search: marker + "%owner"})
	if err != nil || wildcard.Total != 0 {
		t.Fatalf("wildcard was not escaped: %+v err=%v", wildcard, err)
	}

	organizations, err := repository.ListOrganizations(ctx, DirectoryQuery{Search: marker})
	if err != nil {
		t.Fatal(err)
	}
	if organizations.Total != 2 || len(organizations.Items) != 2 {
		t.Fatalf("organizations=%+v", organizations)
	}
	first, second := organizations.Items[0], organizations.Items[1]
	if first.ID != firstOrganizationID || first.MemberCount != 2 || first.ProjectCount != 2 || first.IsDefault ||
		len(first.Projects) != 2 || first.Projects[0].Slug != "web" || first.Projects[0].Description != "Storefront" ||
		first.Projects[1].Status != ProjectStatus("disabled") {
		t.Fatalf("first organization=%+v", first)
	}
	if second.ID != secondOrganizationID || second.MemberCount != 1 || len(second.Projects) != 1 {
		t.Fatalf("second organization=%+v", second)
	}

	byProject, err := repository.ListOrganizations(ctx, DirectoryQuery{Search: "checkout " + marker})
	if err != nil || byProject.Total != 1 || byProject.Items[0].ID != secondOrganizationID || len(byProject.Items[0].Projects) != 1 {
		t.Fatalf("organization by project=%+v err=%v", byProject, err)
	}
	pagedOrganizations, err := repository.ListOrganizations(ctx, DirectoryQuery{Search: marker, Limit: 1, Offset: 1})
	if err != nil || pagedOrganizations.Total != 2 || len(pagedOrganizations.Items) != 1 ||
		pagedOrganizations.Items[0].ID != secondOrganizationID {
		t.Fatalf("paged organizations=%+v err=%v", pagedOrganizations, err)
	}
}
