package mcp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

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

func TestConcurrencyGuardLimitIsolationAndRelease(t *testing.T) {
	guard := NewConcurrencyGuard(2)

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

	// Release in-flight requests and verify slots are released and map entries cleaned up.
	close(release)
	wg.Wait()
	if got := guard.trackedTokens(); got != 0 {
		t.Fatalf("trackedTokens=%d after completion, want 0", got)
	}

	afterRelease := httptest.NewRecorder()
	guard.Middleware(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(http.StatusNoContent)
	})).ServeHTTP(afterRelease, tokenRequest(tokenA))
	if afterRelease.Code != http.StatusNoContent {
		t.Fatalf("tokenA should recover after in-flight requests finish, got %d", afterRelease.Code)
	}
}

func TestConcurrencyGuardReleasesSlotOnPanic(t *testing.T) {
	guard := NewConcurrencyGuard(1)
	tokenID := uuid.New()

	panicking := guard.Middleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("boom")
	}))
	func() {
		defer func() { _ = recover() }()
		panicking.ServeHTTP(httptest.NewRecorder(), tokenRequest(tokenID))
	}()

	if got := guard.trackedTokens(); got != 0 {
		t.Fatalf("trackedTokens=%d after panic, want 0", got)
	}

	okResponse := httptest.NewRecorder()
	guard.Middleware(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(http.StatusNoContent)
	})).ServeHTTP(okResponse, tokenRequest(tokenID))
	if okResponse.Code != http.StatusNoContent {
		t.Fatalf("slot leaked after panic: status=%d", okResponse.Code)
	}
}

func TestConcurrencyGuardDisabledWhenZero(t *testing.T) {
	guard := NewConcurrencyGuard(0)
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
