package realtime

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

const channelPrefix = "openrum:realtime:events:"

// BatchSignal is a lightweight notification emitted after a ClickHouse batch
// finishes writing for a project. It carries counts only—never raw telemetry—so
// realtime clients can throttle their queries independently of traffic volume.
type BatchSignal struct {
	Count    int       `json:"count"`
	HasError bool      `json:"hasError"`
	At       time.Time `json:"at"`
}

// Publisher emits lightweight realtime signals after ClickHouse batches commit.
type Publisher interface {
	PublishBatch(ctx context.Context, projectID uuid.UUID, count int, hasError bool) error
}

// Subscriber streams lightweight realtime signals for a single project.
type Subscriber interface {
	Subscribe(ctx context.Context, projectID uuid.UUID) (<-chan BatchSignal, func(), error)
}

// RedisBroker implements both Publisher and Subscriber via Redis Pub/Sub.
type RedisBroker struct {
	client *redis.Client
}

// NewRedisBroker constructs a Redis-backed realtime signal broker.
func NewRedisBroker(client *redis.Client) *RedisBroker {
	if client == nil {
		return nil
	}
	return &RedisBroker{client: client}
}

// Channel returns the Redis Pub/Sub channel name for a project.
func Channel(projectID uuid.UUID) string {
	return channelPrefix + projectID.String()
}

// PublishBatch broadcasts a batch-committed signal to listeners of projectID.
func (broker *RedisBroker) PublishBatch(ctx context.Context, projectID uuid.UUID, count int, hasError bool) error {
	if broker == nil || broker.client == nil || projectID == uuid.Nil || count <= 0 {
		return nil
	}
	payload, err := json.Marshal(BatchSignal{
		Count:    count,
		HasError: hasError,
		At:       time.Now().UTC(),
	})
	if err != nil {
		return fmt.Errorf("marshal realtime signal: %w", err)
	}
	pubCtx, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()
	return broker.client.Publish(pubCtx, Channel(projectID), payload).Err()
}

// Subscribe listens for batch signals on projectID until ctx is cancelled or
// the returned cleanup function is called.
func (broker *RedisBroker) Subscribe(ctx context.Context, projectID uuid.UUID) (<-chan BatchSignal, func(), error) {
	if broker == nil || broker.client == nil {
		return nil, func() {}, fmt.Errorf("realtime broker unavailable")
	}
	pubsub := broker.client.Subscribe(ctx, Channel(projectID))
	if _, err := pubsub.Receive(ctx); err != nil {
		_ = pubsub.Close()
		return nil, func() {}, fmt.Errorf("subscribe realtime channel: %w", err)
	}

	signals := make(chan BatchSignal, 16)
	subCtx, cancel := context.WithCancel(ctx)
	messages := pubsub.Channel()

	go func() {
		defer close(signals)
		defer func() { _ = pubsub.Close() }()
		for {
			select {
			case <-subCtx.Done():
				return
			case msg, ok := <-messages:
				if !ok {
					return
				}
				var signal BatchSignal
				if err := json.Unmarshal([]byte(msg.Payload), &signal); err != nil {
					continue
				}
				// Coalesce when the consumer lags behind: the client only needs
				// to know that fresh data arrived, never every intermediate tick.
				select {
				case signals <- signal:
				default:
				}
			}
		}
	}()

	return signals, cancel, nil
}
