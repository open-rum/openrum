package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
)

type fakeInstanceDirectory struct {
	users         metadata.DirectoryUserPage
	organizations metadata.DirectoryOrganizationPage
	queries       []metadata.DirectoryQuery
}

func (fake *fakeInstanceDirectory) ListUsers(_ context.Context, query metadata.DirectoryQuery) (metadata.DirectoryUserPage, error) {
	fake.queries = append(fake.queries, query)
	return fake.users, nil
}

func (fake *fakeInstanceDirectory) ListOrganizations(_ context.Context, query metadata.DirectoryQuery) (metadata.DirectoryOrganizationPage, error) {
	fake.queries = append(fake.queries, query)
	return fake.organizations, nil
}

func newDirectoryTestRouter(directory *fakeInstanceDirectory, ownerID, adminID, memberID uuid.UUID) http.Handler {
	members := &fakeInstanceMembers{roles: map[uuid.UUID]metadata.InstanceRole{
		ownerID: metadata.InstanceRoleOwner, adminID: metadata.InstanceRoleAdmin,
	}}
	handler := NewAdminDirectoryHandler(members, directory, zerolog.Nop())
	requireSession := httpx.RequireSession(adminAuthenticator{principals: map[string]auth.Principal{
		"owner": {UserID: ownerID}, "admin": {UserID: adminID}, "member": {UserID: memberID},
	}})
	router := httpx.NewRouter(zerolog.Nop())
	router.Handle("GET /api/v1/admin/users", requireSession(http.HandlerFunc(handler.ListUsers)))
	router.Handle("GET /api/v1/admin/organizations", requireSession(http.HandlerFunc(handler.ListOrganizations)))
	return router
}

func TestAdminDirectoryRequiresInstanceRole(t *testing.T) {
	ownerID, adminID, memberID := uuid.New(), uuid.New(), uuid.New()
	directory := &fakeInstanceDirectory{}
	router := newDirectoryTestRouter(directory, ownerID, adminID, memberID)
	for _, path := range []string{"/api/v1/admin/users", "/api/v1/admin/organizations"} {
		for token, status := range map[string]int{
			"owner": http.StatusOK, "admin": http.StatusOK, "member": http.StatusForbidden, "": http.StatusUnauthorized,
		} {
			response := performAdminRequest(router, token, http.MethodGet, path, "", false)
			if response.Code != status {
				t.Fatalf("%s as %q status=%d body=%s", path, token, response.Code, response.Body.String())
			}
		}
	}
	if len(directory.queries) != 4 {
		t.Fatalf("directory was queried %d times, want only for the 4 authorized requests", len(directory.queries))
	}
}

func TestAdminDirectoryPassesSearchAndPaging(t *testing.T) {
	ownerID := uuid.New()
	directory := &fakeInstanceDirectory{}
	router := newDirectoryTestRouter(directory, ownerID, uuid.New(), uuid.New())
	for path, want := range map[string]metadata.DirectoryQuery{
		"/api/v1/admin/users":                                  {Limit: 50},
		"/api/v1/admin/users?q=ada&limit=20&offset=40":         {Search: "ada", Limit: 20, Offset: 40},
		"/api/v1/admin/organizations?q=web&limit=500&offset=0": {Search: "web", Limit: 100},
	} {
		directory.queries = nil
		response := performAdminRequest(router, "owner", http.MethodGet, path, "", false)
		if response.Code != http.StatusOK || len(directory.queries) != 1 || directory.queries[0] != want {
			t.Fatalf("%s status=%d queries=%+v want %+v", path, response.Code, directory.queries, want)
		}
	}
	for _, path := range []string{
		"/api/v1/admin/users?limit=abc", "/api/v1/admin/users?limit=0", "/api/v1/admin/organizations?offset=-1",
	} {
		if response := performAdminRequest(router, "owner", http.MethodGet, path, "", false); response.Code != http.StatusBadRequest {
			t.Fatalf("%s status=%d", path, response.Code)
		}
	}
}

