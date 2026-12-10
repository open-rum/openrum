package consumerservice

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"

	"openrum/internal/event"
	"openrum/internal/filter"
)

type Metrics struct {
	messages        *prometheus.CounterVec
	events          *prometheus.CounterVec
	deadLetters     *prometheus.CounterVec
	filtered        *prometheus.CounterVec
	rewritten       *prometheus.CounterVec
	kafkaLag        prometheus.Gauge
	kafkaHeadroom   prometheus.Gauge
	kafkaRetention  time.Duration
	dataFreshness   prometheus.Gauge
	processingTime  prometheus.Histogram
	insertBatches   *prometheus.CounterVec
	insertRows      prometheus.Histogram
	insertDuration  prometheus.Histogram
	storageWritable prometheus.Gauge
	flushes         *prometheus.CounterVec
	flushProducers  prometheus.Histogram
	sideEffects     *prometheus.HistogramVec
	messageGroups   prometheus.Histogram
	// inactiveProjectEvents counts queued events dropped because their Project is
	// deleting or stopped, so a deletion never blocks the shared pipeline.
	inactiveProjectEvents prometheus.Counter
}

func NewMetrics(registerer interface {
	Register(...prometheus.Collector) error
}, retention ...time.Duration) (*Metrics, error) {
	kafkaRetention := time.Duration(0)
	if len(retention) > 0 {
		kafkaRetention = retention[0]
	}
	messages := prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "messages_total", Help: "Kafka messages by processing outcome.",
	}, []string{"outcome"})
	events := prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "events_total", Help: "Canonical events by bounded event type.",
	}, []string{"event_type"})
	deadLetters := prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "dead_letters_total", Help: "Dead letters by bounded reason.",
	}, []string{"reason"})
	// Kept apart from dead letters, which mean malformed input and drive
	// alerts. Filtering is a project preference, so counting it there would
	// raise an incident every time somebody cleans up their data. The mode
	// label distinguishes what was measured from what was acted on, so the
	// reconciliation in the Kafka runbook stays exact: accepted equals stored
	// plus dead-lettered plus filtered where mode is enforced.
	filtered := prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "filtered_total",
		Help: "Events matching an inbound filter, by bounded reason and whether the match was acted on.",
	}, []string{"reason", "mode"})
	// Counted per event rather than per rule. A rule identifier is written by
	// the project, so using it as a label would let the series count grow with
	// whatever anybody types into the settings page.
	rewritten := prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "rewritten_total",
		Help: "Events changed by a project rewrite rule, by bounded stage.",
	}, []string{"stage"})
	kafkaLag := prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "kafka_lag_seconds", Help: "Age of the latest fetched Kafka message.",
	})
	kafkaHeadroom := prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "kafka_retention_headroom_seconds",
		Help: "Configured Kafka retention duration minus the age of the message currently blocked in processing; -1 means unknown.",
	})
	kafkaHeadroom.Set(-1)
	dataFreshness := prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "data_freshness_seconds", Help: "Age of the newest event durably written to ClickHouse.",
	})
	processingTime := prometheus.NewHistogram(prometheus.HistogramOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "message_duration_seconds", Help: "End-to-end processing time for one Kafka message.",
		Buckets: prometheus.DefBuckets,
	})
	insertBatches := prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "clickhouse_batches_total", Help: "ClickHouse insert batches by outcome.",
	}, []string{"outcome"})
	insertRows := prometheus.NewHistogram(prometheus.HistogramOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "clickhouse_batch_rows", Help: "Rows per ClickHouse insert batch.",
		Buckets: []float64{1, 5, 10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000},
	})
	insertDuration := prometheus.NewHistogram(prometheus.HistogramOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "clickhouse_insert_duration_seconds", Help: "ClickHouse insert duration including retry.",
		Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5},
	})
	storageWritable := prometheus.NewGauge(prometheus.GaugeOpts{
		Namespace: "openrum", Subsystem: "storage", Name: "write_available",
		Help:        "Whether the most recent real storage write succeeded; -1 means no write observed.",
		ConstLabels: prometheus.Labels{"backend": "clickhouse"},
	})
	storageWritable.Set(-1)
	// Why each batch was sent and how many producers it answered; together with
	// clickhouse_batch_rows these show whether batches fill or merely time out.
	flushes := prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "clickhouse_flushes_total",
		Help: "ClickHouse batches sent, by bounded trigger (rows, bytes, producers, timer, close).",
	}, []string{"reason"})
	flushProducers := prometheus.NewHistogram(prometheus.HistogramOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "clickhouse_flush_producers",
		Help:    "Worker requests answered by one ClickHouse batch.",
		Buckets: []float64{1, 2, 4, 8, 12, 16, 24, 32, 64},
	})
	sideEffects := prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "clickhouse_side_effect_duration_seconds",
		Help:    "Accepted-usage and queryable notification time after a batch is durable, by whether the queue was full.",
		Buckets: []float64{0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5},
	}, []string{"mode"})
	messageGroups := prometheus.NewHistogram(prometheus.HistogramOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "message_group_size",
		Help:    "Kafka messages a worker combined into one ClickHouse write.",
		Buckets: []float64{1, 2, 5, 10, 25, 50, 100, 250, 500, 1_000},
	})
	inactiveProjectEvents := prometheus.NewCounter(prometheus.CounterOpts{
		Namespace: "openrum", Subsystem: "consumer", Name: "inactive_project_events_total",
		Help: "Queued events dropped because their Project is deleting or stopped.",
	})
	if err := registerer.Register(messages, events, deadLetters, filtered, rewritten, kafkaLag, kafkaHeadroom, dataFreshness, processingTime, insertBatches, insertRows, insertDuration, storageWritable, flushes, flushProducers, sideEffects, messageGroups, inactiveProjectEvents); err != nil {
		return nil, err
	}
	return &Metrics{
		messages: messages, events: events, deadLetters: deadLetters, filtered: filtered, rewritten: rewritten,
		kafkaLag: kafkaLag, kafkaHeadroom: kafkaHeadroom, kafkaRetention: kafkaRetention, dataFreshness: dataFreshness,
		processingTime: processingTime, insertBatches: insertBatches, insertRows: insertRows, insertDuration: insertDuration,
		storageWritable: storageWritable, flushes: flushes, flushProducers: flushProducers, sideEffects: sideEffects,
		messageGroups: messageGroups, inactiveProjectEvents: inactiveProjectEvents,
	}, nil
}

