package consumerservice

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/event"
	"openrum/internal/ingest"
)

type recordingFlushObserver struct {
	mutex       sync.Mutex
	reasons     []string
	producers   []int
	synchronous int
	async       int
}

func (observer *recordingFlushObserver) ObserveClickHouseBatch(int, time.Duration, error) {}

func (observer *recordingFlushObserver) ObserveClickHouseFlush(reason string, producers int) {
	observer.mutex.Lock()
	defer observer.mutex.Unlock()
	observer.reasons = append(observer.reasons, reason)
	observer.producers = append(observer.producers, producers)
}

func (observer *recordingFlushObserver) ObserveClickHouseSideEffects(_ time.Duration, synchronous bool) {
	observer.mutex.Lock()
	defer observer.mutex.Unlock()
	if synchronous {
		observer.synchronous++
	} else {
		observer.async++
	}
}

func writeConcurrently(writer *BufferedClickHouseWriter, producers int) chan error {
	results := make(chan error, producers)
	for range producers {
		go func() {
			results <- writer.WriteEvents(context.Background(), []event.CanonicalEvent{canonicalFixture()})
		}()
	}
	return results
}

func awaitResults(t *testing.T, results chan error, count int, within time.Duration) {
	t.Helper()
	deadline := time.After(within)
	for range count {
		select {
		case err := <-results:
			if err != nil {
				t.Fatal(err)
			}
		case <-deadline:
			t.Fatalf("writes did not complete within %s", within)
		}
	}
}

// Once every worker is waiting on the writer no row can arrive, so the batch
// must go at once rather than after the (here: hour-long) flush interval.
func TestBufferedClickHouseWriterFlushesWhenEveryProducerIsWaiting(t *testing.T) {
	connection := &fakeClickHouseConnection{}
	observer := &recordingFlushObserver{}
	writer := NewBufferedClickHouseWriter(context.Background(), connection, ClickHouseWriterOptions{
		FlushInterval: time.Hour, ExpectedProducers: 3, Observer: observer,
	})
	awaitResults(t, writeConcurrently(writer, 3), 3, 5*time.Second)
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	connection.mutex.Lock()
	defer connection.mutex.Unlock()
	if len(connection.committed) != 1 || len(connection.committed[0]) != 3 {
		t.Fatalf("batches=%d", len(connection.committed))
	}
	if len(observer.reasons) != 1 || observer.reasons[0] != flushReasonProducers || observer.producers[0] != 3 {
		t.Fatalf("reasons=%v producers=%v", observer.reasons, observer.producers)
	}
}

// With fewer producers than expected (an idle worker, a rebalance), the timer
// still bounds latency.
func TestBufferedClickHouseWriterFallsBackToTimerWhenProducersAreIdle(t *testing.T) {
	connection := &fakeClickHouseConnection{}
	observer := &recordingFlushObserver{}
	writer := NewBufferedClickHouseWriter(context.Background(), connection, ClickHouseWriterOptions{
		FlushInterval: 20 * time.Millisecond, ExpectedProducers: 12, Observer: observer,
	})
	awaitResults(t, writeConcurrently(writer, 2), 2, 5*time.Second)
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	observer.mutex.Lock()
	defer observer.mutex.Unlock()
	if len(observer.reasons) == 0 || observer.reasons[0] != flushReasonTimer {
		t.Fatalf("reasons=%v", observer.reasons)
	}
}

