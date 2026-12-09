package mcp

import (
	"math"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/google/uuid"

	"openrum/internal/httpx"
)

const (
	// DefaultRateLimitPerMinute is the default per-token request budget for POST /mcp.
	DefaultRateLimitPerMinute = 60
	// DefaultMaxConcurrency is the default per-token in-flight request limit for POST /mcp.
	DefaultMaxConcurrency = 4

	defaultGuardStaleTTL        = 10 * time.Minute
	defaultGuardCleanupInterval = time.Minute
)

// GuardOptions configures per-token rate and concurrency limits for POST /mcp.
// Setting RateLimitPerMinute or MaxConcurrency to zero (or negative) disables
// that specific guard.
type GuardOptions struct {
	RateLimitPerMinute int
	MaxConcurrency     int
	StaleTTL           time.Duration
	CleanupInterval    time.Duration
	Now                func() time.Time
}

type guardRejectReason uint8

const (
	guardAllowed guardRejectReason = iota
	guardRateLimited
	guardConcurrencyLimited
)

type tokenState struct {
	tokens     float64
	lastRefill time.Time
	lastSeen   time.Time
	inFlight   int
}

// Guard enforces per-personal-access-token rate limits and maximum in-flight
// concurrency on POST /mcp without affecting Console API routes.
type Guard struct {
	rateLimitPerMinute int
	maxConcurrency     int
	staleTTL           time.Duration
	cleanupInterval    time.Duration
	now                func() time.Time

	mu          sync.Mutex
	tokens      map[uuid.UUID]*tokenState
	lastCleanup time.Time
}

// NewGuard builds an MCP request guard with the given limits.
func NewGuard(options GuardOptions) *Guard {
	now := options.Now
	if now == nil {
		now = time.Now
	}
	staleTTL := options.StaleTTL
	if staleTTL <= 0 {
		staleTTL = defaultGuardStaleTTL
	}
	cleanupInterval := options.CleanupInterval
	if cleanupInterval <= 0 {
		cleanupInterval = defaultGuardCleanupInterval
	}
	return &Guard{
		rateLimitPerMinute: options.RateLimitPerMinute,
		maxConcurrency:     options.MaxConcurrency,
		staleTTL:           staleTTL,
		cleanupInterval:    cleanupInterval,
		now:                now,
		tokens:             make(map[uuid.UUID]*tokenState),
		lastCleanup:        now().UTC(),
	}
}

// Middleware wraps an MCP HTTP handler (placed inside httpx.RequireAccessToken)
// and rejects over-limit or over-concurrency requests with HTTP 429.
func (guard *Guard) Middleware(next http.Handler) http.Handler {
	if guard == nil || (guard.rateLimitPerMinute <= 0 && guard.maxConcurrency <= 0) {
		return next
	}
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		principal, ok := httpx.AccessTokenFromContext(request.Context())
		if !ok {
			next.ServeHTTP(writer, request)
			return
		}
		reason, retryAfter := guard.acquire(principal.TokenID)
		switch reason {
		case guardRateLimited:
			writer.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			httpx.WriteError(writer, request, http.StatusTooManyRequests, "RATE_LIMITED",
				"Too many MCP requests for this access token; slow down and retry after the Retry-After interval.")
			return
		case guardConcurrencyLimited:
			writer.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			httpx.WriteError(writer, request, http.StatusTooManyRequests, "CONCURRENCY_LIMITED",
				"Too many concurrent MCP requests for this access token; wait for in-flight requests to complete and retry.")
			return
		}
		if guard.maxConcurrency > 0 {
			defer guard.release(principal.TokenID)
		}
		next.ServeHTTP(writer, request)
	})
}

func (guard *Guard) acquire(tokenID uuid.UUID) (guardRejectReason, int) {
	guard.mu.Lock()
	defer guard.mu.Unlock()

	now := guard.now().UTC()
	if now.Sub(guard.lastCleanup) >= guard.cleanupInterval {
		guard.cleanupLocked(now)
	}

	state, exists := guard.tokens[tokenID]
	if !exists {
		state = &tokenState{
			tokens:     float64(guard.rateLimitPerMinute),
			lastRefill: now,
			lastSeen:   now,
		}
		guard.tokens[tokenID] = state
	}
	state.lastSeen = now

	if guard.rateLimitPerMinute > 0 {
		refillPerSecond := float64(guard.rateLimitPerMinute) / 60.0
		if elapsed := now.Sub(state.lastRefill).Seconds(); elapsed > 0 {
			state.tokens = math.Min(float64(guard.rateLimitPerMinute), state.tokens+elapsed*refillPerSecond)
			state.lastRefill = now
		}
		if state.tokens < 1.0 {
			retryAfter := max(1, int(math.Ceil((1.0-state.tokens)/refillPerSecond)))
			return guardRateLimited, retryAfter
		}
	}

	if guard.maxConcurrency > 0 && state.inFlight >= guard.maxConcurrency {
		return guardConcurrencyLimited, 1
	}

	if guard.rateLimitPerMinute > 0 {
		state.tokens -= 1.0
	}
	if guard.maxConcurrency > 0 {
		state.inFlight++
	}
	return guardAllowed, 0
}

func (guard *Guard) release(tokenID uuid.UUID) {
	guard.mu.Lock()
	defer guard.mu.Unlock()

	state, exists := guard.tokens[tokenID]
	if !exists {
		return
	}
	if state.inFlight > 0 {
		state.inFlight--
	}
	state.lastSeen = guard.now().UTC()
	if guard.rateLimitPerMinute <= 0 && state.inFlight == 0 {
		delete(guard.tokens, tokenID)
	}
}

func (guard *Guard) cleanupLocked(now time.Time) {
	for id, state := range guard.tokens {
		if state.inFlight == 0 && now.Sub(state.lastSeen) >= guard.staleTTL {
			delete(guard.tokens, id)
		}
	}
	guard.lastCleanup = now
}

func (guard *Guard) trackedTokens() int {
	guard.mu.Lock()
	defer guard.mu.Unlock()
	return len(guard.tokens)
}
