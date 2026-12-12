package consumerservice

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/filter"
	"openrum/internal/ingest"
)

func TestFilterStatsAfterCommitOncePerEventAndMode(t *testing.T) {
	var queued ingest.QueuedEnvelope
	if err := json.Unmarshal(validQueuePayload(t), &queued); err != nil {
		t.Fatal(err)
	}
	queued.ClientIP = "2001:db8::1"
	queued.UserAgent = "Playwright/1.2"
	payload, err := json.Marshal(queued)
	if err != nil {
		t.Fatal(err)
	}
	source, events, _, consumer := testConsumer(t, payload)
	consumer.filters = NewCachedFilterSettingsProvider(&stubFilterRepository{settings: filter.Settings{
		Builtin: map[filter.Reason]filter.Mode{filter.ReasonBot: filter.ModeEnforced},
		Rules: []filter.Rule{
			{ID: "bot", Kind: filter.KindIP, Pattern: "2001:db8::/32", Mode: filter.ModeEnforced},
			{ID: "ua", Kind: filter.KindUserAgent, Pattern: "playwright/*", Mode: filter.ModeDryRun},
			{ID: "other", Kind: filter.KindIP, Pattern: "2001:db8::1", Mode: filter.ModeDryRun},
		},
	}}, time.Minute)
	stats := &FilterStats{queue: make(chan filterHits, 1)}
	consumer.filterStats = stats
	source.commitErr = errors.New("retry")
	group := []*preparedMessage{{message: source.message}}
	if err := consumer.processGroup(t.Context(), group); err == nil || len(stats.queue) > 0 {
		t.Fatal("counted before commit")
	}
	source.commitErr = nil
	if err := consumer.processGroup(t.Context(), group); err != nil {
		t.Fatal(err)
	}
	if len(events.events) != 0 || len(stats.queue) != 1 {
		t.Fatal("all events should have been filtered")
	}
	hits := <-stats.queue
	if hits.project != queued.ProjectID || !hits.bucket.Equal(queued.ReceivedAt.Truncate(time.Minute)) || len(hits.counts) != 6 {
		t.Fatalf("hits=%+v", hits)
	}
	for key, n := range hits.counts {
		if n != 5 {
			t.Fatalf("%+v counted %d times", key, n)
		}
	}
}

func TestFilterStatsOverloadAndShutdown(t *testing.T) {
	stats := &FilterStats{queue: make(chan filterHits, 2), done: make(chan struct{})}
	match := filter.Match{Reason: filter.ReasonBot, Mode: filter.ModeDryRun}
	hits := filterHits{project: uuid.New(), bucket: time.Now().Truncate(time.Minute), counts: map[filter.Match]uint64{match: 7}}
	for range 3 {
		stats.record(hits)
	}
	if stats.lost.Load() != 1 {
		t.Fatal("full queue must shed just the overflow")
	}
	var batches []filterBatch
	go stats.run(func(batch filterBatch, _ []UsageRecord) { batches = append(batches, batch) }, zerolog.Nop())
	stats.Close()
	if len(batches) != 1 || batches[0][filterBucket{hits.project, hits.bucket}][match] != 14 {
		t.Fatalf("shutdown lost buffered counts: %+v", batches)
	}
}
