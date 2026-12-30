package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

const (
	connectionStatusPrefix           = "openrum:connection:"
	defaultConnectionStatusTTL       = 30 * 24 * time.Hour
	connectionStatusOperationTimeout = 250 * time.Millisecond
)

var ErrInvalidRejectReason = errors.New("invalid connection-status reject reason")

type RejectReason string

const (
	RejectOriginRejected      RejectReason = "ORIGIN_REJECTED"
	RejectRateLimited         RejectReason = "RATE_LIMITED"
	RejectPayloadTooLarge     RejectReason = "PAYLOAD_TOO_LARGE"
	RejectUnsupportedEncoding RejectReason = "UNSUPPORTED_ENCODING"
	RejectUnsupportedMedia    RejectReason = "UNSUPPORTED_MEDIA_TYPE"
	RejectInvalidCompression  RejectReason = "INVALID_COMPRESSION"
	RejectInvalidBody         RejectReason = "INVALID_BODY"
	RejectInvalidEnvelope     RejectReason = "INVALID_ENVELOPE"
	RejectEnvironmentMismatch RejectReason = "ENVIRONMENT_MISMATCH"
	RejectInvalidEvent        RejectReason = "INVALID_EVENT"
	RejectIngestUnavailable   RejectReason = "INGEST_UNAVAILABLE"
)

var validRejectReasons = map[RejectReason]struct{}{
	RejectOriginRejected: {}, RejectRateLimited: {}, RejectPayloadTooLarge: {},
	RejectUnsupportedEncoding: {}, RejectUnsupportedMedia: {}, RejectInvalidCompression: {},
	RejectInvalidBody: {}, RejectInvalidEnvelope: {}, RejectEnvironmentMismatch: {},
	RejectInvalidEvent: {}, RejectIngestUnavailable: {},
}

// Only retain the last accepted build and device description. Never store the
// envelope, user, session, request headers or tags in the status cache.
type MobileConnection struct {
	OS          string `json:"os,omitempty"`
	OSVersion   string `json:"osVersion,omitempty"`
	Model       string `json:"model,omitempty"`
	Release     string `json:"release,omitempty"`
	Dist        string `json:"dist,omitempty"`
	SDKVersion  string `json:"sdkVersion"`
	Environment string `json:"environment"`
}

type ConnectionStatus struct {
	LastMobile           *MobileConnection
	LastSDKSeenAt        *time.Time
	LastEventReceivedAt  *time.Time
	LastEventQueryableAt *time.Time
	LastRejectReason     *RejectReason
	LastRejectAt         *time.Time
}

type ConnectionStatusRecorder interface {
	MarkSDKSeen(context.Context, uuid.UUID, time.Time) error
	MarkEventReceived(context.Context, uuid.UUID, time.Time) error
	MarkEventQueryable(context.Context, uuid.UUID, time.Time) error
	MarkRejected(context.Context, uuid.UUID, time.Time, RejectReason) error
}

type ConnectionStatusReader interface {
	GetConnectionStatus(context.Context, uuid.UUID) (ConnectionStatus, error)
}

type connectionStatusRedis interface {
	redis.Scripter
	HGetAll(context.Context, string) *redis.MapStringStringCmd
	Pipelined(context.Context, func(redis.Pipeliner) error) ([]redis.Cmder, error)
}

type RedisConnectionStatus struct {
	client connectionStatusRedis
	ttl    time.Duration
}

func NewRedisConnectionStatus(client connectionStatusRedis) *RedisConnectionStatus {
	return &RedisConnectionStatus{client: client, ttl: defaultConnectionStatusTTL}
}

const advanceStatusScriptSource = `
local current = tonumber(redis.call('HGET', KEYS[1], ARGV[1]) or '-1')
local incoming = tonumber(ARGV[2])
if incoming >= current then
  redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
  if ARGV[3] ~= '' then
    redis.call('HSET', KEYS[1], ARGV[3], ARGV[4])
  end
end
redis.call('PEXPIRE', KEYS[1], ARGV[5])
return incoming >= current and 1 or 0
`

var advanceStatusScript = redis.NewScript(advanceStatusScriptSource)

func (status *RedisConnectionStatus) MarkSDKSeen(ctx context.Context, projectID uuid.UUID, at time.Time) error {
	return status.advance(ctx, projectID, "last_sdk_seen_at", at, "", "")
}

func (status *RedisConnectionStatus) MarkEventReceived(ctx context.Context, projectID uuid.UUID, at time.Time) error {
	return status.advance(ctx, projectID, "last_event_received_at", at, "last_mobile", "")
}

