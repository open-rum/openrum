package handlers

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/query"
)

type reportFixture struct {
	fakeBehaviorQueries
	run func(context.Context) error
}

func (f *reportFixture) EventReport(ctx context.Context, _ query.BehaviorFilters, _ query.EventReportOptions) (query.EventReport, error) {
	return query.EventReport{}, f.run(ctx)
}

func (f *reportFixture) ReportCatalog(ctx context.Context, _ query.BehaviorFilters) (any, error) {
	return []string{}, f.run(ctx)
}

func requestReport(ctx context.Context, h *AnalyticsHandler, id uuid.UUID, env, body string) *httptest.ResponseRecorder {
	method := http.MethodPost
	if body == "" {
		method = http.MethodGet
	}
	req := httptest.NewRequestWithContext(ctx, method, "/report?eventKind=custom&eventName=payment_success&from=2026-10-01T00:00:00Z&to=2026-10-08T00:00:00Z&environment="+env, strings.NewReader(body))
	req.SetPathValue("projectId", id.String())
	req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	w := httptest.NewRecorder()
	httpx.RequireSession(connectionFixtureAuthenticator{principal: auth.Principal{UserID: uuid.New()}})(http.HandlerFunc(h.Report)).ServeHTTP(w, req)
	return w
}

func TestReportSharesOnlyAuthorizedIdenticalReads(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		var calls atomic.Int32
		unblock := make(chan struct{})
		h := NewAnalyticsHandler(fakeOverviewProjects{}, &reportFixture{run: func(ctx context.Context) error {
			calls.Add(1)
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-unblock:
				return nil
			}
		}}, zerolog.Nop())
		p := uuid.New()
		const body = `{"rank":"country","filters":{"browser":"Chrome","country":"US"}}`
		first := make(chan *httptest.ResponseRecorder, 1)
		go func() { first <- requestReport(ctx, h, p, "prod", body) }()
		synctest.Wait()
		h.projects = fakeOverviewProjects{err: metadata.ErrForbidden}
		if w := requestReport(t.Context(), h, p, "prod", body); w.Code != 403 {
			t.Fatalf("unauthorized reader: %d", w.Code)
		}
		h.projects = fakeOverviewProjects{}
		results := make(chan *httptest.ResponseRecorder, 5)
		for _, r := range []struct {
			id        uuid.UUID
			env, body string
		}{
			{p, "prod", `{"filters":{"country":"US","browser":"Chrome"},"rank":"country","measures":[]}`},
			{p, "test", body}, {uuid.New(), "prod", body}, {p, "prod", ""}, {p, "prod", ""},
		} {
			go func() { results <- requestReport(t.Context(), h, r.id, r.env, r.body) }()
		}
		synctest.Wait()
		cancel()
		synctest.Wait()
		if len(first) != 1 || len(results) != 0 || calls.Load() != 4 {
			t.Fatalf("first=%d results=%d queries=%d", len(first), len(results), calls.Load())
		}
		close(unblock)
		for range 5 {
			if w := <-results; w.Code != 200 {
				t.Fatalf("status %d %s", w.Code, w.Body)
			}
		}
		if w := requestReport(t.Context(), h, p, "prod", body); w.Code != 200 || calls.Load() != 5 {
			t.Fatal("completed result was cached")
		}
	})
}

