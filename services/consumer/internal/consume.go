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
	filterStats *FilterStats
	processing  ProcessingSettingsProvider
	capture     APICaptureSettingsProvider
	batchRows   int
	batchLinger time.Duration
}

// maxGroupMessages bounds one worker group even when its messages carry no
// storable rows (all dead-lettered or filtered), which never reach batchRows.
const maxGroupMessages = 1_000

// preparedMessage is one fetched Kafka message after normalization, filtering,
// rewriting and retention, waiting to be written and committed with its group.
type preparedMessage struct {
	message     kafka.Message
	fetchedAt   time.Time
	ready       bool
	events      []event.CanonicalEvent
	filteredOut []event.CanonicalEvent
	hits        filterHits
	deadLetters []DeadLetter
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

func WithFilterStats(stats *FilterStats) ConsumerOption {
	return func(c *Consumer) { c.filterStats = stats }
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

// WithMessageBatching lets a worker combine consecutive Kafka messages into one
// ClickHouse write. After the first message it keeps fetching for at most
// linger, or until rows storable events are gathered, then writes the group
// once and commits it once. Rows below 2 or a zero linger keep the
// one-message-at-a-time behaviour.
func WithMessageBatching(rows int, linger time.Duration) ConsumerOption {
	return func(consumer *Consumer) {
		consumer.batchRows = rows
		consumer.batchLinger = linger
	}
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
		group := consumer.gather(ctx, message)
		backoff := 100 * time.Millisecond
		for {
			if consumer.metrics != nil {
				// Keep lag and retention headroom moving while one uncommitted
				// group is blocked on ClickHouse rather than only when fetched.
				consumer.metrics.observeFetched(group[0].message.Time)
			}
			// A failed group is retried whole, in the same order and with the
			// events already prepared, so the ClickHouse deduplication token
			// matches and no offset moves until every message is durable.
			err = consumer.processGroup(ctx, group)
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
	return consumer.processGroup(ctx, []*preparedMessage{{message: message, fetchedAt: time.Now()}})
}

// gather starts a group with first and keeps fetching until the group holds
// batchRows storable events, the linger window ends, or a message cannot be
// prepared yet. kafka-go keeps a message whose fetch was cut short by the
// linger deadline queued for the next call, so ending the window loses nothing.
func (consumer *Consumer) gather(ctx context.Context, first kafka.Message) []*preparedMessage {
	group := []*preparedMessage{{message: first, fetchedAt: time.Now()}}
	if consumer.batchRows < 2 || consumer.batchLinger <= 0 {
		return group
	}
	if consumer.prepare(ctx, group[0]) != nil {
		return group
	}
	rows := len(group[0].events)
	lingerCtx, cancel := context.WithTimeout(ctx, consumer.batchLinger)
	defer cancel()
	for rows < consumer.batchRows && len(group) < maxGroupMessages {
		message, err := consumer.source.FetchMessage(lingerCtx)
		if err != nil {
			// Linger expired, shutdown, or a fetch failure the next Run
			// iteration retries with backoff.
			break
		}
		current := &preparedMessage{message: message, fetchedAt: time.Now()}
		group = append(group, current)
		if consumer.metrics != nil {
			consumer.metrics.observeFetched(message.Time)
		}
		if consumer.prepare(ctx, current) != nil {
			// Write what is ready behind it first; processGroup retries this one.
			break
		}
		rows += len(current.events)
	}
	return group
}

// processGroup writes every storable event of the group in one call, then
// rejected usage and dead letters, and commits the group's offsets last. It
// returns before committing on any failure, so the group is redelivered or
// retried and never lost.
func (consumer *Consumer) processGroup(ctx context.Context, group []*preparedMessage) error {
	rows := 0
	for _, current := range group {
		if !current.ready {
			if err := consumer.prepare(ctx, current); err != nil {
				return err
			}
		}
		rows += len(current.events)
	}
	if rows > 0 {
		events := make([]event.CanonicalEvent, 0, rows)
		for _, current := range group {
			events = append(events, current.events...)
		}
		if err := consumer.events.WriteEvents(ctx, events); err != nil {
			for _, current := range group {
				consumer.recordUsage(ctx, current.message, current.events, "failed", "storage_failed")
			}
			return fmt.Errorf("write canonical events: %w", err)
		}
	}
	var deadLetters []DeadLetter
	for _, current := range group {
		if consumer.filterStats == nil && len(current.filteredOut) > 0 {
			consumer.recordUsage(ctx, current.message, current.filteredOut, "rejected", "other")
		}
		deadLetters = append(deadLetters, current.deadLetters...)
	}
	if len(deadLetters) > 0 {
		if err := consumer.deadLetters.WriteDeadLetters(ctx, deadLetters); err != nil {
			return fmt.Errorf("write dead letters: %w", err)
		}
	}
	messages := make([]kafka.Message, 0, len(group))
	for _, current := range group {
		messages = append(messages, current.message)
	}
	// kafka-go commits the highest offset per partition among these.
	if err := consumer.source.CommitMessages(ctx, messages...); err != nil {
		return fmt.Errorf("commit Kafka message: %w", err)
	}
	// Publish counters only after commit. A storage or offset retry reuses
	// prepared messages and must not count the same matches again.
	if consumer.filterStats != nil {
		for _, current := range group {
			if len(current.hits.counts) > 0 {
				// Queue the existing rejected-usage ledger alongside filter
				// counts to avoid a synchronous insert for every dropped envelope.
				if len(current.filteredOut) > 0 && consumer.usage != nil {
					current.hits.rejected = consumer.usageRecords(current.message, current.filteredOut, "rejected", "other")
				}
				consumer.filterStats.record(current.hits)
			}
		}
	}
	if consumer.metrics != nil {
		consumer.metrics.observeMessageGroup(len(group))
		for _, current := range group {
			consumer.metrics.observeProcessed(current.events, current.deadLetters, current.fetchedAt)
		}
	}
	return nil
}

// prepare turns one Kafka message into the events to store, the events
// filtered out and the dead letters to publish. It has no side effects outside
// current, so a message that fails here can be prepared again later.
func (consumer *Consumer) prepare(ctx context.Context, current *preparedMessage) error {
	message := current.message
	var source event.EnvelopeSource
	normalized, failures, normalizeErr := event.NormalizeQueuedEnvelopeWithSource(message.Value, &source)
	deadLetters := make([]DeadLetter, 0, len(failures))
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
	var hits filterHits
	if len(normalized) > 0 && consumer.filters != nil {
		compiled, err := consumer.filters.Get(ctx, normalized[0].ProjectID)
		switch {
		case errors.Is(err, metadata.ErrNotFound):
			normalized = consumer.dropInactiveProject(normalized)
		case err != nil:
			return fmt.Errorf("resolve inbound filters: %w", err)
		default:
			hits.project = normalized[0].ProjectID
			hits.bucket = normalized[0].ReceivedAt.Truncate(time.Minute)
			normalized, filteredOut = partitionInboundFilters(normalized, compiled, consumer.metrics, source, &hits)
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
	}
	current.events = normalized
	current.filteredOut = filteredOut
	current.hits = hits
	current.deadLetters = deadLetters
	current.ready = true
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
	records := consumer.usageRecords(message, events, outcome, reason)
	// Best-effort: usage recording must never block Kafka offset progress.
	_ = consumer.usage.RecordUsage(ctx, records)
}

func (consumer *Consumer) usageRecords(message kafka.Message, events []event.CanonicalEvent, outcome, reason string) []UsageRecord {
	token := fmt.Sprintf("%s:%d:%d", message.Topic, message.Partition, message.Offset)
	return buildUsageRecords(token, events, outcome, reason, consumer.now().UTC())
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
