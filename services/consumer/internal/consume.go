package consumerservice

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/segmentio/kafka-go"

	"openrum/internal/capture"
	"openrum/internal/event"
	"openrum/internal/fingerprint"
	"openrum/internal/metadata"
)

const DeadLetterSchemaVersion = "1.0"

type MessageSource interface {
	FetchMessage(context.Context) (kafka.Message, error)
	CommitMessages(context.Context, ...kafka.Message) error
	Close() error
}

type EventSink interface {
	WriteEvents(context.Context, []event.CanonicalEvent) error
}

type DeadLetterSink interface {
	WriteDeadLetters(context.Context, []DeadLetter) error
}

type DeadLetter struct {
	SchemaVersion string    `json:"schema_version"`
	SourceTopic   string    `json:"source_topic"`
	Partition     int       `json:"partition"`
	Offset        int64     `json:"offset"`
	EventID       string    `json:"event_id,omitempty"`
	Reason        string    `json:"reason"`
	PayloadSHA256 string    `json:"payload_sha256"`
	PayloadBytes  int       `json:"payload_bytes"`
	FailedAt      time.Time `json:"failed_at"`
}

type Consumer struct {
	source      MessageSource
	events      EventSink
	deadLetters DeadLetterSink
	usage       UsageRecorder
	now         func() time.Time
	metrics     *Metrics
	fingerprint errorFingerprinter
	retention   RetentionPolicyProvider
	filters     FilterSettingsProvider
	processing  ProcessingSettingsProvider
	capture     APICaptureSettingsProvider
}

type ConsumerOption func(*Consumer)

func WithMetrics(metrics *Metrics) ConsumerOption {
	return func(consumer *Consumer) { consumer.metrics = metrics }
}

func WithUsageRecorder(recorder UsageRecorder) ConsumerOption {
	return func(consumer *Consumer) { consumer.usage = recorder }
}

func WithRetentionPolicies(provider RetentionPolicyProvider) ConsumerOption {
	return func(consumer *Consumer) { consumer.retention = provider }
}

// WithInboundFilters enables project-defined filtering. Without it no event is
// ever discarded, which is the behaviour of a deployment that has not been
// migrated yet.
func WithInboundFilters(provider FilterSettingsProvider) ConsumerOption {
	return func(consumer *Consumer) { consumer.filters = provider }
}

// WithProcessingRules enables the project-defined URL and redaction rules.
// Without it an event is stored exactly as normalization produced it, which is
// the behaviour of a deployment that has not been migrated yet.
func WithProcessingRules(provider ProcessingSettingsProvider) ConsumerOption {
	return func(consumer *Consumer) { consumer.processing = provider }
}

// WithAPICapture enables storing the HTTP headers a project opted in to. Without
// it every header is discarded, so a consumer that does not know about the
// feature can never store one.
func WithAPICapture(provider APICaptureSettingsProvider) ConsumerOption {
	return func(consumer *Consumer) { consumer.capture = provider }
}

func NewConsumer(source MessageSource, events EventSink, deadLetters DeadLetterSink, options ...ConsumerOption) *Consumer {
	consumer := &Consumer{source: source, events: events, deadLetters: deadLetters, now: time.Now, fingerprint: fingerprint.Compute}
	for _, option := range options {
		option(consumer)
	}
	return consumer
}

func NewKafkaMessageSource(brokers []string, topic, groupID string) MessageSource {
	return kafka.NewReader(kafka.ReaderConfig{
		Brokers:        brokers,
		Topic:          topic,
		GroupID:        groupID,
		MinBytes:       1,
		MaxBytes:       2 * 1024 * 1024,
		MaxWait:        250 * time.Millisecond,
		CommitInterval: 0,
	})
}

func (consumer *Consumer) Run(ctx context.Context) error {
	fetchBackoff := 100 * time.Millisecond
	for {
		message, err := consumer.source.FetchMessage(ctx)
		if err != nil {
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return nil
			}
			if consumer.metrics != nil {
				consumer.metrics.observeRetry()
			}
			if !waitForRetry(ctx, fetchBackoff) {
				return nil
			}
			fetchBackoff = min(fetchBackoff*2, 5*time.Second)
			continue
		}
		fetchBackoff = 100 * time.Millisecond
		backoff := 100 * time.Millisecond
		for {
			if consumer.metrics != nil {
				// Keep lag and retention headroom moving while one uncommitted
				// message is blocked on ClickHouse rather than only when fetched.
				consumer.metrics.observeFetched(message.Time)
			}
			err = consumer.processMessage(ctx, message)
			if err == nil {
				break
			}
			if consumer.metrics != nil {
				consumer.metrics.observeRetry()
			}
			if !waitForRetry(ctx, backoff) {
				return nil
			}
			backoff = min(backoff*2, 5*time.Second)
		}
	}
}

