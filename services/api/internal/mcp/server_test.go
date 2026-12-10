package mcp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/rs/zerolog"

	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/query"
	"openrum/internal/sourcemap"
)

type fakeProjects struct {
	projects map[uuid.UUID]metadata.ProjectAccess
}

func (fake fakeProjects) GetForUser(_ context.Context, _ uuid.UUID, projectID uuid.UUID) (metadata.ProjectAccess, error) {
	access, ok := fake.projects[projectID]
	if !ok {
		return metadata.ProjectAccess{}, metadata.ErrNotFound
	}
	return access, nil
}

func (fake fakeProjects) ListForOrganization(_ context.Context, _ uuid.UUID, organizationID uuid.UUID) ([]metadata.Project, error) {
	result := []metadata.Project{}
	for _, access := range fake.projects {
		if access.Project.OrganizationID == organizationID {
			result = append(result, access.Project)
		}
	}
	return result, nil
}

type fakeEnvironments struct{}

func (fakeEnvironments) Reported(context.Context, uuid.UUID) ([]query.ReportedEnvironment, error) {
	return []query.ReportedEnvironment{{Name: "production", LastSeenAt: time.Date(2026, 12, 8, 1, 0, 0, 0, time.UTC)}}, nil
}

type fakeSessions struct{ filters *query.SessionFilters }

func (fake fakeSessions) List(_ context.Context, filters query.SessionFilters) (query.SessionPage, error) {
	*fake.filters = filters
	return query.SessionPage{Sessions: []query.SessionSummary{{SessionID: uuid.New(), UserID: "123"}}, Page: 1}, nil
}

func (fake fakeSessions) ListSession(context.Context, query.SessionTimelineFilters) (query.SessionTimeline, error) {
	return query.SessionTimeline{}, query.ErrSessionNotFound
}

type fakeEvents struct{ event query.EventDetail }

func (fake fakeEvents) Get(context.Context, uuid.UUID) (query.EventDetail, error) {
	return fake.event, nil
}
func (fake fakeEvents) ListIssueEvents(context.Context, query.IssueFilters, string) (query.EventPage, error) {
	return query.EventPage{}, nil
}

type fakeLogs struct{}

func (fakeLogs) List(_ context.Context, filters query.LogFilters) (query.LogPage, error) {
	return query.LogPage{From: filters.From, To: filters.To, Items: []query.LogEntry{}}, nil
}

type fakeIssues struct{}

func (fakeIssues) List(context.Context, query.IssueFilters) (query.IssuePage, error) {
	return query.IssuePage{Issues: []query.IssueSummary{{Fingerprint: "fp-1"}}}, nil
}

func (fakeIssues) Trend(context.Context, query.IssueFilters, string) ([]query.IssueTrendPoint, error) {
	return []query.IssueTrendPoint{}, nil
}

type fakeAPIs struct{}

func (fakeAPIs) Get(_ context.Context, filters query.APIFilters) (query.APIResult, error) {
	return query.APIResult{From: filters.From, To: filters.To}, nil
}

func (fakeAPIs) Samples(context.Context, query.APIFilters) (query.APISamples, error) {
	return query.APISamples{}, nil
}

type fakeResources struct{ calls *[]query.ResourceFilters }

func (fake fakeResources) record(filters query.ResourceFilters) {
	*fake.calls = append(*fake.calls, filters)
}

func (fake fakeResources) Overview(_ context.Context, filters query.ResourceFilters) (query.ResourceOverview, error) {
	fake.record(filters)
	return query.ResourceOverview{From: filters.From, To: filters.To, Country: filters.Country}, nil
}

func (fake fakeResources) List(_ context.Context, filters query.ResourceFilters) (query.ResourceList, error) {
	fake.record(filters)
	return query.ResourceList{Resources: []query.ResourceRow{{Type: "script", URL: "https://cdn.example/app.:hash.js"}}, Total: 1}, nil
}

