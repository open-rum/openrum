package handlers

import (
	"context"
	"errors"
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

type stubFilterStats struct {
	project uuid.UUID
	window  time.Duration
	err     error
}

func (stub *stubFilterStats) Get(_ context.Context, id uuid.UUID, from, to time.Time) (query.FilterStats, error) {
	stub.project, stub.window = id, to.Sub(from)
	return query.FilterStats{}, stub.err
}

func TestProjectFilterStatsRequiresAccessAndBoundsWindow(t *testing.T) {
	for _, tc := range []struct {
		window              string
		accessErr, queryErr error
		status              int
		duration            time.Duration
	}{
		{"", nil, nil, 200, 24 * time.Hour},
		{"7d", nil, nil, 200, 7 * 24 * time.Hour},
		{"30d", nil, nil, 400, 0},
		{"7d", metadata.ErrForbidden, nil, 403, 0},
		{"24h", nil, errors.New("unavailable"), 503, 24 * time.Hour},
	} {
		projectID := uuid.New()
		stats := &stubFilterStats{err: tc.queryErr}
		handler := NewProjectFilterHandler(fakeOverviewProjects{err: tc.accessErr}, nil, stats, zerolog.Nop())
		router := httpx.NewRouter(zerolog.Nop())
		authenticated := httpx.RequireSession(connectionFixtureAuthenticator{principal: auth.Principal{UserID: uuid.New()}})
		router.Handle("GET /api/v1/projects/{projectId}/filters/stats", authenticated(http.HandlerFunc(handler.Stats)))
		request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/projects/"+projectID.String()+"/filters/stats?window="+tc.window, nil)
		request.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Code != tc.status || stats.window != tc.duration || (tc.duration > 0 && stats.project != projectID) {
			t.Errorf("%+v: status %d, stats %+v", tc, response.Code, stats)
		}
	}
}
