package mcp

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"openrum/internal/auth"
	"openrum/internal/catalog"
	"openrum/internal/query"
)

type queryMetricsInput struct {
	ProjectID   string            `json:"project_id" jsonschema:"Project ID from list_projects"`
	From        string            `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 30 days"`
	To          string            `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment string            `json:"environment,omitempty" jsonschema:"environment name"`
	Metrics     []string          `json:"metrics" jsonschema:"metric IDs from list_metrics, all from one source; up to 4 for total and series"`
	Shape       string            `json:"shape,omitempty" jsonschema:"total (default, one number per metric), series (values per time bucket), breakdown (one metric ranked by a dimension), seriesByDimension (one metric over time split by a dimension) or table"`
	Dimension   string            `json:"dimension,omitempty" jsonschema:"dimension ID from list_metrics for breakdown, seriesByDimension and table, such as release, route, browser or country"`
	Measurement string            `json:"measurement,omitempty" jsonschema:"custom measurement key, for metrics that need one"`
	Filters     map[string]string `json:"filters,omitempty" jsonschema:"exact filters: release, route, country, browser, device, apiMethod, apiUrl, eventKind, eventName"`
	Compare     bool              `json:"compare,omitempty" jsonschema:"also return the same metrics for the previous period of equal length"`
	TopN        int               `json:"top_n,omitempty" jsonschema:"number of dimension values for breakdown, seriesByDimension or table"`
	Sort        string            `json:"sort,omitempty" jsonschema:"metric ID to rank by"`
	Order       string            `json:"order,omitempty" jsonschema:"asc or desc"`
	Groups      []string          `json:"groups,omitempty" jsonschema:"exact dimension values to return instead of the top N, such as two release versions to compare"`
}

type runFunnelInput struct {
	ProjectID     string             `json:"project_id" jsonschema:"Project ID from list_projects"`
	From          string             `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 7 days"`
	To            string             `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment   string             `json:"environment,omitempty" jsonschema:"environment name"`
	Steps         []query.FunnelStep `json:"steps" jsonschema:"2 to 5 ordered steps. kind is page_view, navigation, click or custom; name is the custom event name and is empty for the other kinds"`
	WindowSeconds int                `json:"window_seconds,omitempty" jsonschema:"time allowed from the first to the last step: 1800, 3600 (default) or 86400"`
	Dimension     string             `json:"dimension,omitempty" jsonschema:"breakdown: country (default), device, browser, source or property:<key>"`
}

type getJourneysInput struct {
	ProjectID   string `json:"project_id" jsonschema:"Project ID from list_projects"`
	From        string `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 7 days"`
	To          string `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment string `json:"environment,omitempty" jsonschema:"environment name"`
	Depth       int    `json:"depth,omitempty" jsonschema:"steps per path, 2 to 5 (default 5)"`
	TopN        int    `json:"top_n,omitempty" jsonschema:"number of paths: 5, 10 or 20 (default 20)"`
}

func (service *service) registerMetricTools(server *mcp.Server) {
	addTool(server, &mcp.Tool{
		Name:        "list_metrics",
		Description: "List the metrics query_metrics can compute (Web Vitals, page loads, API latency and failures, errors, sessions, users, custom events and more), their units, the dimensions each can be split by, filters and limits.",
		Annotations: readOnly("List metrics"),
	}, service.listMetrics)
	addTool(server, &mcp.Tool{
		Name: "query_metrics",
		Description: "Compute catalog metrics for a Project, the same numbers the Console's Overview, Web Vitals, API and Analytics pages show: totals, a time series (about 30 points), a ranking by a dimension, or a table. " +
			"Examples: LCP p75 before and after a release = shape breakdown, dimension release, groups [old, new]; API p95 trend = shape series. Call list_metrics first for metric and dimension IDs.",
		Annotations: readOnly("Query metrics"),
	}, service.queryMetrics)
	addTool(server, &mcp.Tool{
		Name:        "run_funnel",
		Description: "Count how many sessions reach each of 2–5 ordered steps within a time window, with conversion rates, a breakdown by one dimension and sample session IDs.",
		Annotations: readOnly("Run funnel"),
	}, service.runFunnel)
	addTool(server, &mcp.Tool{
		Name:        "get_journeys",
		Description: "List the most common sequences of pages and events at the start of sessions, with session counts and shares, over at most 7 days.",
		Annotations: readOnly("Get journeys"),
	}, service.getJourneys)
}

func (service *service) listMetrics(ctx context.Context, _ *mcp.CallToolRequest, _ listProjectsInput) (*mcp.CallToolResult, any, error) {
	if _, err := service.authorizeOrganization(ctx, auth.ActionReadProject); err != nil {
		return nil, nil, err
	}
	return nil, catalog.Describe(), nil
}

func (service *service) queryMetrics(ctx context.Context, _ *mcp.CallToolRequest, input queryMetricsInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	from, to, err := service.window(input.From, input.To, defaultTelemetryWindow)
	if err != nil {
		return nil, nil, err
	}
	shape := catalog.Shape(strings.TrimSpace(input.Shape))
	if shape == "" {
		shape = catalog.ShapeTotal
	}
	metricsQuery, err := query.NormalizeMetricsQuery(query.MetricsQuery{
		ProjectID: access.Project.ID, From: from, To: to, Environment: input.Environment,
		Spec: catalog.Spec{
			Metrics: input.Metrics, Shape: shape, Dimension: input.Dimension, Measurement: input.Measurement,
			Filters: input.Filters, Compare: input.Compare, TopN: input.TopN, Sort: input.Sort, Order: input.Order,
			Groups: input.Groups,
		},
	})
	if err != nil {
		if errors.Is(err, catalog.ErrInvalidSpec) {
			return nil, nil, errors.New(strings.TrimPrefix(err.Error(), catalog.ErrInvalidSpec.Error()+": "))
		}
		return nil, nil, errors.New("invalid metrics query: use a range of at most 30 days and a valid environment")
	}
	if err := service.budget.Check(metricsQuery); err != nil {
		if errors.Is(err, query.ErrQueryTooExpensive) {
			return nil, nil, errors.New("the query is too expensive: shorten the range or add an environment, release or route filter")
		}
		return nil, nil, errors.New("invalid metrics query")
	}
	queryCtx, cancel := context.WithTimeout(ctx, query.OverviewQueryTimeout())
	defer cancel()
	result, err := service.Metrics.Run(queryCtx, metricsQuery)
	if err != nil {
		return nil, nil, service.unavailable(queryCtx, "metric data", err)
	}
	return nil, result, nil
}

func (service *service) runFunnel(ctx context.Context, _ *mcp.CallToolRequest, input runFunnelInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	from, to, err := service.rawEventsWindow(input.From, input.To, defaultTelemetryWindow)
	if err != nil {
		return nil, nil, err
	}
	windowSeconds := input.WindowSeconds
	if windowSeconds == 0 {
		windowSeconds = int(time.Hour / time.Second)
	}
	funnel := query.FunnelQuery{
		ProjectID: access.Project.ID, From: from, To: to, Environment: input.Environment,
		Dimension: input.Dimension, WindowSeconds: windowSeconds, Steps: input.Steps,
	}
	if err := query.CheckFunnelBudget(funnel); err != nil {
		if errors.Is(err, query.ErrFunnelQueryTooExpensive) {
			return nil, nil, errors.New("the funnel is too expensive: shorten the range, use fewer steps or a built-in dimension")
		}
		return nil, nil, errors.New("invalid funnel: use 2–5 valid steps, window_seconds 1800, 3600 or 86400, and a supported dimension")
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	result, err := service.Funnels.Query(queryCtx, funnel)
	switch {
	case errors.Is(err, query.ErrFunnelQueryTooExpensive), errors.Is(err, query.ErrFunnelCardinality):
		return nil, nil, errors.New("the funnel exceeded its scan or cardinality budget: shorten the range or use a built-in dimension")
	case errors.Is(err, query.ErrInvalidFunnelQuery):
		return nil, nil, errors.New("invalid funnel definition")
	case err != nil:
		return nil, nil, service.unavailable(queryCtx, "funnel data", err)
	}
	return nil, result, nil
}

func (service *service) getJourneys(ctx context.Context, _ *mcp.CallToolRequest, input getJourneysInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	from, to, err := service.rawEventsWindow(input.From, input.To, defaultTelemetryWindow)
	if err != nil {
		return nil, nil, err
	}
	paths, err := query.NormalizePathQuery(query.PathQuery{
		ProjectID: access.Project.ID, From: from, To: to, Environment: input.Environment, Depth: input.Depth, TopN: input.TopN,
	})
	if err != nil {
		return nil, nil, errors.New("invalid journey query: use a range of at most 7 days, depth 2–5 and top_n 5, 10 or 20")
	}
	if err := query.CheckPathBudget(paths); err != nil {
		return nil, nil, errors.New("the journey query is too expensive: shorten the range or depth")
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	result, err := service.Paths.Query(queryCtx, paths)
	switch {
	case errors.Is(err, query.ErrPathQueryTooExpensive):
		return nil, nil, errors.New("the journey query exceeded its scan budget: shorten the range or depth")
	case err != nil:
		return nil, nil, service.unavailable(queryCtx, "journey data", err)
	}
	return nil, result, nil
}