func (fake fakeResources) Samples(_ context.Context, filters query.ResourceFilters) (query.ResourceSamples, error) {
	fake.record(filters)
	return query.ResourceSamples{Samples: []query.ResourceSample{{URL: filters.URL, Status: 404, Country: "DE"}},
		Countries: []query.ResourceCountry{{Country: "DE"}}}, nil
}

type fakeMetrics struct{ last query.MetricsQuery }

func (fake *fakeMetrics) Run(_ context.Context, request query.MetricsQuery) (query.MetricsResult, error) {
	fake.last = request
	return query.MetricsResult{From: request.From, To: request.To}, nil
}

type fakeFunnels struct{}

func (fakeFunnels) Query(_ context.Context, request query.FunnelQuery) (query.FunnelResult, error) {
	return query.FunnelResult{From: request.From, To: request.To}, nil
}

type fakePaths struct{}

func (fakePaths) Query(_ context.Context, request query.PathQuery) (query.PathResult, error) {
	return query.PathResult{From: request.From, To: request.To}, nil
}

type fixture struct {
	organizationID, readable, other, foreign uuid.UUID
	sessionFilters                           *query.SessionFilters
	events                                   *fakeEvents
	metrics                                  *fakeMetrics
	resources                                *[]query.ResourceFilters
}

func newFixture() fixture {
	organizationID := uuid.New()
	fixture := fixture{organizationID: organizationID, readable: uuid.New(), other: uuid.New(), foreign: uuid.New(),
		sessionFilters: &query.SessionFilters{}, events: &fakeEvents{}, metrics: &fakeMetrics{}, resources: &[]query.ResourceFilters{}}
	return fixture
}

func (fixture fixture) client(t *testing.T, token metadata.AccessTokenPrincipal) *mcp.ClientSession {
	t.Helper()
	project := func(id, organizationID uuid.UUID, role metadata.OrganizationRole) metadata.ProjectAccess {
		return metadata.ProjectAccess{Project: metadata.Project{ID: id, OrganizationID: organizationID, Name: id.String()[:8],
			Environment: "production", Environments: []string{"production", "staging"}}, Role: role}
	}
	server := NewServer(Dependencies{
		Projects: fakeProjects{projects: map[uuid.UUID]metadata.ProjectAccess{
			fixture.readable: project(fixture.readable, fixture.organizationID, token.Role),
			fixture.other:    project(fixture.other, fixture.organizationID, token.Role),
			// The owner also belongs to another Organization; the token must not reach it.
			fixture.foreign: project(fixture.foreign, uuid.New(), metadata.RoleOwner),
		}},
		Environments: fakeEnvironments{},
		Issues:       fakeIssues{},
		Events:       fixture.events,
		Logs:         fakeLogs{},
		Sessions:     fakeSessions{filters: fixture.sessionFilters},
		APIs:         fakeAPIs{},
		Resources:    fakeResources{calls: fixture.resources},
		Metrics:      fixture.metrics,
		Funnels:      fakeFunnels{},
		Paths:        fakePaths{},
		Logger:       zerolog.Nop(),
		Version:      "test",
	})
	handler := NewHandler(server)
	httpServer := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		handler.ServeHTTP(writer, request.WithContext(httpx.WithAccessToken(request.Context(), token)))
	}))
	t.Cleanup(httpServer.Close)
	client := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	session, err := client.Connect(context.Background(), &mcp.StreamableClientTransport{
		Endpoint: httpServer.URL, DisableStandaloneSSE: true, MaxRetries: -1,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = session.Close() })
	return session
}

func (fixture fixture) token(scopes []metadata.AccessTokenScope, projects []uuid.UUID) metadata.AccessTokenPrincipal {
	return metadata.AccessTokenPrincipal{TokenID: uuid.New(), UserID: uuid.New(), OrganizationID: fixture.organizationID,
		Role: metadata.RoleViewer, Scopes: scopes, ProjectIDs: projects}
}

