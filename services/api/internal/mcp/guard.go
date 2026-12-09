package mcp

import (
	"net/http"
	"sync"

	"github.com/google/uuid"

	"openrum/internal/httpx"
)

// DefaultMaxConcurrency is the default per-token in-flight request limit for POST /mcp.
const DefaultMaxConcurrency = 4

// ConcurrencyGuard caps simultaneous in-flight POST /mcp requests per personal
// access token without affecting Console API routes. A non-positive limit disables it.
type ConcurrencyGuard struct {
	maxConcurrency int

	mu       sync.Mutex
	inFlight map[uuid.UUID]int
}

// NewConcurrencyGuard builds a per-token in-flight concurrency limiter.
func NewConcurrencyGuard(maxConcurrency int) *ConcurrencyGuard {
	return &ConcurrencyGuard{
		maxConcurrency: maxConcurrency,
		inFlight:       make(map[uuid.UUID]int),
	}
}

// Middleware wraps an MCP HTTP handler (placed inside httpx.RequireAccessToken)
// and rejects requests that exceed the token's concurrency limit with HTTP 429.
func (guard *ConcurrencyGuard) Middleware(next http.Handler) http.Handler {
	if guard == nil || guard.maxConcurrency <= 0 {
		return next
	}
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		principal, ok := httpx.AccessTokenFromContext(request.Context())
		if !ok {
			next.ServeHTTP(writer, request)
			return
		}
		if !guard.acquire(principal.TokenID) {
			writer.Header().Set("Retry-After", "1")
			httpx.WriteError(writer, request, http.StatusTooManyRequests, "CONCURRENCY_LIMITED",
				"Too many concurrent MCP requests for this access token; wait for in-flight requests to complete and retry.")
			return
		}
		defer guard.release(principal.TokenID)
		next.ServeHTTP(writer, request)
	})
}

func (guard *ConcurrencyGuard) acquire(tokenID uuid.UUID) bool {
	guard.mu.Lock()
	defer guard.mu.Unlock()

	if guard.inFlight[tokenID] >= guard.maxConcurrency {
		return false
	}
	guard.inFlight[tokenID]++
	return true
}

func (guard *ConcurrencyGuard) release(tokenID uuid.UUID) {
	guard.mu.Lock()
	defer guard.mu.Unlock()

	count := guard.inFlight[tokenID]
	if count <= 1 {
		delete(guard.inFlight, tokenID)
		return
	}
	guard.inFlight[tokenID] = count - 1
}

func (guard *ConcurrencyGuard) trackedTokens() int {
	guard.mu.Lock()
	defer guard.mu.Unlock()
	return len(guard.inFlight)
}
