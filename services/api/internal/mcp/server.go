// Package mcp serves OpenRUM's remote Model Context Protocol endpoint. Tools read
// the same repositories as the Console API and act as the owner of the personal
// access token on the request, bounded by its scopes and Projects (ADR 0013).
//
// Tools only fetch data: comparing, attributing and summarizing are left to the
// calling agent, so the server never states conclusions of its own.
package mcp

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/rs/zerolog"

	"openrum/internal/metadata"
	"openrum/internal/query"
)

type Projects interface {
	GetForUser(context.Context, uuid.UUID, uuid.UUID) (metadata.ProjectAccess, error)
	ListForOrganization(context.Context, uuid.UUID, uuid.UUID) ([]metadata.Project, error)
}

type Releases interface {
	ListReleases(context.Context, uuid.UUID, metadata.ReleaseListOptions) (metadata.ReleasePage, error)
}

type Environments interface {
	Reported(context.Context, uuid.UUID) ([]query.ReportedEnvironment, error)
}

type Issues interface {
	List(context.Context, query.IssueFilters) (query.IssuePage, error)
	Trend(context.Context, query.IssueFilters, string) ([]query.IssueTrendPoint, error)
}

type Events interface {
	Get(context.Context, uuid.UUID) (query.EventDetail, error)
	ListIssueEvents(context.Context, query.IssueFilters, string) (query.EventPage, error)
}

type Logs interface {
	List(context.Context, query.LogFilters) (query.LogPage, error)
}

type Sessions interface {
	List(context.Context, query.SessionFilters) (query.SessionPage, error)
	ListSession(context.Context, query.SessionTimelineFilters) (query.SessionTimeline, error)
}

type APIs interface {
	Get(context.Context, query.APIFilters) (query.APIResult, error)
	Samples(context.Context, query.APIFilters) (query.APISamples, error)
}

type Resources interface {
	Overview(context.Context, query.ResourceFilters) (query.ResourceOverview, error)
	List(context.Context, query.ResourceFilters) (query.ResourceList, error)
	Samples(context.Context, query.ResourceFilters) (query.ResourceSamples, error)
}

type Metrics interface {
	Run(context.Context, query.MetricsQuery) (query.MetricsResult, error)
}

type Funnels interface {
	Query(context.Context, query.FunnelQuery) (query.FunnelResult, error)
}

type Paths interface {
	Query(context.Context, query.PathQuery) (query.PathResult, error)
}

// Dependencies are the repositories the tools read. All are required.
type Dependencies struct {
	Projects     Projects
	Releases     Releases
	Environments Environments
	Issues       Issues
	Events       Events
	Logs         Logs
	Sessions     Sessions
	APIs         APIs
	Resources    Resources
	Metrics      Metrics
	Funnels      Funnels
	Paths        Paths
	Logger       zerolog.Logger
	Version      string
}

type service struct {
	Dependencies
	now     func() time.Time
	budget  query.MetricsBudget
	timeout time.Duration
}

const instructions = `OpenRUM is a real user monitoring product. These tools read one organization's
Projects with the permissions of the access token's owner. Start with list_projects to get a
project_id. Times are RFC 3339 in UTC; most tools default to the last 24 hours. Tools that query
raw events or details allow at most 7 days per call (get_session allows at most 24 hours); use
query_metrics for pre-aggregated trends up to 30 days. List tools page with a cursor or page
number and return at most 100 items. Tools only return data: compare, attribute and summarize the
results yourself, and say when a result reports sampling, expired data or truncation.`

// NewServer builds the MCP server with every read tool registered.
func NewServer(dependencies Dependencies) *mcp.Server {
	service := &service{Dependencies: dependencies, now: time.Now, budget: query.DefaultMetricsBudget(), timeout: 10 * time.Second}
	server := mcp.NewServer(&mcp.Implementation{Name: "openrum", Title: "OpenRUM", Version: dependencies.Version},
		&mcp.ServerOptions{Instructions: instructions})
	service.registerMetadataTools(server)
	service.registerIssueTools(server)
	service.registerTelemetryTools(server)
	service.registerResourceTools(server)
	service.registerMetricTools(server)
	return server
}

// NewHandler serves server over Streamable HTTP without sessions: every POST is
// self-contained, so any API replica can answer it and nothing is kept between
// calls. The caller must wrap it in httpx.RequireAccessToken.
func NewHandler(server *mcp.Server) http.Handler {
	return mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, &mcp.StreamableHTTPOptions{
		Stateless:    true,
		JSONResponse: true,
		// DNS rebinding protection refuses requests that reach a loopback address with a
		// public Host, which is how a reverse proxy on the same host forwards them. It guards
		// servers that trust ambient access; this endpoint requires a Bearer token instead.
		DisableLocalhostProtection: true,
	})
}

func readOnly(title string) *mcp.ToolAnnotations {
	falseValue := false
	return &mcp.ToolAnnotations{Title: title, ReadOnlyHint: true, IdempotentHint: true, DestructiveHint: &falseValue, OpenWorldHint: &falseValue}
}

// addTool registers a read tool with a portable input schema. Go slices infer as
// ["null","array"], which clients that map schemas onto a single-type dialect reject; an
// omitted list already means "none", so the schema says array.
func addTool[In any](server *mcp.Server, tool *mcp.Tool, handler mcp.ToolHandlerFor[In, any]) {
	schema, err := jsonschema.For[In](nil)
	if err != nil {
		panic(fmt.Sprintf("mcp tool %q: %v", tool.Name, err))
	}
	for _, property := range schema.Properties {
		if len(property.Types) == 2 && slices.Contains(property.Types, "null") {
			property.Type = property.Types[0]
			if property.Type == "null" {
				property.Type = property.Types[1]
			}
			property.Types = nil
		}
	}
	tool.InputSchema = schema
	mcp.AddTool(server, tool, handler)
}
