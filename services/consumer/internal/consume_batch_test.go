package consumerservice

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/segmentio/kafka-go"

	"openrum/internal/event"
	"openrum/internal/metadata"
)

// queuedSource hands out a fixed list of messages, then blocks like an idle
// partition until the fetch context ends.
type queuedSource struct {
	mutex     sync.Mutex
	messages  []kafka.Message
	next      int
	commitErr []error
	commits   [][]kafka.Message
	committed chan struct{}
}

func newQueuedSource(messages ...kafka.Message) *queuedSource {
	return &queuedSource{messages: messages, committed: make(chan struct{}, 64)}
}

func (source *queuedSource) FetchMessage(ctx context.Context) (kafka.Message, error) {
	source.mutex.Lock()
	if source.next < len(source.messages) {
		message := source.messages[source.next]
		source.next++
		source.mutex.Unlock()
		return message, nil
	}
	source.mutex.Unlock()
	<-ctx.Done()
	return kafka.Message{}, ctx.Err()
}

func (source *queuedSource) CommitMessages(_ context.Context, messages ...kafka.Message) error {
	source.mutex.Lock()
	defer source.mutex.Unlock()
	if len(source.commitErr) > 0 {
		err := source.commitErr[0]
		source.commitErr = source.commitErr[1:]
		return err
	}
	source.commits = append(source.commits, append([]kafka.Message(nil), messages...))
	source.committed <- struct{}{}
	return nil
}

func (source *queuedSource) Close() error { return nil }

// recordingEventSink keeps every WriteEvents call, failing the first failures.
type recordingEventSink struct {
	mutex    sync.Mutex
	calls    [][]event.CanonicalEvent
	failures int
}

func (sink *recordingEventSink) WriteEvents(_ context.Context, events []event.CanonicalEvent) error {
	sink.mutex.Lock()
	defer sink.mutex.Unlock()
	sink.calls = append(sink.calls, append([]event.CanonicalEvent(nil), events...))
	if sink.failures > 0 {
		sink.failures--
		return errors.New("ClickHouse unavailable")
	}
	return nil
}

type lockedDeadLetterSink struct {
	mutex    sync.Mutex
	letters  []DeadLetter
	failures int
}

func (sink *lockedDeadLetterSink) WriteDeadLetters(_ context.Context, letters []DeadLetter) error {
	sink.mutex.Lock()
	defer sink.mutex.Unlock()
	if sink.failures > 0 {
		sink.failures--
		return errors.New("DLQ unavailable")
	}
	sink.letters = append(sink.letters, letters...)
	return nil
}

// flakyRetentionPolicies fails the calls whose 1-based numbers are listed.
type flakyRetentionPolicies struct {
	mutex sync.Mutex
	calls int
	fail  map[int]bool
}

func (policies *flakyRetentionPolicies) Get(context.Context, uuid.UUID) (metadata.ProjectRetentionPolicy, error) {
	policies.mutex.Lock()
	defer policies.mutex.Unlock()
	policies.calls++
	if policies.fail[policies.calls] {
		return metadata.ProjectRetentionPolicy{}, errors.New("Postgres unavailable")
	}
	return metadata.ProjectRetentionPolicy{RawDays: 14, AggregateDays: 90}, nil
}

func queuedMessages(t *testing.T, payloads ...[]byte) []kafka.Message {
	t.Helper()
	messages := make([]kafka.Message, 0, len(payloads))
	for index, payload := range payloads {
		messages = append(messages, kafka.Message{Topic: "rum-events-v1", Partition: 2, Offset: int64(42 + index), Value: payload})
	}
	return messages
}

