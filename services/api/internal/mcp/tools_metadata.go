package mcp

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"openrum/internal/auth"
	"openrum/internal/metadata"
)

type projectSummary struct {
	ID                 string   `json:"id"`
	Name               string   `json:"name"`
	Slug               string   `json:"slug"`
	Platform           string   `json:"platform"`
	DefaultEnvironment string   `json:"defaultEnvironment"`
	Environments       []string `json:"environments"`
	Status             string   `json:"status"`
	RetentionDays      int16    `json:"retentionDays"`
}

type listProjectsInput struct{}

type projectInput struct {
	ProjectID string `json:"project_id" jsonschema:"Project ID from list_projects"`
}

type listReleasesInput struct {
	ProjectID string `json:"project_id" jsonschema:"Project ID from list_projects"`
	Query     string `json:"query,omitempty" jsonschema:"case-insensitive part of the release version"`
	Limit     int    `json:"limit,omitempty" jsonschema:"releases per page, default 20, at most 100"`
	Cursor    string `json:"cursor,omitempty" jsonschema:"nextCursor from the previous page"`
}

func (service *service) registerMetadataTools(server *mcp.Server) {
	addTool(server, &mcp.Tool{
		Name:        "list_projects",
		Description: "List the Projects this access token can read, with their IDs, platform and configured environments. Call this first to get a project_id for the other tools.",
		Annotations: readOnly("List projects"),
	}, service.listProjects)
	addTool(server, &mcp.Tool{
		Name:        "list_environments",
		Description: "List a Project's configured environments and, for each environment that has reported data, when it last reported.",
		Annotations: readOnly("List environments"),
	}, service.listEnvironments)
	addTool(server, &mcp.Tool{
		Name:        "list_releases",
		Description: "List a Project's releases, newest first, with deploy time, commit and how many Source Map artifacts are ready. Use a release version as the release filter of other tools.",
		Annotations: readOnly("List releases"),
	}, service.listReleases)
}

func (service *service) listProjects(ctx context.Context, _ *mcp.CallToolRequest, _ listProjectsInput) (*mcp.CallToolResult, any, error) {
	token, err := service.authorizeOrganization(ctx, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	projects, err := service.Projects.ListForOrganization(ctx, token.UserID, token.OrganizationID)
	if err != nil {
		return nil, nil, service.unavailable(ctx, "the project list", err)
	}
	result := make([]projectSummary, 0, len(projects))
	for _, project := range projects {
		if !token.AllowsProject(project.ID) {
			continue
		}
		result = append(result, projectSummary{
			ID: project.ID.String(), Name: project.Name, Slug: project.Slug, Platform: string(project.SDKPlatform),
			DefaultEnvironment: project.Environment, Environments: project.Environments, Status: string(project.Status),
			RetentionDays: project.RetentionDays,
		})
	}
	return nil, map[string]any{"projects": result}, nil
}

type environmentSummary struct {
	Name       string     `json:"name"`
	Default    bool       `json:"default"`
	LastSeenAt *time.Time `json:"lastSeenAt"`
}

func (service *service) listEnvironments(ctx context.Context, _ *mcp.CallToolRequest, input projectInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	queryCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	reported, err := service.Environments.Reported(queryCtx, access.Project.ID)
	if err != nil {
		return nil, nil, service.unavailable(queryCtx, "the environment list", err)
	}
	result := make([]environmentSummary, 0, len(access.Project.Environments))
	seen := map[string]bool{}
	for _, name := range access.Project.Environments {
		seen[name] = true
		result = append(result, environmentSummary{Name: name, Default: name == access.Project.Environment})
	}
	for _, environment := range reported {
		lastSeen := environment.LastSeenAt
		if !seen[environment.Name] {
			if !metadata.IsFixedEnvironment(environment.Name) {
				continue
			}
			result = append(result, environmentSummary{Name: environment.Name})
		}
		for index := range result {
			if result[index].Name == environment.Name {
				result[index].LastSeenAt = &lastSeen
			}
		}
	}
	return nil, map[string]any{"environments": result}, nil
}

func (service *service) listReleases(ctx context.Context, _ *mcp.CallToolRequest, input listReleasesInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	options := metadata.ReleaseListOptions{Limit: pageSize(input.Limit, 20), Cursor: input.Cursor, Query: strings.TrimSpace(input.Query)}
	if len(options.Query) > 128 || len(options.Cursor) > 256 {
		return nil, nil, errors.New("query must be at most 128 characters")
	}
	page, err := service.Releases.ListReleases(ctx, access.Project.ID, options)
	if errors.Is(err, metadata.ErrInvalidReleaseCursor) {
		return nil, nil, errors.New("cursor is invalid; omit it to start from the newest release")
	}
	if err != nil {
		return nil, nil, service.unavailable(ctx, "the release list", err)
	}
	return nil, page, nil
}