func (metrics *Metrics) observeFetched(messageTime time.Time) {
	if !messageTime.IsZero() {
		lag := max(0, time.Since(messageTime).Seconds())
		metrics.kafkaLag.Set(lag)
		if metrics.kafkaRetention > 0 {
			metrics.kafkaHeadroom.Set(max(0, metrics.kafkaRetention.Seconds()-lag))
		}
	}
}

func (metrics *Metrics) observeProcessed(events []event.CanonicalEvent, deadLetters []DeadLetter, started time.Time) {
	metrics.messages.WithLabelValues("committed").Inc()
	metrics.processingTime.Observe(time.Since(started).Seconds())
	newest := time.Time{}
	for _, current := range events {
		metrics.events.WithLabelValues(boundedCanonicalEventType(current.EventType)).Inc()
		if current.ReceivedAt.After(newest) {
			newest = current.ReceivedAt
		}
	}
	if !newest.IsZero() {
		metrics.dataFreshness.Set(max(0, time.Since(newest).Seconds()))
	}
	for _, letter := range deadLetters {
		metrics.deadLetters.WithLabelValues(boundedReason(letter.Reason)).Inc()
	}
}

func (metrics *Metrics) observeFiltered(reason filter.Reason, mode string) {
	metrics.filtered.WithLabelValues(string(reason), mode).Inc()
}

func (metrics *Metrics) observeRewritten(stage string) {
	metrics.rewritten.WithLabelValues(stage).Inc()
}

func (metrics *Metrics) observeRetry() { metrics.messages.WithLabelValues("retry").Inc() }

// observeInactiveProject counts events dropped because their Project is deleting or stopped.
func (metrics *Metrics) observeInactiveProject(events int) {
	metrics.inactiveProjectEvents.Add(float64(events))
}

func (metrics *Metrics) ObserveClickHouseBatch(rows int, duration time.Duration, err error) {
	outcome := "success"
	if err != nil {
		outcome = "error"
		metrics.storageWritable.Set(0)
	} else {
		metrics.storageWritable.Set(1)
	}
	metrics.insertBatches.WithLabelValues(outcome).Inc()
	metrics.insertRows.Observe(float64(rows))
	metrics.insertDuration.Observe(duration.Seconds())
}

func boundedCanonicalEventType(value event.EventType) string {
	switch value {
	case event.EventTypePageView, event.EventTypeError, event.EventTypeWebVital, event.EventTypeAPI, event.EventTypeCustom, event.EventTypeLog,
		event.EventTypeResource:
		return string(value)
	default:
		return "unknown"
	}
}

func (metrics *Metrics) ObserveClickHouseFlush(reason string, producers int) {
	switch reason {
	case flushReasonRows, flushReasonBytes, flushReasonProducers, flushReasonTimer, flushReasonClose:
	default:
		reason = "other"
	}
	metrics.flushes.WithLabelValues(reason).Inc()
	metrics.flushProducers.Observe(float64(producers))
}

func (metrics *Metrics) ObserveClickHouseSideEffects(duration time.Duration, synchronous bool) {
	mode := "async"
	if synchronous {
		mode = "sync"
	}
	metrics.sideEffects.WithLabelValues(mode).Observe(duration.Seconds())
}

func (metrics *Metrics) observeMessageGroup(messages int) {
	metrics.messageGroups.Observe(float64(messages))
}
