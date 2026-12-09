package auth

import (
	"context"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"

	"openrum/internal/metadata"
)

// AccessTokenRequestsPerMinute is the default per-token request budget. It is
// sized for an agent issuing tool calls, not for bulk export.
const AccessTokenRequestsPerMinute = 60

// RedisTokenLimiter counts personal access token requests in one-minute
// windows shared by every API replica. It fails open when Redis is
// unavailable: the token has already been authenticated, and refusing every
// tool call during a Redis outage would be worse than a looser bound.
type RedisTokenLimiter struct {
	client    redis.UniversalClient
	limit     int64
	now       func() time.Time
	increment func(ctx context.Context, key string, ttl time.Duration) (int64, error)
}

func NewRedisTokenLimiter(client redis.UniversalClient) *RedisTokenLimiter {
	return NewRedisTokenLimiterWithLimit(client, AccessTokenRequestsPerMinute)
}

// NewRedisTokenLimiterWithLimit creates a per-token limiter with a configurable
// requests-per-minute budget. A non-positive limit disables rate limiting.
func NewRedisTokenLimiterWithLimit(client redis.UniversalClient, limit int64) *RedisTokenLimiter {
	limiter := &RedisTokenLimiter{
		client: client,
		limit:  limit,
		now:    time.Now,
	}
	limiter.increment = limiter.redisIncrement
	return limiter
}

func (limiter *RedisTokenLimiter) redisIncrement(ctx context.Context, key string, ttl time.Duration) (int64, error) {
	pipeline := limiter.client.TxPipeline()
	count := pipeline.Incr(ctx, key)
	pipeline.Expire(ctx, key, ttl)
	if _, err := pipeline.Exec(ctx); err != nil {
		return 0, err
	}
	return count.Val(), nil
}

func (limiter *RedisTokenLimiter) Allow(ctx context.Context, principal metadata.AccessTokenPrincipal) bool {
	if limiter == nil || limiter.limit <= 0 {
		return true
	}
	key := fmt.Sprintf("openrum:pat:%s:%d", principal.TokenID, limiter.now().Unix()/60)
	count, err := limiter.increment(ctx, key, 2*time.Minute)
	if err != nil {
		return true
	}
	return count <= limiter.limit
}
