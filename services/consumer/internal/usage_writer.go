package consumerservice

import (
	"context"
	"crypto/sha256"
	"fmt"
	"sort"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/google/uuid"

	"openrum/internal/event"
)

const insertUsageRecordsQuery = `INSERT INTO usage_records (
project_id,record_id,occurred_at,recorded_at,event_type,outcome,reason,event_count,estimated_count,payload_bytes
)`

// UsageRecord represents one aggregated usage ledger entry written to ClickHouse's
// usage_records table, which feeds the usage_metrics_1h materialized view.
type UsageRecord struct {
	ProjectID      uuid.UUID
	RecordID       uuid.UUID
	OccurredAt     time.Time
	RecordedAt     time.Time
	EventType      string
	Outcome        string
	Reason         string
	EventCount     uint64
	EstimatedCount float64
	PayloadBytes   uint64
}

// UsageRecorder persists aggregated usage ledger entries on a best-effort basis.
type UsageRecorder interface {
	RecordUsage(ctx context.Context, records []UsageRecord) error
}

type usageGroupKey struct {
	projectID uuid.UUID
	hourUnix  int64
	eventType string
	outcome   string
	reason    string
}

func buildUsageRecords(batchToken string, events []event.CanonicalEvent, outcome, reason string, recordedAt time.Time) []UsageRecord {
	if len(events) == 0 {
		return nil
	}
	if recordedAt.IsZero() {
		recordedAt = time.Now().UTC()
	} else {
		recordedAt = recordedAt.UTC()
	}
	groups := make(map[usageGroupKey]*UsageRecord)
	for _, current := range events {
		if current.ProjectID == uuid.Nil {
			continue
		}
		occurred := current.Timestamp
		if occurred.IsZero() {
			occurred = current.ReceivedAt
		}
		if occurred.IsZero() {
			occurred = recordedAt
		}
		hourBucket := occurred.UTC().Truncate(time.Hour)
		eventType := string(current.EventType)
		if eventType == "" {
			eventType = "unknown"
		}
		key := usageGroupKey{
			projectID: current.ProjectID,
			hourUnix:  hourBucket.Unix(),
			eventType: eventType,
			outcome:   outcome,
			reason:    reason,
		}
		record, exists := groups[key]
		if !exists {
			seed := fmt.Sprintf("%s:%s:%d:%s:%s:%s", batchToken, current.ProjectID, key.hourUnix, eventType, outcome, reason)
			record = &UsageRecord{
				ProjectID:  current.ProjectID,
				RecordID:   uuid.NewSHA1(uuid.NameSpaceOID, []byte(seed)),
				OccurredAt: hourBucket,
				RecordedAt: recordedAt,
				EventType:  eventType,
				Outcome:    outcome,
				Reason:     reason,
			}
			groups[key] = record
		}
		record.EventCount++
		if outcome == "accepted" {
			if current.SampleRate > 0 && current.SampleRate <= 1 {
				record.EstimatedCount += 1.0 / float64(current.SampleRate)
			} else {
				record.EstimatedCount += 1.0
			}
		}
		record.PayloadBytes += uint64(estimateEventBytes(current))
	}
	if len(groups) == 0 {
		return nil
	}
	records := make([]UsageRecord, 0, len(groups))
	for _, record := range groups {
		records = append(records, *record)
	}
	sort.Slice(records, func(i, j int) bool {
		if records[i].ProjectID != records[j].ProjectID {
			return records[i].ProjectID.String() < records[j].ProjectID.String()
		}
		if !records[i].OccurredAt.Equal(records[j].OccurredAt) {
			return records[i].OccurredAt.Before(records[j].OccurredAt)
		}
		if records[i].EventType != records[j].EventType {
			return records[i].EventType < records[j].EventType
		}
		if records[i].Outcome != records[j].Outcome {
			return records[i].Outcome < records[j].Outcome
		}
		return records[i].Reason < records[j].Reason
	})
	return records
}

func usageBatchToken(records []UsageRecord) string {
	digest := sha256.New()
	for _, record := range records {
		_, _ = digest.Write(record.ProjectID[:])
		_, _ = digest.Write(record.RecordID[:])
	}
	return fmt.Sprintf("openrum-usage-%x", digest.Sum(nil))
}

func (writer *BufferedClickHouseWriter) RecordUsage(parent context.Context, records []UsageRecord) error {
	if writer.closed.Load() {
		return nil
	}
	return writer.insertUsage(parent, records)
}

// insertUsage skips the closed check so accepted usage queued before Close is
// still written while the writer drains.
func (writer *BufferedClickHouseWriter) insertUsage(parent context.Context, records []UsageRecord) error {
	if len(records) == 0 {
		return nil
	}
	ctx, cancel := context.WithTimeout(parent, writer.options.AttemptTimeout)
	defer cancel()
	ctx = clickhouse.Context(ctx, clickhouse.WithSettings(clickhouse.Settings{
		"insert_deduplicate":                                 1,
		"insert_deduplication_token":                         usageBatchToken(records),
		"insert_distributed_sync":                            1,
		"deduplicate_blocks_in_dependent_materialized_views": 1,
	}))
	batch, err := writer.connection.PrepareBatch(ctx, insertUsageRecordsQuery)
	if err != nil {
		return err
	}
	defer func() { _ = batch.Close() }()
	for _, record := range records {
		if err := batch.Append(
			record.ProjectID,
			record.RecordID,
			record.OccurredAt,
			record.RecordedAt,
			record.EventType,
			record.Outcome,
			record.Reason,
			record.EventCount,
			record.EstimatedCount,
			record.PayloadBytes,
		); err != nil {
			return err
		}
	}
	return batch.Send()
}

func (writer *BufferedClickHouseWriter) recordAcceptedUsage(parent context.Context, batchToken string, events []event.CanonicalEvent) {
	if !writer.options.RecordUsage || len(events) == 0 {
		return
	}
	records := buildUsageRecords(batchToken, events, "accepted", "", time.Now().UTC())
	// Best-effort: never fail an already durable rum_events batch if usage ledger write fails.
	_ = writer.insertUsage(parent, records)
}
