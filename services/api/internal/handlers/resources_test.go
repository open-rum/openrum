package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/query"
)

type fakeResourceQueries struct {
	filters query.ResourceFilters
	calls   int
}

func (queries *fakeResourceQueries) Overview(_ context.Context, filters query.ResourceFilters) (query.ResourceOverview, error) {
	queries.calls++
	queries.filters = filters
	return query.ResourceOverview{}, nil
}

func (queries *fakeResourceQueries) List(_ context.Context, filters query.ResourceFilters) (query.ResourceList, error) {
	queries.calls++
	queries.filters = filters
	return query.ResourceList{}, nil
}

func (queries *fakeResourceQueries) Samples(_ context.Context, filters query.ResourceFilters) (query.ResourceSamples, error) {
	queries.calls++
	queries.filters = filters
	if filters.URL == "" {
		return query.ResourceSamples{}, query.ErrInvalidResourceFilters
	}
	return query.ResourceSamples{}, nil
}

func resourceRequest(t *testing.T, queries *fakeResourceQueries, path string, extra url.Values) *httptest.ResponseRecorder {
	t.Helper()
	handler := NewResourceHandler(fakeOverviewProjects{}, queries, zerolog.Nop())
	router := httpx.NewRouter(zerolog.Nop())
	authenticated := httpx.RequireSession(connectionFixtureAuthenticator{principal: auth.Principal{UserID: uuid.New()}})
	router.Handle("GET /api/v1/projects/{projectId}/resources/overview", authenticated(http.HandlerFunc(handler.Overview)))
	router.Handle("GET /api/v1/projects/{projectId}/resources", authenticated(http.HandlerFunc(handler.List)))
	router.Handle("GET /api/v1/projects/{projectId}/resources/samples", authenticated(http.HandlerFunc(handler.Samples)))
	to := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	values := url.Values{"from": {to.Add(-time.Hour).Format(time.RFC3339)}, "to": {to.Format(time.RFC3339)}}
	for key, list := range extra {
		values[key] = list
	}
	request := httptest.NewRequestWithContext(context.Background(), http.MethodGet,
		"/api/v1/projects/"+uuid.NewString()+path+"?"+values.Encode(), nil)
	request.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	return response
}

func TestResourceListPassesFiltersAndRejectsBadOnes(t *testing.T) {
	queries := &fakeResourceQueries{}
	response := resourceRequest(t, queries, "/resources", url.Values{
		"environment": {"production"}, "resourceType": {"image"}, "search": {"cdn"}, "onlyFailed": {"true"},
		"sort": {"p95Duration"}, "limit": {"25"}, "offset": {"50"},
	})
	if response.Code != http.StatusOK || queries.calls != 1 {
		t.Fatalf("status=%d calls=%d body=%s", response.Code, queries.calls, response.Body)
	}
	got := queries.filters
	if got.Environment != "production" || got.Type != "image" || got.Search != "cdn" || !got.OnlyFailed ||
		got.Sort != "p95Duration" || got.Limit != 25 || got.Offset != 50 {
		t.Fatalf("filters=%+v", got)
	}
	for _, bad := range []url.Values{{"resourceType": {"xhr"}}, {"sort": {"bytes;"}}, {"limit": {"x"}}, {"limit": {"500"}}} {
		queries.calls = 0
		if response := resourceRequest(t, queries, "/resources", bad); response.Code != http.StatusBadRequest || queries.calls != 0 {
			t.Fatalf("%v: status=%d calls=%d", bad, response.Code, queries.calls)
		}
	}
}

func TestResourceSamplesNeedAResource(t *testing.T) {
	queries := &fakeResourceQueries{}
	if response := resourceRequest(t, queries, "/resources/samples", nil); response.Code != http.StatusBadRequest {
		t.Fatalf("status=%d", response.Code)
	}
	response := resourceRequest(t, queries, "/resources/samples", url.Values{"url": {"https://cdn.example.com/app.:hash.js"}, "sample": {"failed"}})
	if response.Code != http.StatusOK || queries.filters.Sample != "failed" {
		t.Fatalf("status=%d filters=%+v", response.Code, queries.filters)
	}
}

func TestResourceComparisonOnlyReturnsSummary(t *testing.T) {
	q := &fakeResourceQueries{}
	response := resourceRequest(t, q, "/resources/overview", url.Values{"view": {"comparison"}, "resourceType": {"script"}, "environment": {"production"}, "search": {"bundle"}})
	var body map[string]json.RawMessage
	if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &body) != nil || len(body) != 1 || body["summary"] == nil || !q.filters.SummaryOnly || q.filters.Type != "script" || q.filters.Environment != "production" || q.filters.Search != "bundle" {
		t.Fatalf("filters=%+v status=%d body=%s", q.filters, response.Code, response.Body)
	}
}
