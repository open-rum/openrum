package consumerservice

import (
	"context"
	"errors"
	"math"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2/lib/driver"
	"github.com/google/uuid"

	"openrum/internal/event"
)

func TestBuildUsageRecordsAggregatesByProjectHourAndEventType(t *testing.T) {
	projectID := uuid.New()
	t1 := time.Date(2026, 12, 3, 10, 12, 0, 0, time.UTC)
	t2 := time.Date(2026, 12, 3, 10, 48, 0, 0, time.UTC)
	t3 := time.Date(2026, 12, 3, 11, 5, 0, 0, time.UTC)

	events := []event.CanonicalEvent{
		{ProjectID: projectID, EventID: uuid.New(), EventType: event.EventTypeAPI, Timestamp: t1, SampleRate: 0.25},
		{ProjectID: projectID, EventID: uuid.New(), EventType: event.EventTypeAPI, Timestamp: t2, SampleRate: 0.5},
		{ProjectID: projectID, EventID: uuid.New(), EventType: event.EventTypeError, Timestamp: t3, SampleRate: 1},
	}

	records := buildUsageRecords("batch-1", events, "accepted", "", t3)
	if len(records) != 2 {
		t.Fatalf("got %d records, want 2: %+v", len(records), records)
	}
	if records[0].EventType != "api" || records[0].EventCount != 2 {
		t.Fatalf("first=%+v", records[0])
	}
	// 1/0.25 + 1/0.5 = 6.0
	if math.Abs(records[0].EstimatedCount-6.0) > 1e-6 {
		t.Fatalf("estimated=%v want=6", records[0].EstimatedCount)
	}
	if records[0].OccurredAt != time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC) {
		t.Fatalf("occurred=%v", records[0].OccurredAt)
	}
	if records[1].EventType != "error" || records[1].EventCount != 1 || math.Abs(records[1].EstimatedCount-1.0) > 1e-6 {
		t.Fatalf("second=%+v", records[1])
	}
	// Same batch token produces deterministic record IDs for deduplication.
	again := buildUsageRecords("batch-1", events, "accepted", "", t3)
	if records[0].RecordID != again[0].RecordID {
		t.Fatalf("record ID not deterministic: %s vs %s", records[0].RecordID, again[0].RecordID)
	}
}

type usageAwareFakeConn struct {
	driver.Conn
	mutex      sync.Mutex
	queries    []string
	failUsage  bool
	usageBatch [][]any
}

func (c *usageAwareFakeConn) PrepareBatch(_ context.Context, query string, _ ...driver.PrepareBatchOption) (driver.Batch, error) {
	c.mutex.Lock()
	defer c.mutex.Unlock()
	c.queries = append(c.queries, query)
	isUsage := strings.Contains(query, "usage_records")
	if isUsage && c.failUsage {
		return nil, errors.New("usage table unavailable")
	}
	return &usageAwareBatch{conn: c, isUsage: isUsage}, nil
}

func (c *usageAwareFakeConn) Close() error { return nil }

type usageAwareBatch struct {
	driver.Batch
	conn    *usageAwareFakeConn
	isUsage bool
	rows    [][]any
}

func (b *usageAwareBatch) Append(values ...any) error {
	b.rows = append(b.rows, append([]any(nil), values...))
	return nil
}

func (b *usageAwareBatch) Send() error {
	b.conn.mutex.Lock()
	defer b.conn.mutex.Unlock()
	if b.isUsage {
		b.conn.usageBatch = append(b.conn.usageBatch, b.rows...)
	}
	return nil
}

func (b *usageAwareBatch) Close() error { return nil }

func TestBufferedClickHouseWriterRecordsAcceptedUsageAndIgnoresLedgerFailure(t *testing.T) {
	conn := &usageAwareFakeConn{}
	writer := NewBufferedClickHouseWriter(context.Background(), conn, ClickHouseWriterOptions{
		MaxRows: 2, MaxAttempts: 1, FlushInterval: time.Hour, RecordUsage: true,
	})
	first := canonicalFixture()
	second := first
	second.EventID = uuid.New()
	if err := writer.WriteEvents(context.Background(), []event.CanonicalEvent{first, second}); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	conn.mutex.Lock()
	defer conn.mutex.Unlock()
	if len(conn.queries) != 2 || !strings.Contains(conn.queries[1], "usage_records") {
		t.Fatalf("queries=%v", conn.queries)
	}
	if len(conn.usageBatch) != 1 {
		t.Fatalf("usage rows=%d want 1", len(conn.usageBatch))
	}
	// Best-effort: usage write error must not fail WriteEvents.
	failingConn := &usageAwareFakeConn{failUsage: true}
	failingWriter := NewBufferedClickHouseWriter(context.Background(), failingConn, ClickHouseWriterOptions{
		MaxRows: 1, MaxAttempts: 1, FlushInterval: time.Hour, RecordUsage: true,
	})
	if err := failingWriter.WriteEvents(context.Background(), []event.CanonicalEvent{first}); err != nil {
		t.Fatalf("usage failure broke durable event write: %v", err)
	}
	_ = failingWriter.Close()
}