func runUntilCommits(t *testing.T, consumer *Consumer, source *queuedSource, commits int) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- consumer.Run(ctx) }()
	for range commits {
		select {
		case <-source.committed:
		case <-time.After(10 * time.Second):
			cancel()
			t.Fatalf("expected %d commits", commits)
		}
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func eventIDs(events []event.CanonicalEvent) []uuid.UUID {
	ids := make([]uuid.UUID, 0, len(events))
	for _, current := range events {
		ids = append(ids, current.EventID)
	}
	return ids
}

func TestConsumerCombinesMessagesIntoOneWriteAndOneCommit(t *testing.T) {
	source := newQueuedSource(queuedMessages(t, validQueuePayload(t), validQueuePayload(t), validQueuePayload(t))...)
	sink := &recordingEventSink{}
	consumer := NewConsumer(source, sink, &lockedDeadLetterSink{},
		WithRetentionPolicies(fixedRetentionPolicies{policy: metadata.ProjectRetentionPolicy{RawDays: 14, AggregateDays: 90}}),
		WithMessageBatching(500, 100*time.Millisecond))
	runUntilCommits(t, consumer, source, 1)
	sink.mutex.Lock()
	defer sink.mutex.Unlock()
	source.mutex.Lock()
	defer source.mutex.Unlock()
	if len(sink.calls) != 1 || len(sink.calls[0]) != 15 {
		t.Fatalf("writes=%d", len(sink.calls))
	}
	if len(source.commits) != 1 || len(source.commits[0]) != 3 || source.commits[0][2].Offset != 44 {
		t.Fatalf("commits=%v", source.commits)
	}
}

func TestConsumerClosesGroupOnceTargetRowsAreGathered(t *testing.T) {
	source := newQueuedSource(queuedMessages(t, validQueuePayload(t), validQueuePayload(t), validQueuePayload(t))...)
	sink := &recordingEventSink{}
	consumer := NewConsumer(source, sink, &lockedDeadLetterSink{},
		WithRetentionPolicies(fixedRetentionPolicies{policy: metadata.ProjectRetentionPolicy{RawDays: 14, AggregateDays: 90}}),
		WithMessageBatching(10, 100*time.Millisecond))
	runUntilCommits(t, consumer, source, 2)
	sink.mutex.Lock()
	defer sink.mutex.Unlock()
	if len(sink.calls) != 2 || len(sink.calls[0]) != 10 || len(sink.calls[1]) != 5 {
		t.Fatalf("writes=%d", len(sink.calls))
	}
}

// A failed write is retried with the same events in the same order, so the
// writer derives the same deduplication token, and nothing is committed until
// it succeeds.
func TestConsumerRetriesFailedGroupWholeWithSameToken(t *testing.T) {
	source := newQueuedSource(queuedMessages(t, validQueuePayload(t), validQueuePayload(t))...)
	sink := &recordingEventSink{failures: 2}
	consumer := NewConsumer(source, sink, &lockedDeadLetterSink{},
		WithRetentionPolicies(fixedRetentionPolicies{policy: metadata.ProjectRetentionPolicy{RawDays: 14, AggregateDays: 90}}),
		WithMessageBatching(500, 20*time.Millisecond))
	runUntilCommits(t, consumer, source, 1)
	sink.mutex.Lock()
	defer sink.mutex.Unlock()
	if len(sink.calls) != 3 {
		t.Fatalf("writes=%d", len(sink.calls))
	}
	for _, call := range sink.calls[1:] {
		if eventBatchToken(call) != eventBatchToken(sink.calls[0]) {
			t.Fatalf("retry changed the batch: %v vs %v", eventIDs(call), eventIDs(sink.calls[0]))
		}
	}
	source.mutex.Lock()
	defer source.mutex.Unlock()
	if len(source.commits) != 1 || len(source.commits[0]) != 2 {
		t.Fatalf("commits=%v", source.commits)
	}
}

// Dead letters are published before the commit; if that fails the group's
// offsets stay put and the whole group is tried again.
func TestConsumerCommitsGroupOnlyAfterDeadLettersArePublished(t *testing.T) {
	source := newQueuedSource(queuedMessages(t, validQueuePayload(t), []byte("invalid"))...)
	sink := &recordingEventSink{}
	deadLetters := &lockedDeadLetterSink{failures: 1}
	consumer := NewConsumer(source, sink, deadLetters,
		WithRetentionPolicies(fixedRetentionPolicies{policy: metadata.ProjectRetentionPolicy{RawDays: 14, AggregateDays: 90}}),
		WithMessageBatching(500, 20*time.Millisecond))
	runUntilCommits(t, consumer, source, 1)
	deadLetters.mutex.Lock()
	defer deadLetters.mutex.Unlock()
	source.mutex.Lock()
	defer source.mutex.Unlock()
	if len(deadLetters.letters) != 1 || deadLetters.letters[0].Offset != 43 {
		t.Fatalf("dead letters=%+v", deadLetters.letters)
	}
	if len(source.commits) != 1 || len(source.commits[0]) != 2 {
		t.Fatalf("commits=%v", source.commits)
	}
}

// A message that cannot be prepared yet ends the group; it is retried in place
// rather than skipped, and every event is written exactly once in order.
func TestConsumerRetriesMessageThatCouldNotBePrepared(t *testing.T) {
	source := newQueuedSource(queuedMessages(t, validQueuePayload(t), validQueuePayload(t), validQueuePayload(t))...)
	sink := &recordingEventSink{}
	consumer := NewConsumer(source, sink, &lockedDeadLetterSink{},
		WithRetentionPolicies(&flakyRetentionPolicies{fail: map[int]bool{2: true}}),
		WithMessageBatching(500, 50*time.Millisecond))
	runUntilCommits(t, consumer, source, 2)
	sink.mutex.Lock()
	defer sink.mutex.Unlock()
	source.mutex.Lock()
	defer source.mutex.Unlock()
	// The group closed at the message that failed: the first two messages are
	// written and committed together once it is prepared, the third follows.
	if len(sink.calls) != 2 || len(sink.calls[0]) != 10 || len(sink.calls[1]) != 5 {
		t.Fatalf("writes=%d", len(sink.calls))
	}
	if len(source.commits) != 2 || len(source.commits[0]) != 2 || source.commits[1][0].Offset != 44 {
		t.Fatalf("commits=%v", source.commits)
	}
}

// Without batching options a worker keeps the one-message-at-a-time behaviour.
func TestConsumerWithoutBatchingCommitsEachMessage(t *testing.T) {
	source := newQueuedSource(queuedMessages(t, validQueuePayload(t), validQueuePayload(t))...)
	sink := &recordingEventSink{}
	consumer := NewConsumer(source, sink, &lockedDeadLetterSink{},
		WithRetentionPolicies(fixedRetentionPolicies{policy: metadata.ProjectRetentionPolicy{RawDays: 14, AggregateDays: 90}}))
	runUntilCommits(t, consumer, source, 2)
	sink.mutex.Lock()
	defer sink.mutex.Unlock()
	if len(sink.calls) != 2 {
		t.Fatalf("writes=%d", len(sink.calls))
	}
}