func (consumer *Consumer) ConsumeOne(ctx context.Context) error {
	message, err := consumer.source.FetchMessage(ctx)
	if err != nil {
		return fmt.Errorf("fetch Kafka message: %w", err)
	}
	return consumer.processMessage(ctx, message)
}

func (consumer *Consumer) processMessage(ctx context.Context, message kafka.Message) error {
	started := time.Now()
	if consumer.metrics != nil {
		consumer.metrics.observeFetched(message.Time)
	}
	normalized, failures, normalizeErr := event.NormalizeQueuedEnvelope(message.Value)
	deadLetters := make([]DeadLetter, 0, max(1, len(failures)))
	if normalizeErr != nil {
		deadLetters = append(deadLetters, consumer.deadLetter(message, "INVALID_ENVELOPE", ""))
	} else {
		for _, failure := range failures {
			deadLetters = append(deadLetters, consumer.deadLetter(message, failure.Code, failure.EventID))
		}
	}
	// Filtering runs before retention and fingerprinting so that discarded
	// events do not pay for work whose only consumer is storage.
	var filteredOut []event.CanonicalEvent
	if len(normalized) > 0 && consumer.filters != nil {
		compiled, err := consumer.filters.Get(ctx, normalized[0].ProjectID)
		switch {
		case errors.Is(err, metadata.ErrNotFound):
			normalized = consumer.dropInactiveProject(normalized)
		case err != nil:
			return fmt.Errorf("resolve inbound filters: %w", err)
		default:
			normalized, filteredOut = partitionInboundFilters(normalized, compiled, consumer.metrics)
		}
	}
	// Rewriting runs after filtering, so a discarded event pays for none of it,
	// and before fingerprinting, so an issue is grouped on the text that will
	// actually be stored rather than on the copy the project asked to redact.
	if len(normalized) > 0 && consumer.processing != nil {
		compiled, err := consumer.processing.Get(ctx, normalized[0].ProjectID)
		switch {
		case errors.Is(err, metadata.ErrNotFound):
			normalized = consumer.dropInactiveProject(normalized)
		case err != nil:
			return fmt.Errorf("resolve processing rules: %w", err)
		default:
			applyProcessingRules(normalized, compiled, consumer.metrics)
		}
	}
	// Header capture runs after URL rewriting so a rule is matched against the
	// endpoint the Console shows. Without a provider the rules are empty, which
	// clears every header: capture is opt-in and fails closed.
	if len(normalized) > 0 {
		var compiled *capture.Compiled
		if consumer.capture != nil {
			var err error
			compiled, err = consumer.capture.Get(ctx, normalized[0].ProjectID)
			switch {
			case errors.Is(err, metadata.ErrNotFound):
				normalized = consumer.dropInactiveProject(normalized)
			case err != nil:
				return fmt.Errorf("resolve API capture rules: %w", err)
			}
		}
		applyAPICapture(normalized, compiled)
	}
	var policy metadata.ProjectRetentionPolicy
	if len(normalized) > 0 {
		if consumer.retention == nil {
			return fmt.Errorf("resolve event retention: no retention policy provider configured")
		}
		var err error
		policy, err = consumer.retention.Get(ctx, normalized[0].ProjectID)
		if errors.Is(err, metadata.ErrNotFound) {
			normalized = consumer.dropInactiveProject(normalized)
		} else if err != nil {
			return fmt.Errorf("resolve event retention: %w", err)
		}
	}
	if len(normalized) > 0 {
		if err := applyRetentionPolicy(normalized, policy); err != nil {
			return fmt.Errorf("apply event retention: %w", err)
		}
		enrichErrorEvents(normalized, consumer.fingerprint)
		if err := consumer.events.WriteEvents(ctx, normalized); err != nil {
			consumer.recordUsage(ctx, message, normalized, "failed", "storage_failed")
			return fmt.Errorf("write canonical events: %w", err)
		}
	}
	if len(filteredOut) > 0 {
		consumer.recordUsage(ctx, message, filteredOut, "rejected", "other")
	}
	if len(deadLetters) > 0 {
		if err := consumer.deadLetters.WriteDeadLetters(ctx, deadLetters); err != nil {
			return fmt.Errorf("write dead letters: %w", err)
		}
	}
	if err := consumer.source.CommitMessages(ctx, message); err != nil {
		return fmt.Errorf("commit Kafka message: %w", err)
	}
	if consumer.metrics != nil {
		consumer.metrics.observeProcessed(normalized, deadLetters, started)
	}
	return nil
}

