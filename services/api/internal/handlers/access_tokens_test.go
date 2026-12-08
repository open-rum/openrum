package handlers

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/metadata"
)

func TestAccessTokenRequestValidation(t *testing.T) {
	now := time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC)
	organizationID := uuid.New()
	projectID := uuid.New()
	days := func(value int) *int { return &value }
	valid := accessTokenRequest{Name: "  Cursor  ", OrganizationID: organizationID, Scopes: []metadata.AccessTokenScope{"read", "read"}}
	input, message := valid.input(now)
	if message != "" || input.Name != "Cursor" || len(input.Scopes) != 1 || input.ProjectIDs != nil || input.ExpiresAt != nil {
		t.Fatalf("input=%+v message=%q", input, message)
	}
	limited := valid
	limited.ProjectIDs = []uuid.UUID{projectID, projectID}
	limited.ExpiresInDays = days(90)
	input, message = limited.input(now)
	if message != "" || len(input.ProjectIDs) != 1 || input.ExpiresAt == nil || !input.ExpiresAt.Equal(now.AddDate(0, 0, 90)) {
		t.Fatalf("input=%+v message=%q", input, message)
	}
	invalid := []accessTokenRequest{
		{Name: "", OrganizationID: organizationID, Scopes: []metadata.AccessTokenScope{"read"}},
		{Name: "a\nb", OrganizationID: organizationID, Scopes: []metadata.AccessTokenScope{"read"}},
		{Name: "x", Scopes: []metadata.AccessTokenScope{"read"}},
		{Name: "x", OrganizationID: organizationID},
		{Name: "x", OrganizationID: organizationID, Scopes: []metadata.AccessTokenScope{"admin"}},
		{Name: "x", OrganizationID: organizationID, Scopes: []metadata.AccessTokenScope{"read"}, ProjectIDs: []uuid.UUID{}},
		{Name: "x", OrganizationID: organizationID, Scopes: []metadata.AccessTokenScope{"read"}, ExpiresInDays: days(0)},
		{Name: "x", OrganizationID: organizationID, Scopes: []metadata.AccessTokenScope{"read"}, ExpiresInDays: days(400)},
	}
	for index, request := range invalid {
		if _, message := request.input(now); message == "" {
			t.Errorf("case %d accepted: %+v", index, request)
		}
	}
}