func TestReportAdmissionAndCancellation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var g reportGate
		p, q := uuid.New(), uuid.New()
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		block := func(ctx context.Context) (any, error) { <-ctx.Done(); return nil, ctx.Err() }
		instant := func(context.Context) (any, error) { return nil, nil }
		waitForCancel := func(key string, project uuid.UUID) {
			if _, err := g.do(ctx, key, project, true, block); !errors.Is(err, context.Canceled) {
				t.Errorf("expected cancellation for %s, got %v", key, err)
			}
		}
		for i, id := range []uuid.UUID{p, p, q, q} {
			go waitForCancel(fmt.Sprint(i), id)
			synctest.Wait()
			if i == 1 {
				if _, err := g.do(t.Context(), "same", p, true, instant); !errors.Is(err, errReportBusy) {
					t.Fatalf("project cap: %v", err)
				}
				if _, err := g.do(t.Context(), "rollup", p, false, instant); err != nil {
					t.Fatal(err)
				}
			}
		}
		if _, err := g.do(t.Context(), "other", uuid.New(), true, instant); !errors.Is(err, errReportBusy) {
			t.Fatalf("global cap: %v", err)
		}
		for i := range rawReportQueueLimit {
			go waitForCancel(fmt.Sprint("waiting", i), q)
		}
		synctest.Wait()
		start := time.Now()
		if _, err := g.do(ctx, "overflow", p, true, instant); !errors.Is(err, errReportBusy) || time.Since(start) != 0 {
			t.Fatalf("full queue: %v", err)
		}
		cancel()
		synctest.Wait()
		if g.running != 0 || g.waiting != 0 || len(g.calls) != 0 || len(g.projects) != 0 {
			t.Fatal("canceled readers leaked slots")
		}
		failure := errors.New("failed")
		for i := range 6 {
			go func() {
				_, err := g.do(t.Context(), fmt.Sprint(i), p, true, func(context.Context) (any, error) {
					time.Sleep(100 * time.Millisecond)
					return nil, failure
				})
				if !errors.Is(err, failure) {
					t.Errorf("expected query failure, got %v", err)
				}
			}()
		}
		time.Sleep(350 * time.Millisecond)
		synctest.Wait()
		if g.running != 0 || g.waiting != 0 || len(g.calls) != 0 {
			t.Fatal("burst did not drain")
		}
	})
}

func TestReportBurstMergesBeforeAdmission(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var calls atomic.Int32
		unblock := make(chan struct{})
		h := NewAnalyticsHandler(fakeOverviewProjects{}, &reportFixture{run: func(ctx context.Context) error {
			calls.Add(1)
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-unblock:
				return nil
			}
		}}, zerolog.Nop())
		p := uuid.New()
		const n = 32
		results := make(chan *httptest.ResponseRecorder, n)
		for i := range n {
			body := `{"rank":"country","groups":["country","device"]}`
			if i%2 == 0 {
				body = `{"rank":"country","groups":["device","country"]}`
			}
			go func() { results <- requestReport(t.Context(), h, p, "prod", body) }()
		}
		synctest.Wait()
		if calls.Load() != 2 || h.reports.waiting != 0 {
			t.Fatal("expected two distinct active queries and no queued readers")
		}
		w := requestReport(t.Context(), h, p, "prod", `{"rank":"country","groups":["browser","device"]}`)
		if w.Code != 429 || w.Header().Get("Retry-After") == "" || decodeError(t, w).Error.Code != "QUERY_BUSY" {
			t.Fatalf("overload: %d %s", w.Code, w.Body)
		}
		close(unblock)
		for range n {
			if r := <-results; r.Code != 200 {
				t.Fatalf("merged request: %d", r.Code)
			}
		}
		if calls.Load() != 2 {
			t.Fatalf("extra queries: %d", calls.Load())
		}
	})
}

func TestReportHTTPBudget(t *testing.T) {
	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{errReportBusy, 429, "QUERY_BUSY"}, {&clickhouse.Exception{Code: 202}, 429, "QUERY_BUSY"},
		{query.ErrInvalidBehaviorFilters, 400, "VALIDATION_ERROR"},
		{query.ErrBehaviorCardinalityExceeded, 422, "QUERY_TOO_EXPENSIVE"},
		{context.DeadlineExceeded, 422, "QUERY_TOO_EXPENSIVE"},
		{&clickhouse.Exception{Code: 60}, 503, "QUERY_UNAVAILABLE"},
	} {
		checkReportError(t, tc.err, tc.status, tc.code)
	}
	for _, code := range []int32{158, 159, 241, 307, 396} {
		checkReportError(t, fmt.Errorf("wrapped: %w", &clickhouse.Exception{Code: code, Message: "private"}), 422, "QUERY_TOO_EXPENSIVE")
	}
}

func checkReportError(t *testing.T, err error, status int, code string) {
	t.Helper()
	h := NewAnalyticsHandler(fakeOverviewProjects{}, &reportFixture{run: func(context.Context) error { return err }}, zerolog.Nop())
	w := requestReport(t.Context(), h, uuid.New(), "prod", `{"rank":"country"}`)
	if w.Code != status || decodeError(t, w).Error.Code != code || strings.Contains(w.Body.String(), "private") || (w.Header().Get("Retry-After") != "") != (status == 429) {
		t.Fatalf("err=%v status=%d body=%s", err, w.Code, w.Body)
	}
}