// dropInactiveProject discards a message's events when their Project is no longer
// active (deleting or stopped). Queued events of such a Project can never be stored,
// and retrying them would block every other Project behind this partition offset.
func (consumer *Consumer) dropInactiveProject(events []event.CanonicalEvent) []event.CanonicalEvent {
	if consumer.metrics != nil {
		consumer.metrics.observeInactiveProject(len(events))
	}
	return nil
}

func (consumer *Consumer) recordUsage(ctx context.Context, message kafka.Message, events []event.CanonicalEvent, outcome, reason string) {
	if consumer.usage == nil || len(events) == 0 {
		return
	}
	token := fmt.Sprintf("%s:%d:%d", message.Topic, message.Partition, message.Offset)
	records := buildUsageRecords(token, events, outcome, reason, consumer.now().UTC())
	// Best-effort: usage recording must never block Kafka offset progress.
	_ = consumer.usage.RecordUsage(ctx, records)
}

func waitForRetry(ctx context.Context, duration time.Duration) bool {
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func (consumer *Consumer) Close() error { return consumer.source.Close() }

func (consumer *Consumer) deadLetter(message kafka.Message, reason, eventID string) DeadLetter {
	digest := sha256.Sum256(message.Value)
	return DeadLetter{
		SchemaVersion: DeadLetterSchemaVersion,
		SourceTopic:   boundedValue(message.Topic, 249),
		Partition:     message.Partition,
		Offset:        message.Offset,
		EventID:       boundedEventID(eventID),
		Reason:        boundedReason(reason),
		PayloadSHA256: fmt.Sprintf("%x", digest[:]),
		PayloadBytes:  len(message.Value),
		FailedAt:      consumer.now().UTC(),
	}
}

type KafkaDeadLetterSink struct {
	writer *kafka.Writer
}

func NewKafkaDeadLetterSink(brokers []string, topic string) *KafkaDeadLetterSink {
	return &KafkaDeadLetterSink{writer: &kafka.Writer{
		Addr: kafka.TCP(brokers...), Topic: topic, Balancer: &kafka.Hash{}, RequiredAcks: kafka.RequireAll,
		Async: false, MaxAttempts: 3, BatchSize: 100, BatchBytes: 1024 * 1024, BatchTimeout: 5 * time.Millisecond,
		AllowAutoTopicCreation: false,
		ReadTimeout:            2 * time.Second, WriteTimeout: 2 * time.Second,
	}}
}

func (sink *KafkaDeadLetterSink) WriteDeadLetters(ctx context.Context, letters []DeadLetter) error {
	messages := make([]kafka.Message, 0, len(letters))
	for _, letter := range letters {
		value, err := json.Marshal(letter)
		if err != nil {
			return fmt.Errorf("marshal dead letter: %w", err)
		}
		key := fmt.Sprintf("%s:%d:%d:%s", letter.SourceTopic, letter.Partition, letter.Offset, letter.EventID)
		messages = append(messages, kafka.Message{Key: []byte(key), Value: value, Time: letter.FailedAt})
	}
	if err := sink.writer.WriteMessages(ctx, messages...); err != nil {
		return fmt.Errorf("publish dead letters: %w", err)
	}
	return nil
}

func (sink *KafkaDeadLetterSink) Close() error { return sink.writer.Close() }

func boundedReason(value string) string {
	switch value {
	case "INVALID_ENVELOPE", "INVALID_EVENT", "UNSUPPORTED_SCHEMA":
		return value
	default:
		return "OTHER"
	}
}

func boundedEventID(value string) string {
	if len(value) > 64 {
		return ""
	}
	return value
}

func boundedValue(value string, maximum int) string {
	if len(value) > maximum {
		return value[:maximum]
	}
	return value
}
