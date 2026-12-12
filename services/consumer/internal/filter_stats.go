package consumerservice

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/filter"
	"openrum/internal/metadata"
)

// One envelope belongs to one project and arrival minute. Only counts leave
// the worker, never the source address, agent, patterns or event payloads.
type filterHits struct {
	project  uuid.UUID
	bucket   time.Time
	counts   map[filter.Match]uint64
	rejected []UsageRecord
}

func (hits *filterHits) observe(shared, local []filter.Match) {
	if len(shared) == 0 && len(local) == 0 {
		return
	}
	if hits.counts == nil {
		hits.counts = make(map[filter.Match]uint64)
	}
	var enforced, dryRun bool
	for _, matches := range [2][]filter.Match{shared, local} {
		for _, match := range matches {
			hits.counts[match]++
			switch match.Mode {
			case filter.ModeEnforced:
				enforced = true
			case filter.ModeDryRun:
				dryRun = true
			}
		}
	}
	// Totals count events once per mode, even when several rules overlap.
	if enforced {
		hits.counts[filter.Match{Reason: "total", Mode: filter.ModeEnforced}]++
	}
	if dryRun {
		hits.counts[filter.Match{Reason: "total", Mode: filter.ModeDryRun}]++
	}
}

type filterBucket struct {
	project uuid.UUID
	minute  time.Time
}
type filterBatch map[filterBucket]map[filter.Match]uint64

// FilterStats is a bounded, best-effort side channel. Neither a slow database
// nor a failed flush can hold up Kafka commits or canonical storage.
type FilterStats struct {
	queue  chan filterHits
	done   chan struct{}
	lost   atomic.Uint64
	cancel context.CancelFunc
}

func NewFilterStats(ctx context.Context, writer *BufferedClickHouseWriter, policies RetentionPolicyProvider, logger zerolog.Logger) *FilterStats {
	parent, stop := context.WithCancel(context.WithoutCancel(ctx))
	stats := &FilterStats{cancel: stop, queue: make(chan filterHits, 2048), done: make(chan struct{})}
	go stats.run(func(batch filterBatch, rejected []UsageRecord) {
		ctx, cancel := context.WithTimeout(parent, 5*time.Second)
		defer cancel()
		if err := writer.writeFilterStats(ctx, batch, policies); err != nil {
			logger.Warn().Err(err).Int("buckets", len(batch)).Msg("filter statistics batch incomplete")
		}
		if len(rejected) > 0 {
			if err := writer.RecordUsage(ctx, rejected); err != nil {
				logger.Warn().Err(err).Msg("rejected usage batch lost")
			}
		}
	}, logger)
	return stats
}

func (stats *FilterStats) record(hits filterHits) {
	select {
	case stats.queue <- hits:
	default:
		stats.lost.Add(1)
	}
}

// Close runs after all producers have stopped and before the writer closes.
func (stats *FilterStats) Close() {
	if stats.cancel != nil {
		timeout := time.AfterFunc(5*time.Second, stats.cancel)
		defer timeout.Stop()
		defer stats.cancel()
	}
	close(stats.queue)
	<-stats.done
}

func (stats *FilterStats) run(write func(filterBatch, []UsageRecord), logger zerolog.Logger) {
	defer close(stats.done)
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	batch := make(filterBatch)
	var rejected []UsageRecord
	rows := 0
	flush := func() {
		if len(batch) > 0 {
			write(batch, rejected)
			rejected = nil
			batch = make(filterBatch)
			rows = 0
		}
		if n := stats.lost.Swap(0); n > 0 {
			logger.Warn().Uint64("envelopes", n).Msg("filter statistics queue full")
		}
	}
	for {
		select {
		case hits, ok := <-stats.queue:
			if !ok {
				flush()
				return
			}
			key := filterBucket{hits.project, hits.bucket}
			counts := batch[key]
			if counts == nil {
				counts = make(map[filter.Match]uint64)
				batch[key] = counts
			}
			rejected = append(rejected, hits.rejected...)
			rows -= len(counts)
			for match, n := range hits.counts {
				counts[match] += n
			}
			rows += len(counts)
			// Each project/month is a ClickHouse partition. Stay below
			// max_partitions_per_insert_block even with sparse traffic.
			if len(batch) >= 80 || rows >= 4096 || len(rejected) >= 4096 {
				flush()
			}
		case <-ticker.C:
			flush()
		}
	}
}

func (writer *BufferedClickHouseWriter) writeFilterStats(ctx context.Context, data filterBatch, policies RetentionPolicyProvider) error {
	// Two flushes in a minute can contain identical deltas. Give each flush
	// its own token so ClickHouse does not coalesce legitimate increments.
	ctx = clickhouse.Context(ctx, clickhouse.WithSettings(writer.insertSettings(uuid.NewString())))
	batch, err := writer.connection.PrepareBatch(ctx, `INSERT INTO filter_metrics_1m
		(project_id,bucket,reason,rule_id,enforced,dry_run,aggregate_expires_at)`)
	if err != nil {
		return err
	}
	defer func() { _ = batch.Close() }()
	var policyErr error
	for key, counts := range data {
		// Even a completely dropped envelope needs an expiry. Look it up
		// here, off the Kafka path, using the shared project policy cache.
		policy, err := policies.Get(ctx, key.project)
		if err != nil {
			if !errors.Is(err, metadata.ErrNotFound) {
				policyErr = fmt.Errorf("read retention policy: %w", err)
			}
			continue
		}
		expires := key.minute.AddDate(0, 0, policy.AggregateDays)
		for match, n := range counts {
			var enforced, dryRun uint64
			if match.Mode == filter.ModeEnforced {
				enforced = n
			} else {
				dryRun = n
			}
			if err := batch.Append(key.project, key.minute, string(match.Reason), match.RuleID, enforced, dryRun, expires); err != nil {
				return err
			}
		}
	}
	if batch.Rows() == 0 {
		return policyErr
	}
	return errors.Join(policyErr, batch.Send())
}
