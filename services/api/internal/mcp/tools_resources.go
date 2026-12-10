package mcp

import (
	"context"
	"errors"
	"net/url"
	"strconv"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"openrum/internal/auth"
	"openrum/internal/query"
	"openrum/services/api/internal/handlers"
)

// failedResourcesLimit bounds the failing resources list_failed_resources returns
// without a url.
const failedResourcesLimit = 20

type slowResourcesInput struct {
	ProjectID    string `json:"project_id" jsonschema:"Project ID from list_projects"`
	From         string `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 30 days"`
	To           string `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment  string `json:"environment,omitempty" jsonschema:"environment name"`
	ResourceType string `json:"resource_type,omitempty" jsonschema:"only this type: script, stylesheet, image, font or other"`
	Search       string `json:"search,omitempty" jsonschema:"only resources whose host or normalized URL contains this text"`
	Country      string `json:"country,omitempty" jsonschema:"ISO 3166 alpha-2 country code; narrows the summary, trend and types (ZZ is unknown)"`
	Sort         string `json:"sort,omitempty" jsonschema:"p95Duration (default), p75Duration, loads, failureRate or avgTransferSize"`
	Limit        int    `json:"limit,omitempty" jsonschema:"resources to return, default 20, at most 100"`
}

type failedResourcesInput struct {
	ProjectID    string `json:"project_id" jsonschema:"Project ID from list_projects"`
	From         string `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 7 days"`
	To           string `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment  string `json:"environment,omitempty" jsonschema:"environment name"`
	URL          string `json:"url,omitempty" jsonschema:"normalized URL of one resource, as listed by list_slow_resources or this tool; returns its failed loads"`
	ResourceType string `json:"resource_type,omitempty" jsonschema:"script, stylesheet, image, font or other"`
	Country      string `json:"country,omitempty" jsonschema:"ISO 3166 alpha-2 country code"`
}

func (service *service) registerResourceTools(server *mcp.Server) {
	addTool(server, &mcp.Tool{
		Name: "list_slow_resources",
		Description: "Rank a Project's static resources (scripts, stylesheets, images, fonts; fetch and XHR are API requests) by load time or failures. " +
			"Returns the summary, a breakdown by resource type and by country, the slowest and most failing resources, and a sorted resource list. " +
			"Loads are estimated from sampled successful loads; failures are kept at the error sample rate, so failureRate is an estimate and null while no successful load was sampled.",
		Annotations: readOnly("List slow resources"),
	}, service.listSlowResources)
	addTool(server, &mcp.Tool{
		Name: "list_failed_resources",
		Description: "Find static resources that failed to load. Without url, returns the resources with the most failures and the overall estimated failure rate. " +
			"With url, returns that resource's failed loads, newest first, with HTTP status, page, browser, release, country and session_id for get_session, plus its countries.",
		Annotations: readOnly("List failed resources"),
	}, service.listFailedResources)
}

func (service *service) listSlowResources(ctx context.Context, _ *mcp.CallToolRequest, input slowResourcesInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	from, to, err := service.window(input.From, input.To, defaultTelemetryWindow)
	if err != nil {
		return nil, nil, err
	}
	sort := strings.TrimSpace(input.Sort)
	if sort == "" {
		sort = "p95Duration"
	}
	values := url.Values{"from": {formatTime(from)}, "to": {formatTime(to)}, "sort": {sort}, "limit": {strconv.Itoa(pageSize(input.Limit, 20))}}
	setIfPresent(values, "environment", input.Environment)
	setIfPresent(values, "resourceType", input.ResourceType)
	setIfPresent(values, "search", input.Search)
	setIfPresent(values, "country", input.Country)
	filters, err := handlers.ResourceFiltersFromValues(values, access.Project.ID)
	if err != nil {
		return nil, nil, invalid("invalid resource filters: use a range of at most 30 days, a known resource_type and sort, and a two-letter country", err)
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	overview, err := service.Resources.Overview(queryCtx, filters)
	if err != nil {
		return nil, nil, service.resourceError(queryCtx, err)
	}
	// The ranked list is per url, which the country rollup does not keep.
	listFilters := filters
	listFilters.Country = ""
	list, err := service.Resources.List(queryCtx, listFilters)
	if err != nil {
		return nil, nil, service.resourceError(queryCtx, err)
	}
	return nil, map[string]any{
		"from": overview.From, "to": overview.To, "country": overview.Country, "summary": overview.Summary,
		"types": overview.Types, "countries": overview.Countries, "topSlow": overview.TopSlow, "topFailing": overview.TopFailing,
		"resources": list.Resources, "totalResources": list.Total,
	}, nil
}

func (service *service) listFailedResources(ctx context.Context, _ *mcp.CallToolRequest, input failedResourcesInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	from, to, err := service.rawEventsWindow(input.From, input.To, defaultTelemetryWindow)
	if err != nil {
		return nil, nil, err
	}
	values := url.Values{"from": {formatTime(from)}, "to": {formatTime(to)}}
	setIfPresent(values, "environment", input.Environment)
	setIfPresent(values, "resourceType", input.ResourceType)
	setIfPresent(values, "country", input.Country)
	setIfPresent(values, "url", input.URL)
	single := strings.TrimSpace(input.URL) != ""
	if single {
		values.Set("sample", "failed")
	} else {
		values.Set("sort", "failures")
		values.Set("onlyFailed", "true")
		values.Set("limit", strconv.Itoa(failedResourcesLimit))
	}
	filters, err := handlers.ResourceFiltersFromValues(values, access.Project.ID)
	if err != nil {
		return nil, nil, invalid("invalid resource filters: use a range of at most 7 days, a known resource_type and a two-letter country", err)
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	if single {
		samples, err := service.Resources.Samples(queryCtx, filters)
		if err != nil {
			return nil, nil, service.resourceError(queryCtx, err)
		}
		return nil, map[string]any{"from": filters.From, "to": filters.To, "summary": samples.Summary, "countries": samples.Countries,
			"failedLoads": samples.Samples, "sampleTruncated": samples.Truncated}, nil
	}
	overview, err := service.Resources.Overview(queryCtx, filters)
	if err != nil {
		return nil, nil, service.resourceError(queryCtx, err)
	}
	listFilters := filters
	listFilters.Country = ""
	list, err := service.Resources.List(queryCtx, listFilters)
	if err != nil {
		return nil, nil, service.resourceError(queryCtx, err)
	}
	return nil, map[string]any{"from": overview.From, "to": overview.To, "country": overview.Country, "summary": overview.Summary,
		"countries": overview.Countries, "resources": list.Resources, "totalFailingResources": list.Total}, nil
}

func (service *service) resourceError(ctx context.Context, err error) error {
	if errors.Is(err, query.ErrInvalidResourceFilters) {
		return invalid("invalid resource filters", err)
	}
	return service.unavailable(ctx, "static resource data", err)
}