func TestAdminDirectoryUsersDoNotExposeCredentials(t *testing.T) {
	ownerID, userID := uuid.New(), uuid.New()
	createdAt := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	directory := &fakeInstanceDirectory{users: metadata.DirectoryUserPage{Total: 7, Items: []metadata.DirectoryUser{{
		ID: userID, Email: "ada@example.com", DisplayName: "Ada", Status: "active", AccessStatus: "pending",
		InstanceRole: metadata.InstanceRoleAdmin, OrganizationCount: 2, CreatedAt: createdAt,
	}}}}
	router := newDirectoryTestRouter(directory, ownerID, uuid.New(), uuid.New())
	response := performAdminRequest(router, "owner", http.MethodGet, "/api/v1/admin/users", "", false)
	if response.Code != http.StatusOK {
		t.Fatalf("status=%d", response.Code)
	}
	var body struct {
		Total int              `json:"total"`
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Total != 7 || len(body.Items) != 1 {
		t.Fatalf("body=%s", response.Body.String())
	}
	item := body.Items[0]
	want := map[string]any{
		"id": userID.String(), "email": "ada@example.com", "name": "Ada", "status": "active",
		"accessStatus": "pending", "instanceRole": "instance_admin", "organizationCount": float64(2),
		"createdAt": createdAt.Format(timeFormat),
	}
	if len(item) != len(want) {
		t.Fatalf("user fields=%v", item)
	}
	for key, value := range want {
		if item[key] != value {
			t.Fatalf("%s=%v want %v", key, item[key], value)
		}
	}
	lowered := strings.ToLower(response.Body.String())
	for _, secret := range []string{"password", "hash", "oidc", "subject", "token"} {
		if strings.Contains(lowered, secret) {
			t.Fatalf("response exposes %q: %s", secret, response.Body.String())
		}
	}
}

func TestAdminDirectoryOrganizationsIncludeProjects(t *testing.T) {
	ownerID, organizationID, projectID := uuid.New(), uuid.New(), uuid.New()
	createdAt := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	directory := &fakeInstanceDirectory{organizations: metadata.DirectoryOrganizationPage{Total: 1,
		Items: []metadata.DirectoryOrganization{{
			ID: organizationID, Name: "Acme", Slug: "acme", IsDefault: true, MemberCount: 3, ProjectCount: 1,
			CreatedAt: createdAt, Projects: []metadata.DirectoryProject{{
				ID: projectID, Name: "Web", Slug: "web", Status: "active", Description: "Storefront", CreatedAt: createdAt,
			}},
		}, {ID: uuid.New(), Name: "Empty", Slug: "empty", CreatedAt: createdAt}}}}
	router := newDirectoryTestRouter(directory, ownerID, uuid.New(), uuid.New())
	response := performAdminRequest(router, "owner", http.MethodGet, "/api/v1/admin/organizations", "", false)
	var body struct {
		Total int `json:"total"`
		Items []struct {
			ID           string `json:"id"`
			IsDefault    bool   `json:"isDefault"`
			MemberCount  int    `json:"memberCount"`
			ProjectCount int    `json:"projectCount"`
			Projects     []struct {
				ID          string `json:"id"`
				Slug        string `json:"slug"`
				Status      string `json:"status"`
				Description string `json:"description"`
			} `json:"projects"`
		} `json:"items"`
	}
	if response.Code != http.StatusOK {
		t.Fatalf("status=%d", response.Code)
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	first := body.Items[0]
	if body.Total != 1 || len(body.Items) != 2 || first.ID != organizationID.String() || !first.IsDefault ||
		first.MemberCount != 3 || first.ProjectCount != 1 || len(first.Projects) != 1 ||
		first.Projects[0].ID != projectID.String() || first.Projects[0].Description != "Storefront" {
		t.Fatalf("body=%s", response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"projects":[]`) {
		t.Fatalf("an organization without projects must list an empty array: %s", response.Body.String())
	}
}