func call(t *testing.T, session *mcp.ClientSession, name string, arguments map[string]any) (map[string]any, string, bool) {
	t.Helper()
	result, err := session.CallTool(context.Background(), &mcp.CallToolParams{Name: name, Arguments: arguments})
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	text := ""
	for _, content := range result.Content {
		if textContent, ok := content.(*mcp.TextContent); ok {
			text += textContent.Text
		}
	}
	var decoded map[string]any
	if !result.IsError {
		if err := json.Unmarshal([]byte(text), &decoded); err != nil {
			t.Fatalf("%s: decode %q: %v", name, text, err)
		}
	}
	return decoded, text, result.IsError
}

func TestToolsAreListedAsReadOnly(t *testing.T) {
	fixture := newFixture()
	session := fixture.client(t, fixture.token([]metadata.AccessTokenScope{metadata.ScopeRead}, nil))
	tools, err := session.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"get_event", "get_issue", "get_journeys", "get_session", "list_environments", "list_failed_requests",
		"list_failed_resources", "list_issue_events", "list_metrics", "list_projects", "list_releases", "list_sessions",
		"list_slow_resources", "query_metrics", "run_funnel", "search_issues", "search_logs"}
	names := make([]string, 0, len(tools.Tools))
	for _, tool := range tools.Tools {
		names = append(names, tool.Name)
		if tool.Annotations == nil || !tool.Annotations.ReadOnlyHint || tool.Annotations.DestructiveHint == nil || *tool.Annotations.DestructiveHint {
			t.Errorf("%s is not annotated read-only", tool.Name)
		}
		if tool.Description == "" {
			t.Errorf("%s has no description", tool.Name)
		}
		// Single-type schemas keep the tools usable by clients that reject ["null","array"].
		if schema, _ := json.Marshal(tool.InputSchema); strings.Contains(string(schema), `"type":[`) {
			t.Errorf("%s has a multi-type schema: %s", tool.Name, schema)
		}
	}
	slices.Sort(names)
	if !slices.Equal(names, want) {
		t.Fatalf("tools=%v", names)
	}
}

func TestProjectBoundsAndScopes(t *testing.T) {
	fixture := newFixture()
	read := []metadata.AccessTokenScope{metadata.ScopeRead}

	limited := fixture.client(t, fixture.token(read, []uuid.UUID{fixture.readable}))
	listed, _, isError := call(t, limited, "list_projects", nil)
	if isError || len(listed["projects"].([]any)) != 1 {
		t.Fatalf("list_projects=%v", listed)
	}
	if _, _, isError := call(t, limited, "list_environments", map[string]any{"project_id": fixture.readable.String()}); isError {
		t.Fatal("readable project was refused")
	}
	for _, projectID := range []string{fixture.other.String(), fixture.foreign.String(), uuid.NewString(), "not-a-uuid"} {
		if _, text, isError := call(t, limited, "list_environments", map[string]any{"project_id": projectID}); !isError || !strings.Contains(text, "project not found") {
			t.Fatalf("project %s: error=%v text=%q", projectID, isError, text)
		}
	}

	// Without a project list the token reaches its whole Organization, but never another one.
	everything := fixture.client(t, fixture.token(read, nil))
	listed, _, _ = call(t, everything, "list_projects", nil)
	if len(listed["projects"].([]any)) != 2 {
		t.Fatalf("list_projects=%v", listed)
	}
	if _, _, isError := call(t, everything, "list_environments", map[string]any{"project_id": fixture.foreign.String()}); !isError {
		t.Fatal("a project of another organization was readable")
	}

	// A token without the read scope reads nothing, whatever the owner's role.
	writeOnly := fixture.client(t, fixture.token([]metadata.AccessTokenScope{metadata.ScopeIssuesWrite}, nil))
	if _, text, isError := call(t, writeOnly, "list_projects", nil); !isError || !strings.Contains(text, "does not allow") {
		t.Fatalf("write-only list_projects error=%v text=%q", isError, text)
	}
	if _, _, isError := call(t, writeOnly, "list_environments", map[string]any{"project_id": fixture.readable.String()}); !isError {
		t.Fatal("write-only token read a project")
	}
}

