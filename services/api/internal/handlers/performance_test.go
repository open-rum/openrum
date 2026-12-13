package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/query"
)

type fakePerformanceQueries struct {
	filters query.PerformanceFilters
}

func (fake *fakePerformanceQueries) Get(_ context.Context, filters query.PerformanceFilters) (query.PerformanceResult, error) {
	fake.filters = filters
	return query.PerformanceResult{From: filters.From, To: filters.To, Routes: []query.RoutePerformance{}, Trend: []query.PerformanceTrendPoint{}}, nil
}

func TestPerformanceHandlerValidatesAndReturnsBoundedResult(t *testing.T) {
	userID, projectID := uuid.New(), uuid.New()
	queries := &fakePerformanceQueries{}
	handler := NewPerformanceHandler(fakeOverviewProjects{access: metadata.ProjectAccess{Role: metadata.RoleViewer}}, queries, zerolog.Nop())
	router := httpx.NewRouter(zerolog.Nop())
	authenticated := httpx.RequireSession(connectionFixtureAuthenticator{principal: auth.Principal{UserID: userID}})
	router.Handle("GET /api/v1/projects/{projectId}/performance", authenticated(http.HandlerFunc(handler.Get)))
	from := time.Date(2026, 9, 3, 0, 0, 0, 0, time.UTC)
	url := "/api/v1/projects/" + projectID.String() + "/performance?from=" + from.Format(time.RFC3339Nano) + "&to=" + from.Add(time.Hour).Format(time.RFC3339Nano) + "&metric=inp&route=%2Fcheckout&percentile=p99&country=cn&deviceType=mobile&browser=Safari"
	request := httptest.NewRequestWithContext(context.Background(), http.MethodGet, url, nil)
	request.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusOK || queries.filters.Metric != "INP" || queries.filters.Route != "/checkout" {
		t.Fatalf("status=%d filters=%+v body=%s", response.Code, queries.filters, response.Body.String())
	}
	if queries.filters.Country != "CN" || queries.filters.DeviceType != "mobile" || queries.filters.Browser != "Safari" || queries.filters.Percentile != "p99" {
		t.Fatalf("dimensions not forwarded: %+v", queries.filters)
	}

	for view, want := range map[string]int{"comparison": 200, "console": 200, "routes": 400, "invalid": 400} {
		req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, url+"&view="+view, nil)
		req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want || (want == 200 && queries.filters.View != view) {
			t.Fatalf("view=%s code=%d filters=%+v", view, rec.Code, queries.filters)
		}
	}

	request = httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/projects/"+projectID.String()+"/performance?from=bad&to=bad", nil)
	request.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	response = httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("invalid status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestPerformanceRoutePageParams(t *testing.T) {
	project := uuid.New()
	parse := func(params string) (query.PerformanceFilters, error) {
		req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/?from=2026-09-03T00:00:00Z&to=2026-09-03T01:00:00Z&"+params, nil)
		return parsePerformanceFilters(req, project)
	}
	filters, err := parse("view=routes&routeOffset=20&routeSearch=%2Fcart&routeSort=pv&routeDirection=asc&routeRating=poor")
	want := query.PerformanceRoutePage{Offset: 20, Search: "/cart", Sort: "pv", Direction: "asc", Rating: "poor"}
	if err != nil || filters.RoutePage == nil || *filters.RoutePage != want {
		t.Fatalf("page=%+v err=%v", filters.RoutePage, err)
	}
	for _, params := range []string{"routeOffset=-1", "routeOffset=4294967296", "routeOffset=0&routeSort=other", "routeOffset=0&routeRating=bad", "routeOffset=0&routeDirection=sideways", "routeOffset=0&routeSearch=%00"} {
		if _, err := parse("view=routes&" + params); err == nil {
			t.Errorf("accepted %s", params)
		}
	}
}
