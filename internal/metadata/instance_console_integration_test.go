//go:build integration

package metadata

import (
	"errors"
	"slices"
	"testing"

	"github.com/google/uuid"
	"golang.org/x/sync/errgroup"

	"openrum/internal/migrate"
	"openrum/migrations"
)

func TestEnsureConsoleProjectWithoutBootstrapAudit(t *testing.T) {
	ctx := t.Context()
	database := openIntegrationDatabase(t)
	if err := migrate.PostgresUp(ctx, database, migrations.Files); err != nil {
		t.Fatal(err)
	}
	if _, err := database.ExecContext(ctx, settingsTruncate); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := database.Exec(settingsTruncate); err != nil {
			t.Error(err)
		}
	})

	console := NewInstanceConsoleRepository(database)
	organizations := NewOrganizationRepository(database)
	projects := NewProjectRepository(database)
	const origin = "https://openrum.example"
	businessOwnerID, instanceOwnerID, disabledID, pendingID := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	if err := console.EnsureProject(ctx, origin); err != nil {
		t.Fatal(err)
	}
	if _, err := console.ForUser(ctx, instanceOwnerID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("empty database Console = %v", err)
	}

	_, err := database.ExecContext(ctx, `INSERT INTO users (id,email,display_name,password_hash,status,access_status) VALUES
		($1,'business@example.com','Business owner','hash','active','approved'),
		($2,'instance@example.com','Instance owner','hash','active','approved'),
		($3,'disabled@example.com','Disabled Instance owner','hash','disabled','approved'),
		($4,'pending@example.com','Pending Instance owner','hash','active','pending')`,
		businessOwnerID, instanceOwnerID, disabledID, pendingID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := database.ExecContext(ctx, `INSERT INTO instance_members (user_id,role) VALUES
		($1,'instance_admin'), ($2,'instance_owner'), ($3,'instance_owner')`, instanceOwnerID, disabledID, pendingID); err != nil {
		t.Fatal(err)
	}
	business, err := organizations.Create(ctx, businessOwnerID, "OpenRUM", "openrum")
	if err != nil {
		t.Fatal(err)
	}
	// A business Project can already have the built-in Project's name and slug.
	legacy, err := projects.Create(ctx, businessOwnerID, CreateProjectInput{
		OrganizationID: business.Organization.ID, Name: "OpenRUM Console", Slug: "openrum-console",
		Environment: "production", RetentionDays: 14,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := console.EnsureProject(ctx, origin); err != nil {
		t.Fatal(err)
	}
	if _, err := console.ForUser(ctx, businessOwnerID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("database with no active, approved Instance Owner Console = %v", err)
	}
	if _, err := database.ExecContext(ctx, "UPDATE instance_members SET role='instance_owner' WHERE user_id=$1", instanceOwnerID); err != nil {
		t.Fatal(err)
	}

	var startups errgroup.Group
	for range 8 {
		startups.Go(func() error { return console.EnsureProject(ctx, origin) })
	}
	if err := startups.Wait(); err != nil {
		t.Fatal(err)
	}
	provisioned, err := console.ForUser(ctx, instanceOwnerID)
	if err != nil || !provisioned.CanView || provisioned.PublicKey == "" ||
		provisioned.OrganizationID == business.Organization.ID || provisioned.ProjectID == legacy.ID {
		t.Fatalf("Console provisioning = %+v, %v", provisioned, err)
	}
	if err := console.EnsureProject(ctx, origin); err != nil {
		t.Fatal(err)
	}
	if result, err := console.ForUser(ctx, instanceOwnerID); err != nil || result != provisioned {
		t.Fatalf("repeated upgrade changed the Console = %+v, %v", result, err)
	}

	var organizationsCount, projectsCount int
	err = database.QueryRowContext(ctx, "SELECT (SELECT count(*) FROM organizations), (SELECT count(*) FROM projects)").Scan(&organizationsCount, &projectsCount)
	if err != nil || organizationsCount != 2 || projectsCount != 2 {
		t.Fatalf("after concurrent upgrade, Organizations=%d Projects=%d: %v", organizationsCount, projectsCount, err)
	}
	for userID, role := range map[uuid.UUID]OrganizationRole{instanceOwnerID: RoleOwner, businessOwnerID: RoleViewer} {
		access, err := projects.GetForUser(ctx, userID, provisioned.ProjectID)
		if err != nil || access.Role != role || !access.Project.System || access.Project.APISampleRate != 1 {
			t.Fatalf("Console Project access for %s = %+v, %v", userID, access, err)
		}
	}
	for _, userID := range []uuid.UUID{disabledID, pendingID} {
		if _, err := projects.GetForUser(ctx, userID, provisioned.ProjectID); !errors.Is(err, ErrNotFound) {
			t.Fatalf("inactive or unapproved user %s received Console Project access: %v", userID, err)
		}
	}
	if access, err := projects.GetForUser(ctx, businessOwnerID, legacy.ID); err != nil || access.Role != RoleOwner ||
		access.Project.OrganizationID != business.Organization.ID || access.Project.System {
		t.Fatalf("legacy Project access = %+v, %v", access, err)
	}
	if _, err := projects.GetForUser(ctx, instanceOwnerID, legacy.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Instance Owner received access to the legacy business Project: %v", err)
	}
	if _, err := NewInstanceMemberRepository(database).RoleForUser(ctx, businessOwnerID); !errors.Is(err, ErrForbidden) {
		t.Fatalf("business Owner received an Instance role: %v", err)
	}

	// A stored zero (including pre-upgrade defaults) must survive provisioning.
	zero := 0.0
	if _, err := projects.Update(ctx, instanceOwnerID, provisioned.ProjectID, UpdateProjectInput{APISampleRate: &zero}); err != nil {
		t.Fatal(err)
	}
	if err := console.EnsureProject(ctx, origin); err != nil {
		t.Fatal(err)
	}
	if access, err := projects.GetForUser(ctx, instanceOwnerID, provisioned.ProjectID); err != nil || access.Project.APISampleRate != 0 {
		t.Fatalf("existing Console API sampling rate = %v, %v", access.Project.APISampleRate, err)
	}

	const manual = "https://internal.example"
	const moved = "https://console.example:8443"
	checkOrigins := func(want ...string) {
		t.Helper()
		access, err := projects.GetForUser(ctx, instanceOwnerID, provisioned.ProjectID)
		if err != nil || !slices.Equal(access.Project.AllowedOrigins, want) {
			t.Fatalf("Console origins = %v, want %v: %v", access.Project.AllowedOrigins, want, err)
		}
	}
	checkOrigins(origin)
	if _, err := database.ExecContext(ctx, "UPDATE projects SET allowed_origins=array_append(allowed_origins,$1) WHERE id=$2", manual, provisioned.ProjectID); err != nil {
		t.Fatal(err)
	}
	var moves errgroup.Group
	for range 8 {
		moves.Go(func() error { return console.EnsureProject(ctx, moved) })
	}
	if err := moves.Wait(); err != nil {
		t.Fatal(err)
	}
	checkOrigins(manual, moved)
	// An operator's alias stays in the allowlist after being used for deployment.
	for _, deployment := range []string{"https://INTERNAL.example:443", origin, "", origin} {
		if err := console.EnsureProject(ctx, deployment); err != nil {
			t.Fatal(err)
		}
	}
	checkOrigins(manual, origin)
	if err := console.EnsureProject(ctx, "https://*.example"); err == nil {
		t.Fatal("accepted wildcard")
	}
	checkOrigins(manual, origin)
	// A pre-upgrade row has no record of which entries were added by the operator.
	if _, err := database.ExecContext(ctx, "UPDATE instance_console SET managed_origin=NULL"); err != nil {
		t.Fatal(err)
	}
	if err := console.EnsureProject(ctx, moved); err != nil {
		t.Fatal(err)
	}
	checkOrigins(manual, origin, moved)
	if _, err := database.ExecContext(ctx, "UPDATE projects SET allowed_origins=array_remove(allowed_origins,$1) WHERE id=$2", moved, provisioned.ProjectID); err != nil {
		t.Fatal(err)
	}
	if err := console.EnsureProject(ctx, moved); err != nil {
		t.Fatal(err)
	}
	checkOrigins(manual, origin, moved)
	if access, err := projects.GetForUser(ctx, businessOwnerID, legacy.ID); err != nil || len(access.Project.AllowedOrigins) != 0 {
		t.Fatalf("ordinary project origins changed: %v %v", access.Project.AllowedOrigins, err)
	}
}
