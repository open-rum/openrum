package mcp

import (
	"context"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"openrum/internal/auth"
	"openrum/internal/query"
	"openrum/services/api/internal/handlers"
)

const (
	defaultTelemetryWindow = 24 * time.Hour
	// sessionTimelineWindow is the widest window one get_session call may read.
	sessionTimelineWindow = 24 * time.Hour
	sessionTimelinePad    = time.Minute
	failedEndpointsLimit  = 20
)

type searchLogsInput struct {
	ProjectID   string `json:"project_id" jsonschema:"Project ID from list_projects"`
	From        string `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 7 days"`
	To          string `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment string `json:"environment,omitempty" jsonschema:"environment name"`
	Release     string `json:"release,omitempty" jsonschema:"release version"`
	Level       string `json:"level,omitempty" jsonschema:"only this level: trace, debug, info, warn, error or fatal"`
	Query       string `json:"query,omitempty" jsonschema:"Shared search, AND-only, for example: user.id:123 logger:checkout session_id:<id> trace_id:<id>. A bare word searches the message."`
	Limit       int    `json:"limit,omitempty" jsonschema:"entries per page, default 50, at most 100"`
	Cursor      string `json:"cursor,omitempty" jsonschema:"nextCursor from the previous page (older entries)"`
}

type listSessionsInput struct {
	ProjectID   string `json:"project_id" jsonschema:"Project ID from list_projects"`
	From        string `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 7 days"`
	To          string `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment string `json:"environment,omitempty" jsonschema:"environment name"`
	Release     string `json:"release,omitempty" jsonschema:"release version"`
	UserID      string `json:"user_id,omitempty" jsonschema:"only sessions of this application user ID (user.id), exact match"`
	Query       string `json:"query,omitempty" jsonschema:"Shared search, AND-only, about the session, for example: route:/checkout duration:>2m errors:>0 browser:Chrome anonymous_user_id:<id>"`
	Signal      string `json:"signal,omitempty" jsonschema:"only sessions with this signal: error, api_failure, slow_api or poor_vital"`
	Sort        string `json:"sort,omitempty" jsonschema:"latest (default), duration, events or errors"`
	Limit       int    `json:"limit,omitempty" jsonschema:"sessions per page, default 20, at most 100"`
	Page        int    `json:"page,omitempty" jsonschema:"page number starting at 1"`
}

type getSessionInput struct {
	ProjectID string   `json:"project_id" jsonschema:"Project ID from list_projects"`
	SessionID string   `json:"session_id" jsonschema:"session ID from list_sessions, an event or a log entry"`
	From      string   `json:"from,omitempty" jsonschema:"the session's startedAt from list_sessions; default 24 hours before to"`
	To        string   `json:"to,omitempty" jsonschema:"the session's endedAt from list_sessions; default from plus 24 hours or now"`
	Kinds     []string `json:"kinds,omitempty" jsonschema:"only these kinds: page_view, navigation, click, custom, error, api, log, web_vital, resource"`
	Limit     int      `json:"limit,omitempty" jsonschema:"events per page, default 100, at most 100"`
	Cursor    string   `json:"cursor,omitempty" jsonschema:"nextCursor from the previous page"`
}

type failedRequestsInput struct {
	ProjectID       string `json:"project_id" jsonschema:"Project ID from list_projects"`
	From            string `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 7 days"`
	To              string `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment     string `json:"environment,omitempty" jsonschema:"environment name"`
	Release         string `json:"release,omitempty" jsonschema:"release version"`
	Method          string `json:"method,omitempty" jsonschema:"HTTP method of one endpoint; with url, returns that endpoint's failed requests"`
	URL             string `json:"url,omitempty" jsonschema:"normalized URL of one endpoint, as listed in endpoints"`
	User            string `json:"user,omitempty" jsonschema:"with method and url: only requests whose user ID or anonymous ID starts with this"`
	Query           string `json:"query,omitempty" jsonschema:"Shared search, AND-only. Without an endpoint: method, endpoint, route, release. With one: also status:>=500, duration:>2s, browser, country, user.id, trace_id"`
	IncludePayloads bool   `json:"include_payloads,omitempty" jsonschema:"with an endpoint: include captured headers and bodies when the Project captures them"`
}

func (service *service) registerTelemetryTools(server *mcp.Server) {
	addTool(server, &mcp.Tool{
		Name:        "search_logs",
		Description: "Search a Project's browser log entries, newest first, with level, message, logger, route, session ID, user IDs and trace IDs. Logs expire sooner than other data; an empty result for an old range may mean they expired.",
		Annotations: readOnly("Search logs"),
	}, service.searchLogs)
	addTool(server, &mcp.Tool{
		Name: "list_sessions",
		Description: "List a Project's user sessions in a range with duration, page views, errors, API failures, entry and exit route, browser, release and Web Vitals. " +
			"To see what a user did, pass user_id and the range, then call get_session for each session.",
		Annotations: readOnly("List sessions"),
	}, service.listSessions)
	addTool(server, &mcp.Tool{
		Name: "get_session",
		Description: "Get one session's timeline in time order: page views, clicks, custom events, errors, API requests, static resource loads, logs and Web Vitals, at most 24 hours per call. " +
			"Check availability: sampled means some events were not kept, expiredLogs means log entries have expired, and timelineExact false means the list is incomplete. Say so when you describe the session.",
		Annotations: readOnly("Get session"),
	}, service.getSession)
	addTool(server, &mcp.Tool{
		Name: "list_failed_requests",
		Description: "Find failed API requests. Without method and url, returns the endpoints with the most failures (5xx and network failures; 4xx are counted separately as clientErrors) and an overall summary. " +
			"With method and url, returns that endpoint's individual failed requests (status 4xx/5xx or a network failure), newest first, with session and user IDs.",
		Annotations: readOnly("List failed requests"),
	}, service.listFailedRequests)
}

func (service *service) searchLogs(ctx context.Context, _ *mcp.CallToolRequest, input searchLogsInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	from, to, err := service.rawEventsWindow(input.From, input.To, defaultTelemetryWindow)
	if err != nil {
		return nil, nil, err
	}
	values := url.Values{"from": {formatTime(from)}, "to": {formatTime(to)}, "limit": {strconv.Itoa(pageSize(input.Limit, 50))}}
	setIfPresent(values, "environment", input.Environment)
	setIfPresent(values, "release", input.Release)
	setIfPresent(values, "level", input.Level)
	setIfPresent(values, "q", input.Query)
	setIfPresent(values, "cursor", input.Cursor)
	filters, err := handlers.LogFiltersFromValues(values, access.Project.ID)
	if err != nil {
		return nil, nil, invalid("invalid log filters: use a range of at most 7 days, a known level and a valid search", err)
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	page, err := service.Logs.List(queryCtx, filters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidLogFilters) {
			return nil, nil, invalid("invalid log filters", err)
		}
		return nil, nil, service.unavailable(queryCtx, "log data", err)
	}
	return nil, map[string]any{"from": page.From, "to": page.To, "total": page.Total, "entries": page.Items, "nextCursor": page.NextCursor}, nil
}

func (service *service) listSessions(ctx context.Context, _ *mcp.CallToolRequest, input listSessionsInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	from, to, err := service.rawEventsWindow(input.From, input.To, defaultTelemetryWindow)
	if err != nil {
		return nil, nil, err
	}
	values := url.Values{"from": {formatTime(from)}, "to": {formatTime(to)}, "limit": {strconv.Itoa(pageSize(input.Limit, 20))}}
	if input.Page > 0 {
		values.Set("page", strconv.Itoa(input.Page))
	}
	setIfPresent(values, "environment", input.Environment)
	setIfPresent(values, "release", input.Release)
	setIfPresent(values, "signal", input.Signal)
	setIfPresent(values, "sort", input.Sort)
	userCondition := ""
	if userID := strings.TrimSpace(input.UserID); userID != "" {
		userCondition = "user.id:" + quoteSearchValue(userID)
	}
	setIfPresent(values, "q", joinSearch(userCondition, input.Query))
	filters, err := handlers.SessionFiltersFromValues(values, access.Project.ID)
	if err != nil {
		return nil, nil, invalid("invalid session filters: use a range of at most 7 days, a known sort and signal, and a valid search", err)
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	page, err := service.Sessions.List(queryCtx, filters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidSessionFilters) {
			return nil, nil, invalid("invalid session filters", err)
		}
		return nil, nil, service.unavailable(queryCtx, "session data", err)
	}
	return nil, map[string]any{"from": filters.From, "to": filters.To, "sessions": page.Sessions, "page": page.Page, "hasMore": page.HasMore}, nil
}

func (service *service) getSession(ctx context.Context, _ *mcp.CallToolRequest, input getSessionInput) (*mcp.CallToolResult, any, error) {
	_, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	sessionID, err := uuid.Parse(strings.TrimSpace(input.SessionID))
	if err != nil {
		return nil, nil, errors.New("session_id must be a UUID")
	}
	from, to, err := service.sessionWindow(input.From, input.To)
	if err != nil {
		return nil, nil, err
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	timeline, err := service.Sessions.ListSession(queryCtx, query.SessionTimelineFilters{
		ProjectID: access.Project.ID, SessionID: sessionID, From: from, To: to,
		Cursor: input.Cursor, Kinds: input.Kinds, Limit: pageSize(input.Limit, 100),
	})
	switch {
	case errors.Is(err, query.ErrInvalidSessionTimeline):
		return nil, nil, errors.New("invalid session timeline request: check kinds, cursor and a range of at most 24 hours")
	case errors.Is(err, query.ErrSessionNotFound):
		return nil, nil, errors.New("session not found in this range, or its data has expired; pass the session's startedAt and endedAt from list_sessions")
	case err != nil:
		return nil, nil, service.unavailable(queryCtx, "session activity", err)
	}
	return nil, timeline, nil
}

// sessionWindow pads a session's own start and end by a minute, so events stamped just
// outside them by clock skew are still read, and caps the window at 24 hours.
func (service *service) sessionWindow(rawFrom, rawTo string) (time.Time, time.Time, error) {
	if strings.TrimSpace(rawFrom) != "" && strings.TrimSpace(rawTo) == "" {
		from, _, err := service.window(rawFrom, "", sessionTimelineWindow)
		if err != nil {
			return time.Time{}, time.Time{}, err
		}
		to := from.Add(sessionTimelineWindow)
		if now := service.now().UTC(); now.Before(to) {
			to = now
		}
		if !from.Before(to) {
			return time.Time{}, time.Time{}, errors.New("from must be in the past")
		}
		return from.Add(-sessionTimelinePad), to, nil
	}
	from, to, err := service.window(rawFrom, rawTo, sessionTimelineWindow)
	if err != nil {
		return time.Time{}, time.Time{}, err
	}
	from, to = from.Add(-sessionTimelinePad), to.Add(sessionTimelinePad)
	if to.Sub(from) > sessionTimelineWindow {
		from = to.Add(-sessionTimelineWindow)
	}
	return from, to, nil
}

type failedEndpoint struct {
	query.APIEndpoint
	FailureRate float64 `json:"failureRate"`
}

func (service *service) listFailedRequests(ctx context.Context, _ *mcp.CallToolRequest, input failedRequestsInput) (*mcp.CallToolResult, any, error) {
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
	setIfPresent(values, "release", input.Release)
	setIfPresent(values, "method", input.Method)
	setIfPresent(values, "url", input.URL)
	setIfPresent(values, "user", input.User)
	setIfPresent(values, "q", input.Query)
	endpoint := strings.TrimSpace(input.Method) != "" || strings.TrimSpace(input.URL) != ""
	if !endpoint {
		values.Set("sort", "failures")
	}
	filters, err := handlers.APIFiltersFromValues(values, access.Project.ID)
	if err != nil {
		return nil, nil, invalid("invalid API filters: use a range of at most 7 days, method and url together, and a valid search", err)
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	if endpoint {
		samples, err := service.APIs.Samples(queryCtx, filters)
		if err != nil {
			if errors.Is(err, query.ErrInvalidAPIFilters) {
				return nil, nil, invalid("invalid API filters", err)
			}
			return nil, nil, service.unavailable(queryCtx, "API request samples", err)
		}
		failed := make([]query.APISample, 0, len(samples.Samples))
		for _, sample := range samples.Samples {
			if sample.Status < 400 && sample.Failure == "" {
				continue
			}
			if !input.IncludePayloads {
				sample.RequestHeaders, sample.ResponseHeaders, sample.RequestBody, sample.ResponseBody = nil, nil, "", ""
			}
			failed = append(failed, sample)
		}
		// Samples reads the newest requests of the endpoint and keeps the failed ones, so a
		// truncated sample may hold fewer failures than exist in the range.
		return nil, map[string]any{"from": filters.From, "to": filters.To, "requests": failed, "sampleTruncated": samples.Truncated}, nil
	}
	result, err := service.APIs.Get(queryCtx, filters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidAPIFilters) {
			return nil, nil, invalid("invalid API filters", err)
		}
		return nil, nil, service.unavailable(queryCtx, "API monitoring data", err)
	}
	endpoints := make([]failedEndpoint, 0, failedEndpointsLimit)
	for _, item := range result.Endpoints {
		if item.Failures == 0 && item.ClientErrors == 0 {
			continue
		}
		rate := 0.0
		if item.Requests > 0 {
			rate = float64(item.Failures) / float64(item.Requests)
		}
		endpoints = append(endpoints, failedEndpoint{APIEndpoint: item, FailureRate: rate})
		if len(endpoints) == failedEndpointsLimit {
			break
		}
	}
	return nil, map[string]any{"from": result.From, "to": result.To, "summary": result.Summary, "endpoints": endpoints}, nil
}
