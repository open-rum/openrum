package mcp

import (
	"context"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"openrum/internal/auth"
	"openrum/internal/query"
	"openrum/internal/sourcemap"
	"openrum/services/api/internal/handlers"
)

// Stack and breadcrumb bounds keep one event to a few kilobytes of context.
const (
	maxStackFrames      = 20
	maxRawStackBytes    = 4096
	maxBreadcrumbs      = 20
	maxRelatedAPIs      = 10
	issueEventsDefault  = 5
	issueSearchDefault  = 20
	defaultIssueWindow  = 24 * time.Hour
	issueSearchHelpText = "Shared search, AND-only, for example: error.type:TypeError route:/checkout* release:1.4.0 user.id:123 browser:[Chrome,Safari]. A bare word searches the title."
)

type searchIssuesInput struct {
	ProjectID   string `json:"project_id" jsonschema:"Project ID from list_projects"`
	From        string `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; the range may be at most 30 days"`
	To          string `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment string `json:"environment,omitempty" jsonschema:"environment name, such as production"`
	Release     string `json:"release,omitempty" jsonschema:"release version"`
	Status      string `json:"status,omitempty" jsonschema:"unresolved (includes regressed), regressed, resolved or ignored; default all"`
	Query       string `json:"query,omitempty" jsonschema:"Shared search, AND-only, for example: error.type:TypeError route:/checkout* user.id:123. A bare word searches the title."`
	Sort        string `json:"sort,omitempty" jsonschema:"events (default), users, last_seen, first_seen or trend"`
	NewOnly     bool   `json:"new_only,omitempty" jsonschema:"only Issues first seen inside the range"`
	Limit       int    `json:"limit,omitempty" jsonschema:"Issues per page, default 20, at most 100"`
	Cursor      string `json:"cursor,omitempty" jsonschema:"nextCursor from the previous page"`
}

type issueInput struct {
	ProjectID   string `json:"project_id" jsonschema:"Project ID from list_projects"`
	Fingerprint string `json:"fingerprint" jsonschema:"Issue fingerprint from search_issues"`
	From        string `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 30 days"`
	To          string `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment string `json:"environment,omitempty" jsonschema:"environment name"`
	Release     string `json:"release,omitempty" jsonschema:"release version"`
}

type issueEventsInput struct {
	ProjectID   string `json:"project_id" jsonschema:"Project ID from list_projects"`
	Fingerprint string `json:"fingerprint" jsonschema:"Issue fingerprint from search_issues"`
	From        string `json:"from,omitempty" jsonschema:"range start, RFC 3339 UTC; default 24 hours before to; at most 30 days"`
	To          string `json:"to,omitempty" jsonschema:"range end, RFC 3339 UTC; default now"`
	Environment string `json:"environment,omitempty" jsonschema:"environment name"`
	Release     string `json:"release,omitempty" jsonschema:"release version"`
	UserID      string `json:"user_id,omitempty" jsonschema:"only events of this application user ID (user.id)"`
	Limit       int    `json:"limit,omitempty" jsonschema:"events per page, default 5, at most 100"`
	Cursor      string `json:"cursor,omitempty" jsonschema:"nextCursor from the previous page (older events)"`
}

type eventInput struct {
	EventID string `json:"event_id" jsonschema:"event ID, from list_issue_events, get_session or a log entry"`
}

func (service *service) registerIssueTools(server *mcp.Server) {
	addTool(server, &mcp.Tool{
		Name: "search_issues",
		Description: "Search a Project's error Issues (errors grouped by fingerprint) in a time range, with event, user and session counts, status (unresolved, regressed, resolved, ignored) and where the latest event failed. " +
			issueSearchHelpText,
		Annotations: readOnly("Search Issues"),
	}, service.searchIssues)
	addTool(server, &mcp.Tool{
		Name:        "get_issue",
		Description: "Get one Issue: counts, status including regression, first and last seen, its event trend over the range, and its latest event with a trimmed, source-mapped stack.",
		Annotations: readOnly("Get Issue"),
	}, service.getIssue)
	addTool(server, &mcp.Tool{
		Name:        "list_issue_events",
		Description: "List an Issue's individual error events, newest first, each with a trimmed source-mapped stack, breadcrumbs, browser, release, session ID and related API requests. Use the session ID with get_session to see what the user did.",
		Annotations: readOnly("List Issue events"),
	}, service.listIssueEvents)
	addTool(server, &mcp.Tool{
		Name:        "get_event",
		Description: "Get one error event by ID with a trimmed source-mapped stack, breadcrumbs, browser, release, session ID and related API requests.",
		Annotations: readOnly("Get event"),
	}, service.getEvent)
}

func (service *service) issueFilters(values url.Values, rawFrom, rawTo string, userID uuid.UUID, projectID uuid.UUID) (query.IssueFilters, error) {
	from, to, err := service.window(rawFrom, rawTo, defaultIssueWindow)
	if err != nil {
		return query.IssueFilters{}, err
	}
	values.Set("from", formatTime(from))
	values.Set("to", formatTime(to))
	filters, err := handlers.IssueFiltersFromValues(values, projectID, userID)
	if err != nil {
		return query.IssueFilters{}, invalid("invalid Issue filters: use a range of at most 30 days, a known status and sort, and at most 100 results", err)
	}
	return filters, nil
}

func setIfPresent(values url.Values, key, value string) {
	if value = strings.TrimSpace(value); value != "" {
		values.Set(key, value)
	}
}

func (service *service) searchIssues(ctx context.Context, _ *mcp.CallToolRequest, input searchIssuesInput) (*mcp.CallToolResult, any, error) {
	token, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	values := url.Values{}
	setIfPresent(values, "environment", input.Environment)
	setIfPresent(values, "release", input.Release)
	setIfPresent(values, "status", input.Status)
	setIfPresent(values, "q", input.Query)
	setIfPresent(values, "sort", input.Sort)
	setIfPresent(values, "cursor", input.Cursor)
	values.Set("limit", strconv.Itoa(pageSize(input.Limit, issueSearchDefault)))
	if input.NewOnly {
		values.Set("new", "1")
	}
	filters, err := service.issueFilters(values, input.From, input.To, token.UserID, access.Project.ID)
	if err != nil {
		return nil, nil, err
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	page, err := service.Issues.List(queryCtx, filters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidIssueFilters) {
			return nil, nil, invalid("invalid Issue filters", err)
		}
		return nil, nil, service.unavailable(queryCtx, "Issue data", err)
	}
	for index := range page.Issues {
		page.Issues[index].Trend = nil
	}
	return nil, map[string]any{
		"from": filters.From, "to": filters.To, "issues": page.Issues, "nextCursor": page.NextCursor,
	}, nil
}

func (service *service) getIssue(ctx context.Context, _ *mcp.CallToolRequest, input issueInput) (*mcp.CallToolResult, any, error) {
	token, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	fingerprint, err := validFingerprint(input.Fingerprint)
	if err != nil {
		return nil, nil, err
	}
	values := url.Values{}
	setIfPresent(values, "environment", input.Environment)
	setIfPresent(values, "release", input.Release)
	values.Set("fingerprint", fingerprint)
	values.Set("limit", "1")
	filters, err := service.issueFilters(values, input.From, input.To, token.UserID, access.Project.ID)
	if err != nil {
		return nil, nil, err
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	page, err := service.Issues.List(queryCtx, filters)
	if err != nil {
		return nil, nil, service.unavailable(queryCtx, "Issue data", err)
	}
	if len(page.Issues) == 0 {
		return nil, nil, errors.New("no Issue with this fingerprint has events in the range; widen the range or check the fingerprint")
	}
	trend, err := service.Issues.Trend(queryCtx, filters, fingerprint)
	if err != nil {
		return nil, nil, service.unavailable(queryCtx, "Issue trend", err)
	}
	events, err := service.Events.ListIssueEvents(queryCtx, filters, fingerprint)
	if err != nil {
		return nil, nil, service.unavailable(queryCtx, "Issue events", err)
	}
	result := map[string]any{
		"from": filters.From, "to": filters.To, "issue": page.Issues[0], "trend": trend,
		"intervalSeconds": int64(query.ConsoleSeriesInterval(filters.To.Sub(filters.From), 5*time.Minute) / time.Second),
	}
	if len(events.Events) > 0 {
		result["latestEvent"] = trimEvent(events.Events[0])
	}
	return nil, result, nil
}

func (service *service) listIssueEvents(ctx context.Context, _ *mcp.CallToolRequest, input issueEventsInput) (*mcp.CallToolResult, any, error) {
	token, access, err := service.authorizeProject(ctx, input.ProjectID, auth.ActionReadProject)
	if err != nil {
		return nil, nil, err
	}
	fingerprint, err := validFingerprint(input.Fingerprint)
	if err != nil {
		return nil, nil, err
	}
	values := url.Values{}
	setIfPresent(values, "environment", input.Environment)
	setIfPresent(values, "release", input.Release)
	setIfPresent(values, "userId", input.UserID)
	setIfPresent(values, "cursor", input.Cursor)
	values.Set("limit", strconv.Itoa(pageSize(input.Limit, issueEventsDefault)))
	filters, err := service.issueFilters(values, input.From, input.To, token.UserID, access.Project.ID)
	if err != nil {
		return nil, nil, err
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	page, err := service.Events.ListIssueEvents(queryCtx, filters, fingerprint)
	if err != nil {
		if errors.Is(err, query.ErrInvalidIssueFilters) {
			return nil, nil, errors.New("invalid filters or cursor")
		}
		return nil, nil, service.unavailable(queryCtx, "Issue events", err)
	}
	events := make([]trimmedEvent, 0, len(page.Events))
	for _, event := range page.Events {
		events = append(events, trimEvent(event))
	}
	return nil, map[string]any{"events": events, "nextCursor": page.NextCursor}, nil
}

func (service *service) getEvent(ctx context.Context, _ *mcp.CallToolRequest, input eventInput) (*mcp.CallToolResult, any, error) {
	if _, err := principal(ctx); err != nil {
		return nil, nil, err
	}
	eventID, err := uuid.Parse(strings.TrimSpace(input.EventID))
	if err != nil {
		return nil, nil, errors.New("event_id must be a UUID")
	}
	queryCtx, cancel := context.WithTimeout(ctx, service.timeout)
	defer cancel()
	event, err := service.Events.Get(queryCtx, eventID)
	if errors.Is(err, query.ErrEventNotFound) {
		return nil, nil, errors.New("event not found")
	}
	if err != nil {
		return nil, nil, service.unavailable(queryCtx, "event data", err)
	}
	// The event names its Project; reading it needs the same rights as the Project itself,
	// and an event the token cannot read is reported as missing.
	if _, _, err := service.authorizeProject(ctx, event.ProjectID.String(), auth.ActionReadProject); err != nil {
		if errors.Is(err, errProjectAccess) {
			return nil, nil, errors.New("event not found")
		}
		return nil, nil, err
	}
	return nil, trimEvent(event), nil
}

func validFingerprint(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" || len(value) > 128 || strings.ContainsAny(value, "\x00\r\n") {
		return "", errors.New("fingerprint is required and must be at most 128 characters")
	}
	return value, nil
}

// trimmedEvent is an error event bounded for an agent's context window.
type trimmedEvent struct {
	query.EventDetail
	// StackFramesOmitted counts frames dropped from MappedStack.Frames.
	StackFramesOmitted int  `json:"stackFramesOmitted,omitempty"`
	BreadcrumbsOmitted int  `json:"breadcrumbsOmitted,omitempty"`
	RawStackTruncated  bool `json:"rawStackTruncated,omitempty"`
}

// trimEvent keeps the innermost frames, which is where an error is thrown, and drops the raw
// stack whenever mapped frames say the same thing.
func trimEvent(event query.EventDetail) trimmedEvent {
	result := trimmedEvent{EventDetail: event}
	if event.MappedStack != nil {
		stack := *event.MappedStack
		if len(stack.Frames) > 0 {
			stack.Raw = ""
		}
		if len(stack.Frames) > maxStackFrames {
			result.StackFramesOmitted = len(stack.Frames) - maxStackFrames
			stack.Frames = append([]sourcemap.StackFrame(nil), stack.Frames[:maxStackFrames]...)
		}
		result.MappedStack = &stack
		if len(stack.Frames) > 0 {
			result.OriginalStack = ""
		}
	}
	if len(result.OriginalStack) > maxRawStackBytes {
		result.OriginalStack = truncateUTF8(result.OriginalStack, maxRawStackBytes)
		result.RawStackTruncated = true
	}
	if result.MappedStack != nil && len(result.MappedStack.Raw) > maxRawStackBytes {
		result.MappedStack.Raw = truncateUTF8(result.MappedStack.Raw, maxRawStackBytes)
		result.RawStackTruncated = true
	}
	if len(event.Breadcrumbs) > maxBreadcrumbs {
		// The newest breadcrumbs, just before the error, matter most.
		result.BreadcrumbsOmitted = len(event.Breadcrumbs) - maxBreadcrumbs
		result.Breadcrumbs = event.Breadcrumbs[len(event.Breadcrumbs)-maxBreadcrumbs:]
	}
	if len(event.RelatedAPIs) > maxRelatedAPIs {
		result.RelatedAPIs = event.RelatedAPIs[:maxRelatedAPIs]
	}
	return result
}

func truncateUTF8(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	value = value[:limit]
	for len(value) > 0 && !utf8.ValidString(value) {
		value = value[:len(value)-1]
	}
	return value
}
