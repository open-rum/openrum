package auth

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"openrum/internal/metadata"
)

func TestRedisTokenLimiterEnforcesLimitIsolatesTokensAndResetsEachMinute(t *testing.T) {
	now := time.Date(2026, 12, 9, 10, 0, 15, 0, time.UTC)
	counts := map[string]int64{}

	limiter := NewRedisTokenLimiterWithLimit(nil, 2)
	limiter.now = func() time.Time { return now }
	limiter.increment = func(_ context.Context, key string, ttl time.Duration) (int64, error) {
		if ttl != 2*time.Minute {
			t.Fatalf("ttl=%s, want 2m", ttl)
		}
		counts[key]++
		return counts[key], nil
	}

	tokenA := metadata.AccessTokenPrincipal{TokenID: uuid.New()}
	tokenB := metadata.AccessTokenPrincipal{TokenID: uuid.New()}
	ctx := context.Background()

	if !limiter.Allow(ctx, tokenA) || !limiter.Allow(ctx, tokenA) {
		t.Fatal("first two requests for tokenA should be allowed")
	}
	if limiter.Allow(ctx, tokenA) {
		t.Fatal("third request for tokenA in same minute should be rejected")
	}
	if !limiter.Allow(ctx, tokenB) {
		t.Fatal("tokenB should have an independent budget")
	}

	// Next minute window resets tokenA's count.
	now = now.Add(time.Minute)
	if !limiter.Allow(ctx, tokenA) {
		t.Fatal("tokenA should be allowed again in the next minute window")
	}
}

func TestRedisTokenLimiterDisabledWhenLimitZeroOrNegative(t *testing.T) {
	called := false
	limiter := NewRedisTokenLimiterWithLimit(nil, 0)
	limiter.increment = func(context.Context, string, time.Duration) (int64, error) {
		called = true
		return 1, nil
	}
	principal := metadata.AccessTokenPrincipal{TokenID: uuid.New()}
	if !limiter.Allow(context.Background(), principal) {
		t.Fatal("disabled limiter should allow requests")
	}
	if called {
		t.Fatal("disabled limiter should not hit Redis")
	}
}

func TestRedisTokenLimiterFailsOpenOnRedisError(t *testing.T) {
	limiter := NewRedisTokenLimiterWithLimit(nil, 1)
	limiter.increment = func(context.Context, string, time.Duration) (int64, error) {
		return 0, errors.New("redis unavailable")
	}
	if !limiter.Allow(context.Background(), metadata.AccessTokenPrincipal{TokenID: uuid.New()}) {
		t.Fatal("limiter should fail open on Redis error")
	}

	unreachable := redis.NewClient(&redis.Options{
		Addr:         "127.0.0.1:1",
		DialTimeout:  10 * time.Millisecond,
		ReadTimeout:  10 * time.Millisecond,
		WriteTimeout: 10 * time.Millisecond,
		MaxRetries:   -1,
	})
	defer func() { _ = unreachable.Close() }()
	realLimiter := NewRedisTokenLimiter(unreachable)
	if realLimiter.limit != AccessTokenRequestsPerMinute {
		t.Fatalf("default limit=%d, want %d", realLimiter.limit, AccessTokenRequestsPerMinute)
	}
	if !realLimiter.Allow(context.Background(), metadata.AccessTokenPrincipal{TokenID: uuid.New()}) {
		t.Fatal("real limiter should fail open when Redis is unreachable")
	}
}
