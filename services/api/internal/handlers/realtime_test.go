package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/query"
	"openrum/internal/realtime"
)

type stubRealtimeQueries struct {
	summary    query.RealtimeSummary
	feed       query.RealtimeFeed
	location   query.RealtimeLocationDetail
	err        error
	lastFilter query.RealtimeFilters
}

func (s *stubRealtimeQueries) Summary(_ context.Context, filters query.RealtimeFilters) (query.RealtimeSummary, error) {
	s.lastFilter = filters
	return s.summary, s.err
}

func (s *stubRealtimeQueries) Feed(_ context.Context, filters query.RealtimeFilters) (query.RealtimeFeed, error) {
	s.lastFilter = filters
	return s.feed, s.err
}

func (s *stubRealtimeQueries) LocationDetail(_ context.Context, filters query.RealtimeLocationFilters) (query.RealtimeLocationDetail, error) {
	s.lastFilter = filters.RealtimeFilters
	return s.location, s.err
}

type stubRealtimeSubscriber struct {
	ch chan realtime.BatchSignal
}

func (s *stubRealtimeSubscriber) Subscribe(_ context.Context, _ uuid.UUID) (<-chan realtime.BatchSignal, func(), error) {
	return s.ch, func() {}, nil
}

type stubRealtimeProjects struct {
	access metadata.ProjectAccess
	err    error
}

func (s stubRealtimeProjects) GetForUser(_ context.Context, _, _ uuid.UUID) (metadata.ProjectAccess, error) {
	return s.access, s.err
}

func TestRealtimeHandlerSummaryAndFeed(t *testing.T) {
	projectID := uuid.New()
	queries := &stubRealtimeQueries{
		summary: query.RealtimeSummary{
			OnlineSessions:  42,
			ActiveSessions:  120,
			RecentErrors:    3,
			IntervalSeconds: 60,
			Points:          []query.RealtimeGeoPoint{{ID: "CN::31.23:121.47", Country: "CN", Latitude: 31.23, Longitude: 121.47, Sessions: 42}},
		},
		feed: query.RealtimeFeed{
			Items: []query.RealtimeFeedItem{{ID: "evt-1", EventType: "page_view", Country: "CN", Route: "/checkout"}},
		},
	}
	handler := NewRealtimeHandler(stubRealtimeProjects{access: metadata.ProjectAccess{Project: metadata.Project{ID: projectID}}}, queries, nil, zerolog.Nop())

	router := http.NewServeMux()
	authMW := httpx.RequireSession(connectionFixtureAuthenticator{principal: auth.Principal{UserID: uuid.New()}})
	router.Handle("GET /api/v1/projects/{projectId}/realtime/summary", authMW(http.HandlerFunc(handler.Summary)))
	router.Handle("GET /api/v1/projects/{projectId}/realtime/feed", authMW(http.HandlerFunc(handler.Feed)))

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet,
		"/api/v1/projects/"+projectID.String()+"/realtime/summary?environment=production&country=cn", nil)
	req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("summary status = %d, want 200; body=%s", rec.Code, rec.Body.String())
	}
	var gotSummary query.RealtimeSummary
	if err := json.Unmarshal(rec.Body.Bytes(), &gotSummary); err != nil {
		t.Fatal(err)
	}
	if gotSummary.OnlineSessions != 42 || queries.lastFilter.Country != "CN" || queries.lastFilter.Environment != "production" {
		t.Fatalf("unexpected summary=%+v filter=%+v", gotSummary, queries.lastFilter)
	}

	badReq := httptest.NewRequestWithContext(context.Background(), http.MethodGet,
		"/api/v1/projects/"+projectID.String()+"/realtime/feed?eventTypes=resource", nil)
	badReq.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	badRec := httptest.NewRecorder()
	router.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for disallowed event type, got %d", badRec.Code)
	}
}

func TestRealtimeHandlerStreamEmitsReadyAndBatchEvents(t *testing.T) {
	projectID := uuid.New()
	ch := make(chan realtime.BatchSignal, 1)
	ch <- realtime.BatchSignal{Count: 7, HasError: true, At: time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)}
	close(ch)

	handler := NewRealtimeHandler(
		stubRealtimeProjects{access: metadata.ProjectAccess{Project: metadata.Project{ID: projectID}}},
		&stubRealtimeQueries{},
		&stubRealtimeSubscriber{ch: ch},
		zerolog.Nop(),
	)

	router := http.NewServeMux()
	authMW := httpx.RequireSession(connectionFixtureAuthenticator{principal: auth.Principal{UserID: uuid.New()}})
	router.Handle("GET /api/v1/projects/{projectId}/realtime/stream", authMW(http.HandlerFunc(handler.Stream)))

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet,
		"/api/v1/projects/"+projectID.String()+"/realtime/stream", nil)
	req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("stream status = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("unexpected Content-Type: %q", ct)
	}
	body := rec.Body.String()
	if !strings.Contains(body, "event: ready") || !strings.Contains(body, "event: batch") || !strings.Contains(body, `"hasError":true`) {
		t.Fatalf("unexpected SSE stream body:\n%s", body)
	}
}
