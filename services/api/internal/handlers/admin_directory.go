package handlers

import (
	"context"
	"net/http"
	"strconv"

	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
)

type instanceDirectoryStore interface {
	ListUsers(context.Context, metadata.DirectoryQuery) (metadata.DirectoryUserPage, error)
	ListOrganizations(context.Context, metadata.DirectoryQuery) (metadata.DirectoryOrganizationPage, error)
}

// AdminDirectoryHandler lists every user, Organization and Project of the Instance, read-only,
// for Instance Owners and Instance Admins.
type AdminDirectoryHandler struct {
	members   instanceSettingRoles
	directory instanceDirectoryStore
	logger    zerolog.Logger
}

func NewAdminDirectoryHandler(members instanceSettingRoles, directory instanceDirectoryStore, logger zerolog.Logger) *AdminDirectoryHandler {
	return &AdminDirectoryHandler{members: members, directory: directory, logger: logger}
}

type directoryUserDTO struct {
	ID                string `json:"id"`
	Email             string `json:"email"`
	Name              string `json:"name"`
	Status            string `json:"status"`
	AccessStatus      string `json:"accessStatus"`
	InstanceRole      string `json:"instanceRole"`
	OrganizationCount int    `json:"organizationCount"`
	CreatedAt         string `json:"createdAt"`
}

type directoryProjectDTO struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Slug        string `json:"slug"`
	Status      string `json:"status"`
	Description string `json:"description"`
	CreatedAt   string `json:"createdAt"`
}

type directoryOrganizationDTO struct {
	ID           string                `json:"id"`
	Name         string                `json:"name"`
	Slug         string                `json:"slug"`
	IsDefault    bool                  `json:"isDefault"`
	MemberCount  int                   `json:"memberCount"`
	ProjectCount int                   `json:"projectCount"`
	CreatedAt    string                `json:"createdAt"`
	Projects     []directoryProjectDTO `json:"projects"`
}

func (handler *AdminDirectoryHandler) ListUsers(writer http.ResponseWriter, request *http.Request) {
	query, ok := handler.authorize(writer, request)
	if !ok {
		return
	}
	page, err := handler.directory.ListUsers(request.Context(), query)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	items := make([]directoryUserDTO, 0, len(page.Items))
	for _, user := range page.Items {
		items = append(items, directoryUserDTO{
			ID: user.ID.String(), Email: user.Email, Name: user.DisplayName, Status: string(user.Status),
			AccessStatus: user.AccessStatus, InstanceRole: string(user.InstanceRole),
			OrganizationCount: user.OrganizationCount, CreatedAt: user.CreatedAt.UTC().Format(timeFormat),
		})
	}
	writeJSON(writer, http.StatusOK, map[string]any{"total": page.Total, "items": items})
}

func (handler *AdminDirectoryHandler) ListOrganizations(writer http.ResponseWriter, request *http.Request) {
	query, ok := handler.authorize(writer, request)
	if !ok {
		return
	}
	page, err := handler.directory.ListOrganizations(request.Context(), query)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	items := make([]directoryOrganizationDTO, 0, len(page.Items))
	for _, organization := range page.Items {
		projects := make([]directoryProjectDTO, 0, len(organization.Projects))
		for _, project := range organization.Projects {
			projects = append(projects, directoryProjectDTO{
				ID: project.ID.String(), Name: project.Name, Slug: project.Slug, Status: string(project.Status),
				Description: project.Description, CreatedAt: project.CreatedAt.UTC().Format(timeFormat),
			})
		}
		items = append(items, directoryOrganizationDTO{
			ID: organization.ID.String(), Name: organization.Name, Slug: organization.Slug,
			IsDefault: organization.IsDefault, MemberCount: organization.MemberCount,
			ProjectCount: organization.ProjectCount, CreatedAt: organization.CreatedAt.UTC().Format(timeFormat),
			Projects: projects,
		})
	}
	writeJSON(writer, http.StatusOK, map[string]any{"total": page.Total, "items": items})
}

func (handler *AdminDirectoryHandler) authorize(writer http.ResponseWriter, request *http.Request) (metadata.DirectoryQuery, bool) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return metadata.DirectoryQuery{}, false
	}
	role, err := handler.members.RoleForUser(request.Context(), principal.UserID)
	if err != nil || auth.AuthorizeInstance(role, auth.InstanceActionRead) != nil {
		writeControlPlaneError(writer, request, handler.logger, metadata.ErrForbidden)
		return metadata.DirectoryQuery{}, false
	}
	values := request.URL.Query()
	limit, limitOK := directoryInteger(values.Get("limit"), metadata.DirectoryDefaultLimit)
	offset, offsetOK := directoryInteger(values.Get("offset"), 0)
	if !limitOK || !offsetOK || limit < 1 || offset < 0 {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "limit and offset must be non-negative integers.")
		return metadata.DirectoryQuery{}, false
	}
	return metadata.DirectoryQuery{Search: values.Get("q"), Limit: min(limit, metadata.DirectoryMaxLimit), Offset: offset}, true
}

func directoryInteger(raw string, fallback int) (int, bool) {
	if raw == "" {
		return fallback, true
	}
	value, err := strconv.Atoi(raw)
	return value, err == nil
}
