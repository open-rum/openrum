//go:build integration

package metadata

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestAccessTokensFollowMembershipExpiryAndRevocation(t *testing.T) {
	database := integrationDatabase(t)
	ctx := context.Background()
	ownerID, projectID := seedIssueProject(t, database)
	var organizationID uuid.UUID
	if err := database.QueryRowContext(ctx, "SELECT organization_id FROM projects WHERE id=$1", projectID).Scan(&organizationID); err != nil {
		t.Fatal(err)
	}
	repository := NewAccessTokenRepository(database)

	credential, err := repository.Create(ctx, ownerID, CreateAccessTokenInput{
		OrganizationID: organizationID, Name: "Cursor", Scopes: []AccessTokenScope{ScopeRead}, ProjectIDs: []uuid.UUID{projectID},
	})
	if err != nil || len(credential.Secret) != len(AccessTokenPrefix)+43 || credential.Token.TokenPrefix != credential.Secret[:14] ||
		credential.Token.OrganizationName != "Issue Org" || len(credential.Token.ProjectIDs) != 1 {
		t.Fatalf("credential=%+v err=%v", credential, err)
	}
	principal, err := repository.Authenticate(ctx, credential.Secret)
	if err != nil || principal.UserID != ownerID || principal.Role != RoleOwner || !principal.HasScope(ScopeRead) ||
		!principal.AllowsProject(projectID) || principal.AllowsProject(uuid.New()) {
		t.Fatalf("principal=%+v err=%v", principal, err)
	}

	// A Project outside the Organization cannot be named.
	if _, err := repository.Create(ctx, ownerID, CreateAccessTokenInput{
		OrganizationID: organizationID, Name: "Other", Scopes: []AccessTokenScope{ScopeRead}, ProjectIDs: []uuid.UUID{uuid.New()},
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign project err=%v", err)
	}
	// Someone outside the Organization cannot create a token for it.
	strangerID := uuid.New()
	if _, err := database.ExecContext(ctx, `INSERT INTO users (id,email,display_name,password_hash) VALUES ($1,$2,'Stranger','hash')`, strangerID, strangerID.String()+"@example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = database.ExecContext(ctx, "DELETE FROM users WHERE id=$1", strangerID) })
	if _, err := repository.Create(ctx, strangerID, CreateAccessTokenInput{
		OrganizationID: organizationID, Name: "Stranger", Scopes: []AccessTokenScope{ScopeRead},
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("stranger err=%v", err)
	}
	if err := repository.Revoke(ctx, strangerID, credential.Token.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("stranger revoke err=%v", err)
	}

	// Expired tokens stop working.
	expiry := time.Now().Add(time.Hour)
	expiring, err := repository.Create(ctx, ownerID, CreateAccessTokenInput{
		OrganizationID: organizationID, Name: "Short", Scopes: []AccessTokenScope{ScopeRead}, ExpiresAt: &expiry,
	})
	if err != nil || expiring.Token.ProjectIDs != nil {
		t.Fatalf("expiring=%+v err=%v", expiring, err)
	}
	repository.now = func() time.Time { return expiry.Add(time.Second) }
	if _, err := repository.Authenticate(ctx, expiring.Secret); !errors.Is(err, ErrInvalidAccessToken) {
		t.Fatalf("expired err=%v", err)
	}
	repository.now = time.Now

	// A demotion narrows the token at once; leaving the Organization disables it.
	memberID := uuid.New()
	if _, err := database.ExecContext(ctx, `INSERT INTO users (id,email,display_name,password_hash) VALUES ($1,$2,'Member','hash')`, memberID, memberID.String()+"@example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = database.ExecContext(ctx, "DELETE FROM users WHERE id=$1", memberID) })
	if _, err := database.ExecContext(ctx, `INSERT INTO organization_members (organization_id,user_id,role) VALUES ($1,$2,'member')`, organizationID, memberID); err != nil {
		t.Fatal(err)
	}
	memberToken, err := repository.Create(ctx, memberID, CreateAccessTokenInput{
		OrganizationID: organizationID, Name: "Member", Scopes: []AccessTokenScope{ScopeRead, ScopeIssuesWrite},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := database.ExecContext(ctx, `UPDATE organization_members SET role='viewer' WHERE organization_id=$1 AND user_id=$2`, organizationID, memberID); err != nil {
		t.Fatal(err)
	}
	if principal, err := repository.Authenticate(ctx, memberToken.Secret); err != nil || principal.Role != RoleViewer {
		t.Fatalf("demoted principal=%+v err=%v", principal, err)
	}
	if _, err := database.ExecContext(ctx, `DELETE FROM organization_members WHERE organization_id=$1 AND user_id=$2`, organizationID, memberID); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.Authenticate(ctx, memberToken.Secret); !errors.Is(err, ErrInvalidAccessToken) {
		t.Fatalf("removed member err=%v", err)
	}

	// Revocation is idempotent and audited once.
	if err := repository.Revoke(ctx, ownerID, credential.Token.ID); err != nil {
		t.Fatal(err)
	}
	if err := repository.Revoke(ctx, ownerID, credential.Token.ID); err != nil {
		t.Fatalf("second revoke err=%v", err)
	}
	if _, err := repository.Authenticate(ctx, credential.Secret); !errors.Is(err, ErrInvalidAccessToken) {
		t.Fatalf("revoked err=%v", err)
	}
	if _, err := repository.Authenticate(ctx, "orpat_unknown"); !errors.Is(err, ErrInvalidAccessToken) {
		t.Fatalf("unknown err=%v", err)
	}
	listed, err := repository.List(ctx, ownerID)
	if err != nil || len(listed) != 2 || listed[len(listed)-1].RevokedAt == nil || listed[0].LastUsedAt != nil {
		t.Fatalf("listed=%+v err=%v", listed, err)
	}
	var audits int
	if err := database.QueryRowContext(ctx, "SELECT count(*) FROM audit_logs WHERE resource_id=$1 AND action IN ('access_token.created','access_token.revoked')", credential.Token.ID).Scan(&audits); err != nil || audits != 2 {
		t.Fatalf("audits=%d err=%v", audits, err)
	}
}