// A slow insert holds one flusher; the next batch is written by the second one
// instead of waiting, and no more than two inserts ever run at once.
func TestBufferedClickHouseWriterPipelinesAtMostTwoBatches(t *testing.T) {
	connection := &fakeClickHouseConnection{sendGate: make(chan struct{}), sendStart: make(chan struct{}, 8)}
	writer := NewBufferedClickHouseWriter(context.Background(), connection, ClickHouseWriterOptions{
		MaxRows: 1, FlushInterval: time.Hour, MaxAttempts: 1, AttemptTimeout: time.Minute,
	})
	first := writeConcurrently(writer, 1)
	<-connection.sendStart
	second := writeConcurrently(writer, 1)
	select {
	case <-connection.sendStart:
	case <-time.After(5 * time.Second):
		t.Fatal("second batch waited for the first insert")
	}
	third := writeConcurrently(writer, 1)
	select {
	case <-connection.sendStart:
		t.Fatal("a third insert started while two were running")
	case <-time.After(50 * time.Millisecond):
	}
	connection.sendGate <- struct{}{}
	<-connection.sendStart
	connection.sendGate <- struct{}{}
	connection.sendGate <- struct{}{}
	for _, results := range []chan error{first, second, third} {
		awaitResults(t, results, 1, 5*time.Second)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	connection.mutex.Lock()
	defer connection.mutex.Unlock()
	if connection.maxSends != 2 || len(connection.committed) != 3 {
		t.Fatalf("max concurrent sends=%d batches=%d", connection.maxSends, len(connection.committed))
	}
}

// A batch waiting for a free flusher keeps absorbing requests up to MaxRows.
func TestBufferedClickHouseWriterGrowsBatchWhileFlushersAreBusy(t *testing.T) {
	connection := &fakeClickHouseConnection{sendGate: make(chan struct{}), sendStart: make(chan struct{}, 8)}
	writer := NewBufferedClickHouseWriter(context.Background(), connection, ClickHouseWriterOptions{
		FlushInterval: time.Millisecond, MaxConcurrentFlushes: 1, MaxAttempts: 1, AttemptTimeout: time.Minute,
	})
	first := writeConcurrently(writer, 1)
	<-connection.sendStart
	waiting := writeConcurrently(writer, 4)
	time.Sleep(50 * time.Millisecond)
	connection.sendGate <- struct{}{}
	<-connection.sendStart
	connection.sendGate <- struct{}{}
	awaitResults(t, first, 1, 5*time.Second)
	awaitResults(t, waiting, 4, 5*time.Second)
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	connection.mutex.Lock()
	defer connection.mutex.Unlock()
	if len(connection.committed) != 2 || len(connection.committed[1]) != 4 {
		t.Fatalf("batches=%d", len(connection.committed))
	}
}

type blockingConnectionRecorder struct {
	fakeConnectionRecorder
	gate  chan struct{}
	calls chan uuid.UUID
}

func (recorder *blockingConnectionRecorder) MarkEventQueryable(ctx context.Context, projectID uuid.UUID, at time.Time) error {
	recorder.calls <- projectID
	<-recorder.gate
	return recorder.fakeConnectionRecorder.MarkEventQueryable(ctx, projectID, at)
}

var _ ingest.ConnectionStatusRecorder = (*blockingConnectionRecorder)(nil)

// Usage and queryable notifications must never delay the acknowledgement that
// lets a worker commit its offsets, must not be dropped when their queue is
// full, and must all be applied before Close returns.
func TestBufferedClickHouseWriterRunsSideEffectsAfterAcknowledging(t *testing.T) {
	recorder := &blockingConnectionRecorder{gate: make(chan struct{}), calls: make(chan uuid.UUID, 8)}
	observer := &recordingFlushObserver{}
	connection := &fakeClickHouseConnection{}
	writer := NewBufferedClickHouseWriter(context.Background(), connection, ClickHouseWriterOptions{
		MaxRows: 1, MaxAttempts: 1, SideEffectQueue: 1, ConnectionStatus: recorder, Observer: observer, RecordUsage: true,
	})
	// First batch: its notification is taken by the background goroutine and blocks.
	if err := writer.WriteEvents(context.Background(), []event.CanonicalEvent{canonicalFixture()}); err != nil {
		t.Fatal(err)
	}
	<-recorder.calls
	// Second batch fills the queue; the third finds it full and runs inline in
	// its flusher, which still acknowledges the producer first.
	for range 2 {
		if err := writer.WriteEvents(context.Background(), []event.CanonicalEvent{canonicalFixture()}); err != nil {
			t.Fatal(err)
		}
	}
	<-recorder.calls
	close(recorder.gate)
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	recorder.mutex.Lock()
	marked := len(recorder.queryable)
	recorder.mutex.Unlock()
	observer.mutex.Lock()
	defer observer.mutex.Unlock()
	if marked != 3 || observer.synchronous != 1 || observer.async != 2 {
		t.Fatalf("marked=%d synchronous=%d async=%d", marked, observer.synchronous, observer.async)
	}
	connection.mutex.Lock()
	defer connection.mutex.Unlock()
	// Three event batches plus one accepted-usage insert per batch.
	if len(connection.committed) != 6 {
		t.Fatalf("committed inserts=%d", len(connection.committed))
	}
}

func TestBufferedClickHouseWriterInsertSettingsDeduplicateViews(t *testing.T) {
	enabled := &BufferedClickHouseWriter{options: ClickHouseWriterOptions{ParallelViews: true}}
	settings := enabled.insertSettings("token")
	if settings["insert_deduplicate"] != 1 || settings["insert_deduplication_token"] != "token" ||
		settings["deduplicate_blocks_in_dependent_materialized_views"] != 1 || settings["parallel_view_processing"] != 1 {
		t.Fatalf("settings=%v", settings)
	}
	disabled := &BufferedClickHouseWriter{options: ClickHouseWriterOptions{}}
	if _, ok := disabled.insertSettings("token")["parallel_view_processing"]; ok {
		t.Fatal("parallel view processing set while disabled")
	}
	if !DefaultClickHouseWriterOptions().ParallelViews {
		t.Fatal("parallel view processing should default on")
	}
}

// Close must flush what is buffered and wait for batches still being written.
func TestBufferedClickHouseWriterCloseDrainsBufferedAndInFlightBatches(t *testing.T) {
	connection := &fakeClickHouseConnection{sendGate: make(chan struct{}), sendStart: make(chan struct{}, 8)}
	writer := NewBufferedClickHouseWriter(context.Background(), connection, ClickHouseWriterOptions{
		FlushInterval: time.Hour, ExpectedProducers: 1, MaxConcurrentFlushes: 1, MaxAttempts: 1, AttemptTimeout: time.Minute,
	})
	first := writeConcurrently(writer, 1)
	<-connection.sendStart
	buffered := writeConcurrently(writer, 1)
	time.Sleep(20 * time.Millisecond)
	closed := make(chan error, 1)
	go func() { closed <- writer.Close() }()
	connection.sendGate <- struct{}{}
	<-connection.sendStart
	connection.sendGate <- struct{}{}
	if err := <-closed; err != nil {
		t.Fatal(err)
	}
	awaitResults(t, first, 1, time.Second)
	awaitResults(t, buffered, 1, time.Second)
	connection.mutex.Lock()
	defer connection.mutex.Unlock()
	if len(connection.committed) != 2 || !connection.closed {
		t.Fatalf("batches=%d closed=%v", len(connection.committed), connection.closed)
	}
}
