package auth

import (
	"context"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"

	"openrum/internal/metadata"
)

// AccessTokenRequestsPerMinute is the per-token request budget. It is sized for
// an agent issuing bursts of tool calls, not for bulk export.
const AccessTokenRequestsPerMinute = 300

// RedisTokenLimiter counts personal access token requests in one-minute
// windows shared by every API replica. It fails open when Redis is
// unavailable: the token has already been authenticated, and refusing every
// tool call during a Redis outage would be worse than a looser bound.
type RedisTokenLimiter struct {
	client redis.UniversalClient
	limit  int64
	now    func() time.Time
}

func NewRedisTokenLimiter(client redis.UniversalClient) *RedisTokenLimiter {
	return &RedisTokenLimiter{client: client, limit: AccessTokenRequestsPerMinute, now: time.Now}
}

func (limiter *RedisTokenLimiter) Allow(ctx context.Context, principal metadata.AccessTokenPrincipal) bool {
	key := fmt.Sprintf("openrum:pat:%s:%d", principal.TokenID, limiter.now().Unix()/60)
	pipeline := limiter.client.TxPipeline()
	count := pipeline.Incr(ctx, key)
	pipeline.Expire(ctx, key, 2*time.Minute)
	if _, err := pipeline.Exec(ctx); err != nil {
		return true
	}
	return count.Val() <= limiter.limit
}
