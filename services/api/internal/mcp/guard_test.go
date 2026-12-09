package mcp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/httpx"
	"openrum/internal/metadata"
)

func tokenRequest(tokenID uuid.UUID) *http.Request {
	request := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/mcp", nil)
	return request.WithContext(httpx.WithAccessToken(request.Context(), metadata.AccessTokenPrincipal{
		TokenID: tokenID,
		UserID:  uuid.New(),
		Scopes:  []metadata.AccessTokenScope{metadata.ScopeRead},
	}))
}

func decodeErrorEnvelope(t *testing.T, response *httptest.ResponseRecorder) httpx.ErrorEnvelope {
	t.Helper()
	var envelope httpx.ErrorEnvelope
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode error envelope %q: %v", response.Body.String(), err)
	}
	return envelope
}

func TestGuardRateLimitPerTokenIsolationAndRecovery(t *testing.T) {
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	guard := NewGuard(GuardOptions{
		RateLimitPerMinute: 2,
		MaxConcurrency:     0,
		Now:                func() time.Time { return now },
	})
	handler := guard.Middleware(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(http.StatusNoContent)
	}))

	tokenA := uuid.New()
	tokenB := uuid.New()

	for i := 0; i < 2; i++ {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, tokenRequest(tokenA))
		if response.Code != http.StatusNoContent {
			t.Fatalf("request %d for tokenA: status=%d", i+1, response.Code)
		}
	}

	// Third request within the same instant exceeds tokenA's 2 req/min budget.
	limited := httptest.NewRecorder()
	handler.ServeHTTP(limited, tokenRequest(tokenA))
	if limited.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 for tokenA, got %d body=%s", limited.Code, limited.Body.String())
	}
	retryAfter, err := strconv.Atoi(limited.Header().Get("Retry-After"))
	if err != nil || retryAfter < 1 {
		t.Fatalf("Retry-After=%q err=%v, want positive integer", limited.Header().Get("Retry-After"), err)
	}
	envelope := decodeErrorEnvelope(t, limited)
	if envelope.Error.Code != "RATE_LIMITED" || !strings.Contains(strings.ToLower(envelope.Error.Message), "slow down") {
		t.Fatalf("unexpected error envelope: %+v", envelope)
	}

	// A different token has its own independent budget.
	other := httptest.NewRecorder()
	handler.ServeHTTP(other, tokenRequest(tokenB))
	if other.Code != http.StatusNoContent {
		t.Fatalf("tokenB should not be affected by tokenA: status=%d", other.Code)
	}

	// Advancing time by 30 seconds refills 1 token (2 req / 60s).
	now = now.Add(30 * time.Second)
	recovered := httptest.NewRecorder()
	handler.ServeHTTP(recovered, tokenRequest(tokenA))
	if recovered.Code != http.StatusNoContent {
		t.Fatalf("tokenA should recover after refill: status=%d body=%s", recovered.Code, recovered.Body.String())
	}
}

func TestGuardRateLimitCleanupEvictsStaleTokens(t *testing.T) {
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	guard := NewGuard(GuardOptions{
		RateLimitPerMinute: 60,
		MaxConcurrency:     4,
		StaleTTL:           5 * time.Minute,
		CleanupInterval:    time.Minute,
		Now:                func() time.Time { return now },
	})
	handler := guard.Middleware(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(http.StatusNoContent)
	}))

	staleToken := uuid.New()
	freshToken := uuid.New()

	handler.ServeHTTP(httptest.NewRecorder(), tokenRequest(staleToken))
	if got := guard.trackedTokens(); got != 1 {
		t.Fatalf("trackedTokens=%d, want 1", got)
	}

	// Advance past StaleTTL and CleanupInterval; a new request triggers eviction of staleToken.
	now = now.Add(6 * time.Minute)
	handler.ServeHTTP(httptest.NewRecorder(), tokenRequest(freshToken))
	if got := guard.trackedTokens(); got != 1 {
		t.Fatalf("trackedTokens=%d after eviction, want 1", got)
	}
}

func TestGuardConcurrencyLimitIsolationAndRelease(t *testing.T) {
	guard := NewGuard(GuardOptions{
		RateLimitPerMinute: 60,
		MaxConcurrency:     2,
	})

	started := make(chan struct{}, 2)
	release := make(chan struct{})
	handler := guard.Middleware(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		started <- struct{}{}
		<-release
		writer.WriteHeader(http.StatusNoContent)
	}))

	tokenA := uuid.New()
	tokenB := uuid.New()

	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, tokenRequest(tokenA))
			if response.Code != http.StatusNoContent {
				t.Errorf("in-flight request status=%d", response.Code)
			}
		}()
	}

	// Wait until both slots for tokenA are occupied.
	<-started
	<-started

	// Third concurrent request for tokenA is rejected immediately with 429.
	rejected := httptest.NewRecorder()
	handler.ServeHTTP(rejected, tokenRequest(tokenA))
	if rejected.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 when concurrency full, got %d", rejected.Code)
	}
	if rejected.Header().Get("Retry-After") == "" {
		t.Fatal("expected Retry-After header on concurrency rejection")
	}
	envelope := decodeErrorEnvelope(t, rejected)
	if envelope.Error.Code != "CONCURRENCY_LIMITED" {
		t.Fatalf("error code=%q, want CONCURRENCY_LIMITED", envelope.Error.Code)
	}

	// Another token can still execute concurrently.
	otherDone := make(chan int, 1)
	go func() {
		otherHandler := guard.Middleware(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
			writer.WriteHeader(http.StatusNoContent)
		}))
		response := httptest.NewRecorder()
		otherHandler.ServeHTTP(response, tokenRequest(tokenB))
		otherDone <- response.Code
	}()
	if code := <-otherDone; code != http.StatusNoContent {
		t.Fatalf("tokenB status=%d, want 204", code)
	}

	// Release in-flight requests and verify tokenA can make requests again.
	close(release)
	wg.Wait()

	afterRelease := httptest.NewRecorder()
	guard.Middleware(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(http.StatusNoContent)
	})).ServeHTTP(afterRelease, tokenRequest(tokenA))
	if afterRelease.Code != http.StatusNoContent {
		t.Fatalf("tokenA should recover after in-flight requests finish, got %d", afterRelease.Code)
	}
}

func TestGuardConcurrencyReleasesSlotOnPanic(t *testing.T) {
	guard := NewGuard(GuardOptions{
		RateLimitPerMinute: 0,
		MaxConcurrency:     1,
	})
	tokenID := uuid.New()

	panicking := guard.Middleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("boom")
	}))
	func() {
		defer func() { _ = recover() }()
		panicking.ServeHTTP(httptest.NewRecorder(), tokenRequest(tokenID))
	}()

	// Slot must be released after panic so the next request succeeds.
	okResponse := httptest.NewRecorder()
	guard.Middleware(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(http.StatusNoContent)
	})).ServeHTTP(okResponse, tokenRequest(tokenID))
	if okResponse.Code != http.StatusNoContent {
		t.Fatalf("slot leaked after panic: status=%d", okResponse.Code)
	}
}

func TestGuardDisabledWhenZero(t *testing.T) {
	guard := NewGuard(GuardOptions{
		RateLimitPerMinute: 0,
		MaxConcurrency:     0,
	})
	handler := guard.Middleware(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(http.StatusNoContent)
	}))
	tokenID := uuid.New()
	for i := 0; i < 10; i++ {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, tokenRequest(tokenID))
		if response.Code != http.StatusNoContent {
			t.Fatalf("disabled guard rejected request %d with status %d", i+1, response.Code)
		}
	}
}