func TestGetEventHidesEventsOutsideTheToken(t *testing.T) {
	fixture := newFixture()
	fixture.events.event = query.EventDetail{ProjectID: fixture.foreign, EventID: uuid.New()}
	session := fixture.client(t, fixture.token([]metadata.AccessTokenScope{metadata.ScopeRead}, nil))
	if _, text, isError := call(t, session, "get_event", map[string]any{"event_id": fixture.events.event.EventID.String()}); !isError || text != "event not found" {
		t.Fatalf("foreign event error=%v text=%q", isError, text)
	}
	fixture.events.event.ProjectID = fixture.readable
	if result, _, isError := call(t, session, "get_event", map[string]any{"event_id": fixture.events.event.EventID.String()}); isError || result["eventId"] != fixture.events.event.EventID.String() {
		t.Fatalf("event=%v", result)
	}
}

func TestListSessionsFiltersByUserID(t *testing.T) {
	fixture := newFixture()
	session := fixture.client(t, fixture.token([]metadata.AccessTokenScope{metadata.ScopeRead}, nil))
	result, text, isError := call(t, session, "list_sessions", map[string]any{
		"project_id": fixture.readable.String(), "user_id": `12"3`, "query": "route:/checkout",
		"from": "2026-12-08T00:00:00Z", "to": "2026-12-08T12:00:00Z",
	})
	if isError {
		t.Fatalf("list_sessions: %s", text)
	}
	if got := fixture.sessionFilters.Query; got != `user.id:"12\"3" route:/checkout` {
		t.Fatalf("query=%q", got)
	}
	if !fixture.sessionFilters.From.Equal(time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC)) || len(result["sessions"].([]any)) != 1 {
		t.Fatalf("filters=%+v result=%v", fixture.sessionFilters, result)
	}
	if _, text, isError := call(t, session, "list_sessions", map[string]any{"project_id": fixture.readable.String(), "query": "nope:(("}); !isError || !strings.Contains(text, "invalid") {
		t.Fatalf("bad search error=%v text=%q", isError, text)
	}
}

func TestTrimEventBoundsStacksAndBreadcrumbs(t *testing.T) {
	frames := make([]sourcemap.StackFrame, 45)
	breadcrumbs := make([]string, 50)
	for index := range breadcrumbs {
		breadcrumbs[index] = string(rune('a' + index%26))
	}
	event := query.EventDetail{
		OriginalStack: strings.Repeat("x", 10_000), Breadcrumbs: breadcrumbs,
		MappedStack: &sourcemap.MappedStack{Raw: "raw", Frames: frames}, RelatedAPIs: make([]query.RelatedAPI, 30),
	}
	trimmed := trimEvent(event)
	if len(trimmed.MappedStack.Frames) != maxStackFrames || trimmed.StackFramesOmitted != 25 || trimmed.MappedStack.Raw != "" || trimmed.OriginalStack != "" {
		t.Fatalf("stack=%+v omitted=%d", trimmed.MappedStack, trimmed.StackFramesOmitted)
	}
	if len(event.MappedStack.Frames) != 45 {
		t.Fatal("trimming changed the original event")
	}
	if len(trimmed.Breadcrumbs) != maxBreadcrumbs || trimmed.Breadcrumbs[maxBreadcrumbs-1] != breadcrumbs[49] || trimmed.BreadcrumbsOmitted != 30 {
		t.Fatalf("breadcrumbs=%v", trimmed.Breadcrumbs)
	}
	if len(trimmed.RelatedAPIs) != maxRelatedAPIs {
		t.Fatalf("related=%d", len(trimmed.RelatedAPIs))
	}
	unmapped := trimEvent(query.EventDetail{OriginalStack: strings.Repeat("é", 3000)})
	if len(unmapped.OriginalStack) > maxRawStackBytes || !unmapped.RawStackTruncated || !strings.HasSuffix(unmapped.OriginalStack, "é") {
		t.Fatalf("raw stack length=%d truncated=%v", len(unmapped.OriginalStack), unmapped.RawStackTruncated)
	}
}

