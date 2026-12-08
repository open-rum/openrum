package auth

import (
	"testing"

	"openrum/internal/metadata"
)

func TestRoleMatrix(t *testing.T) {
	tests := []struct {
		action  Action
		allowed map[metadata.OrganizationRole]bool
	}{
		{ActionReadProject, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true, metadata.RoleAdmin: true, metadata.RoleMember: true, metadata.RoleViewer: true}},
		{ActionSendTestEvent, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true, metadata.RoleAdmin: true, metadata.RoleMember: true}},
		{ActionResolveIssue, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true, metadata.RoleAdmin: true, metadata.RoleMember: true}},
		{ActionManageReleases, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true, metadata.RoleAdmin: true, metadata.RoleMember: true}},
		{ActionManageKeys, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true, metadata.RoleAdmin: true}},
		{ActionManageChannels, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true, metadata.RoleAdmin: true}},
		{ActionManageAlerts, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true, metadata.RoleAdmin: true, metadata.RoleMember: true}},
		{ActionManageMembers, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true, metadata.RoleAdmin: true}},
		{ActionConfigureOIDC, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true}},
		{ActionDeleteOrg, map[metadata.OrganizationRole]bool{metadata.RoleOwner: true}},
	}
	roles := []metadata.OrganizationRole{metadata.RoleOwner, metadata.RoleAdmin, metadata.RoleMember, metadata.RoleViewer}
	for _, test := range tests {
		for _, role := range roles {
			if got, want := Can(role, test.action), test.allowed[role]; got != want {
				t.Errorf("Can(%s, %s)=%v want %v", role, test.action, got, want)
			}
		}
	}
	if Can(metadata.RoleOwner, Action("unknown")) {
		t.Fatal("unknown action was allowed")
	}
}

func TestInstanceRoleMatrix(t *testing.T) {
	tests := []struct {
		action  InstanceAction
		allowed map[metadata.InstanceRole]bool
	}{
		{InstanceActionRead, map[metadata.InstanceRole]bool{metadata.InstanceRoleOwner: true, metadata.InstanceRoleAdmin: true}},
		{InstanceActionManageSettings, map[metadata.InstanceRole]bool{metadata.InstanceRoleOwner: true, metadata.InstanceRoleAdmin: true}},
		{InstanceActionManageMembers, map[metadata.InstanceRole]bool{metadata.InstanceRoleOwner: true}},
		{InstanceActionDangerousChanges, map[metadata.InstanceRole]bool{metadata.InstanceRoleOwner: true}},
	}
	roles := []metadata.InstanceRole{metadata.InstanceRoleOwner, metadata.InstanceRoleAdmin, ""}
	for _, test := range tests {
		for _, role := range roles {
			if got, want := CanInstance(role, test.action), test.allowed[role]; got != want {
				t.Errorf("CanInstance(%s, %s)=%v want %v", role, test.action, got, want)
			}
		}
	}
	if CanInstance(metadata.InstanceRoleOwner, InstanceAction("unknown")) {
		t.Fatal("unknown instance action was allowed")
	}
}

func TestAuthorizeTokenIntersectsRoleAndScopes(t *testing.T) {
	read := []metadata.AccessTokenScope{metadata.ScopeRead}
	issues := []metadata.AccessTokenScope{metadata.ScopeRead, metadata.ScopeIssuesWrite}
	everything := metadata.AccessTokenScopes
	tests := []struct {
		name   string
		role   metadata.OrganizationRole
		scopes []metadata.AccessTokenScope
		action Action
		want   bool
	}{
		{"viewer reads", metadata.RoleViewer, read, ActionReadProject, true},
		{"read scope cannot resolve", metadata.RoleOwner, read, ActionResolveIssue, false},
		{"member resolves with issues scope", metadata.RoleMember, issues, ActionResolveIssue, true},
		{"viewer with issues scope still cannot resolve", metadata.RoleViewer, issues, ActionResolveIssue, false},
		{"write-only scope cannot read", metadata.RoleOwner, []metadata.AccessTokenScope{metadata.ScopeIssuesWrite}, ActionReadProject, false},
		{"member cannot manage channels with alerts scope", metadata.RoleMember, everything, ActionManageChannels, false},
		{"admin manages channels with alerts scope", metadata.RoleAdmin, everything, ActionManageChannels, true},
		{"owner never deletes a project by token", metadata.RoleOwner, everything, ActionDeleteProject, false},
		{"owner never manages members by token", metadata.RoleOwner, everything, ActionManageMembers, false},
		{"owner never deletes an organization by token", metadata.RoleOwner, everything, ActionDeleteOrg, false},
		{"owner never sends test events by token", metadata.RoleOwner, everything, ActionSendTestEvent, false},
		{"unknown scope grants nothing", metadata.RoleOwner, []metadata.AccessTokenScope{"admin"}, ActionReadProject, false},
	}
	for _, test := range tests {
		if got := AuthorizeToken(test.role, test.scopes, test.action) == nil; got != test.want {
			t.Errorf("%s: allowed=%v want %v", test.name, got, test.want)
		}
	}
}