// Store the device atomically with its timestamp, including out-of-order arrivals.
func (status *RedisConnectionStatus) MarkMobileReceived(ctx context.Context, projectID uuid.UUID, at time.Time, mobile MobileConnection) error {
	raw, err := json.Marshal(mobile)
	if err != nil {
		return err
	}
	return status.advance(ctx, projectID, "last_event_received_at", at, "last_mobile", string(raw))
}

func (status *RedisConnectionStatus) MarkEventQueryable(ctx context.Context, projectID uuid.UUID, at time.Time) error {
	return status.advance(ctx, projectID, "last_event_queryable_at", at, "", "")
}

func (status *RedisConnectionStatus) MarkRejected(ctx context.Context, projectID uuid.UUID, at time.Time, reason RejectReason) error {
	if _, ok := validRejectReasons[reason]; !ok {
		return fmt.Errorf("%w: %q", ErrInvalidRejectReason, reason)
	}
	return status.advance(ctx, projectID, "last_reject_at", at, "last_reject_reason", string(reason))
}

func (status *RedisConnectionStatus) advance(ctx context.Context, projectID uuid.UUID, timestampField string, at time.Time, valueField, value string) error {
	if projectID == uuid.Nil || at.IsZero() {
		return errors.New("project ID and timestamp are required")
	}
	operationCtx, cancel := boundedStatusContext(ctx)
	defer cancel()
	return advanceStatusScript.Run(operationCtx, status.client, []string{connectionStatusKey(projectID)},
		timestampField, at.UTC().UnixMilli(), valueField, value, status.ttl.Milliseconds()).Err()
}

func (status *RedisConnectionStatus) GetConnectionStatus(ctx context.Context, projectID uuid.UUID) (ConnectionStatus, error) {
	if projectID == uuid.Nil {
		return ConnectionStatus{}, errors.New("project ID is required")
	}
	operationCtx, cancel := boundedStatusContext(ctx)
	defer cancel()
	fields, err := status.client.HGetAll(operationCtx, connectionStatusKey(projectID)).Result()
	if err != nil {
		return ConnectionStatus{}, err
	}
	result := ConnectionStatus{
		LastSDKSeenAt:        parseStatusTime(fields["last_sdk_seen_at"]),
		LastEventReceivedAt:  parseStatusTime(fields["last_event_received_at"]),
		LastEventQueryableAt: parseStatusTime(fields["last_event_queryable_at"]),
		LastRejectAt:         parseStatusTime(fields["last_reject_at"]),
	}
	if raw := fields["last_mobile"]; raw != "" && result.LastEventReceivedAt != nil {
		var mobile MobileConnection
		if json.Unmarshal([]byte(raw), &mobile) == nil && mobile.SDKVersion != "" {
			result.LastMobile = &mobile
		}
	}
	if reason := RejectReason(fields["last_reject_reason"]); reason != "" {
		if _, ok := validRejectReasons[reason]; ok {
			result.LastRejectReason = &reason
		}
	}
	return result, nil
}

// LastReceivedForProjects reads only accepted-envelope timestamps in one
// Redis round trip. Expired or missing status is simply absent.
func (status *RedisConnectionStatus) LastReceivedForProjects(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]*time.Time, error) {
	result := make(map[uuid.UUID]*time.Time)
	if len(ids) == 0 {
		return result, nil
	}
	operationCtx, cancel := boundedStatusContext(ctx)
	defer cancel()
	commands := make([]*redis.SliceCmd, 0, len(ids))
	if _, err := status.client.Pipelined(operationCtx, func(pipe redis.Pipeliner) error {
		for _, id := range ids {
			commands = append(commands, pipe.HMGet(operationCtx, connectionStatusKey(id), "last_event_received_at"))
		}
		return nil
	}); err != nil {
		return nil, err
	}
	for i, command := range commands {
		raw, _ := command.Val()[0].(string)
		if received := parseStatusTime(raw); received != nil {
			result[ids[i]] = received
		}
	}
	return result, nil
}

func connectionStatusKey(projectID uuid.UUID) string {
	return connectionStatusPrefix + projectID.String()
}

func boundedStatusContext(parent context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(parent, connectionStatusOperationTimeout)
}

func parseStatusTime(raw string) *time.Time {
	milliseconds, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || milliseconds < 0 {
		return nil
	}
	value := time.UnixMilli(milliseconds).UTC()
	return &value
}