func TestSessionWindow(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	service := &service{now: func() time.Time { return now }}
	from, to, err := service.sessionWindow("2026-12-08T09:00:00Z", "2026-12-08T09:30:00Z")
	if err != nil || !from.Equal(time.Date(2026, 12, 8, 8, 59, 0, 0, time.UTC)) || !to.Equal(time.Date(2026, 12, 8, 9, 31, 0, 0, time.UTC)) {
		t.Fatalf("padded window %s..%s err=%v", from, to, err)
	}
	from, to, err = service.sessionWindow("2026-12-08T09:00:00Z", "")
	if err != nil || !to.Equal(now) || !from.Equal(time.Date(2026, 12, 8, 8, 59, 0, 0, time.UTC)) {
		t.Fatalf("open-ended window %s..%s err=%v", from, to, err)
	}
	from, to, err = service.sessionWindow("2026-12-01T00:00:00Z", "2026-12-08T00:00:00Z")
	if err != nil || to.Sub(from) != sessionTimelineWindow {
		t.Fatalf("long window %s..%s err=%v", from, to, err)
	}
	if _, _, err := service.sessionWindow("2026-12-08T10:00:00Z", "2026-12-08T09:00:00Z"); err == nil {
		t.Fatal("reversed window accepted")
	}
}

func TestRawEventsToolsEnforceSevenDayWindow(t *testing.T) {
	fixture := newFixture()
	session := fixture.client(t, fixture.token([]metadata.AccessTokenScope{metadata.ScopeRead}, nil))
	projectID := fixture.readable.String()

	const (
		to            = "2026-12-09T00:00:00Z"
		within7Days   = "2026-12-02T00:00:00Z" // exactly 7 days
		exceeding7Day = "2026-12-01T23:59:59Z" // 7 days + 1 second
	)

	funnelSteps := []map[string]any{
		{"kind": "page_view", "name": ""},
		{"kind": "click", "name": ""},
	}

	cases := []struct {
		name string
		tool string
		args map[string]any
	}{
		{name: "search_logs", tool: "search_logs", args: map[string]any{"project_id": projectID}},
		{name: "list_sessions", tool: "list_sessions", args: map[string]any{"project_id": projectID}},
		{name: "list_issue_events", tool: "list_issue_events", args: map[string]any{"project_id": projectID, "fingerprint": "fp-1"}},
		{name: "list_failed_requests_summary", tool: "list_failed_requests", args: map[string]any{"project_id": projectID}},
		{name: "list_failed_requests_samples", tool: "list_failed_requests", args: map[string]any{"project_id": projectID, "method": "GET", "url": "/api/orders"}},
		{name: "list_failed_resources_summary", tool: "list_failed_resources", args: map[string]any{"project_id": projectID}},
		{name: "list_failed_resources_samples", tool: "list_failed_resources", args: map[string]any{"project_id": projectID, "url": "https://cdn.example/a.png"}},
		{name: "run_funnel", tool: "run_funnel", args: map[string]any{"project_id": projectID, "environment": "production", "steps": funnelSteps}},
		{name: "search_issues", tool: "search_issues", args: map[string]any{"project_id": projectID}},
		{name: "get_issue", tool: "get_issue", args: map[string]any{"project_id": projectID, "fingerprint": "fp-1"}},
		{name: "get_journeys", tool: "get_journeys", args: map[string]any{"project_id": projectID}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			overArgs := make(map[string]any, len(tc.args)+2)
			for k, v := range tc.args {
				overArgs[k] = v
			}
			overArgs["from"] = exceeding7Day
			overArgs["to"] = to
			_, text, isError := call(t, session, tc.tool, overArgs)
			if !isError || !strings.Contains(text, "7 days") || !strings.Contains(text, "query_metrics") {
				t.Fatalf("%s >7d: isError=%v text=%q, want 7-day limit guidance mentioning query_metrics", tc.tool, isError, text)
			}

			okArgs := make(map[string]any, len(tc.args)+2)
			for k, v := range tc.args {
				okArgs[k] = v
			}
			okArgs["from"] = within7Days
			okArgs["to"] = to
			if _, text, isError := call(t, session, tc.tool, okArgs); isError {
				t.Fatalf("%s 7d: unexpected error %q", tc.tool, text)
			}
		})
	}
}

func TestQueryMetricsKeepsThirtyDayWindow(t *testing.T) {
	fixture := newFixture()
	session := fixture.client(t, fixture.token([]metadata.AccessTokenScope{metadata.ScopeRead}, nil))

	_, text, isError := call(t, session, "query_metrics", map[string]any{
		"project_id":  fixture.readable.String(),
		"environment": "production",
		"from":        "2026-11-09T00:00:00Z",
		"to":          "2026-12-09T00:00:00Z",
		"metrics":     []string{"traffic.pageViews"},
		"shape":       "series",
	})
	if isError {
		t.Fatalf("query_metrics 30d failed: %s", text)
	}
	if fixture.metrics.last.To.Sub(fixture.metrics.last.From) != 30*24*time.Hour {
		t.Fatalf("unexpected query_metrics window: %s..%s", fixture.metrics.last.From, fixture.metrics.last.To)
	}

	_, text, isError = call(t, session, "query_metrics", map[string]any{
		"project_id":  fixture.readable.String(),
		"environment": "production",
		"from":        "2026-11-08T00:00:00Z",
		"to":          "2026-12-09T00:00:00Z",
		"metrics":     []string{"traffic.pageViews"},
		"shape":       "series",
	})
	if !isError || !strings.Contains(text, "30 days") {
		t.Fatalf("query_metrics 31d: isError=%v text=%q, want 30 days error", isError, text)
	}
}

func TestResourceToolsPassFiltersAndKeepTheirWindows(t *testing.T) {
	fixture := newFixture()
	session := fixture.client(t, fixture.token([]metadata.AccessTokenScope{metadata.ScopeRead}, nil))
	projectID := fixture.readable.String()

	// Rollup-only, so the 30-day window of query_metrics applies.
	result, text, isError := call(t, session, "list_slow_resources", map[string]any{
		"project_id": projectID, "from": "2026-11-09T00:00:00Z", "to": "2026-12-09T00:00:00Z",
		"resource_type": "image", "country": "de", "search": "cdn",
	})
	if isError {
		t.Fatalf("list_slow_resources: %s", text)
	}
	calls := *fixture.resources
	if len(calls) != 2 || calls[0].Sort != "p95Duration" || calls[0].Country != "DE" || calls[0].Type != "image" || calls[0].Search != "cdn" ||
		calls[0].Limit != 20 || calls[1].Country != "" {
		t.Fatalf("calls=%+v", calls)
	}
	if result["country"] != "DE" || result["totalResources"] != float64(1) {
		t.Fatalf("result=%v", result)
	}
	if _, text, isError := call(t, session, "list_slow_resources", map[string]any{"project_id": projectID, "sort": "random"}); !isError {
		t.Fatalf("an unknown sort was accepted: %s", text)
	}

	*fixture.resources = nil
	result, text, isError = call(t, session, "list_failed_resources", map[string]any{
		"project_id": projectID, "url": "https://cdn.example/a.png", "resource_type": "image",
	})
	if isError {
		t.Fatalf("list_failed_resources: %s", text)
	}
	calls = *fixture.resources
	if len(calls) != 1 || calls[0].Sample != "failed" || calls[0].URL != "https://cdn.example/a.png" {
		t.Fatalf("calls=%+v", calls)
	}
	if loads, _ := result["failedLoads"].([]any); len(loads) != 1 {
		t.Fatalf("result=%v", result)
	}

	*fixture.resources = nil
	if _, text, isError := call(t, session, "list_failed_resources", map[string]any{"project_id": projectID}); isError {
		t.Fatalf("list_failed_resources summary: %s", text)
	}
	calls = *fixture.resources
	if len(calls) != 2 || calls[1].Sort != "failures" || !calls[1].OnlyFailed {
		t.Fatalf("calls=%+v", calls)
	}
}
