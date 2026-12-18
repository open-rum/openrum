package consumerservice

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/ClickHouse/clickhouse-go/v2/lib/driver"
	"github.com/google/uuid"

	"openrum/internal/event"
	"openrum/internal/ingest"
	"openrum/internal/realtime"
)

const insertEventsQuery = `INSERT INTO rum_events (
project_id,event_id,event_type,timestamp,received_at,raw_expires_at,aggregate_expires_at,environment,release,dist,session_id,anonymous_user_id,user_id,page_id,
page_url,page_url_normalized,route,referrer,title,navigation_type,sdk_name,sdk_version,schema_version,sample_rate,
browser,browser_version,os,os_version,device_type,country,trace_id,span_id,error_type,error_message,error_stack,
error_mechanism,fingerprint,fingerprint_version,handled,error_repeat_count,api_method,api_url_normalized,api_status,api_failure,duration_ms,transfer_size,
metric_name,metric_value,metric_delta,metric_rating,custom_name,attributes,measurements,breadcrumbs,ingest_flags,log_level,log_message,log_logger,
api_request_headers,api_response_headers,api_request_body,api_response_body,
resource_type,resource_url,resource_host,resource_status,resource_encoded_body_size,resource_cache_hit,resource_success,
city,latitude,longitude
)`

var ErrClickHouseWriterClosed = errors.New("ClickHouse writer is closed")

// Flush reasons label why the writer sent a batch, so the batching model can be
// checked against production: a healthy busy writer flushes on producers or
// rows, an idle one on the timer.
const (
	flushReasonRows      = "rows"
	flushReasonBytes     = "bytes"
	flushReasonProducers = "producers"
	flushReasonTimer     = "timer"
	flushReasonClose     = "close"
)

type ClickHouseWriterOptions struct {
	MaxRows       int
	MaxBytes      int
	FlushInterval time.Duration
	// ExpectedProducers is the number of callers that each keep at most one
	// WriteEvents call in flight (the Consumer workers). Once every one of them
	// is waiting on the writer, no more rows can arrive, so the batch is flushed
	// at once instead of idling until FlushInterval. Zero disables the trigger.
	ExpectedProducers int
	// MaxConcurrentFlushes bounds how many batches are written at once. Two lets
	// one batch fill while the previous one is written and retried.
	MaxConcurrentFlushes int
	MaxAttempts          int
	AttemptTimeout       time.Duration
	// ParallelViews runs the materialized views of one insert in parallel.
	ParallelViews bool
	// SideEffectQueue bounds the accepted-usage and queryable notifications that
	// run after an insert has been acknowledged. When it is full they run
	// synchronously instead of being dropped.
	SideEffectQueue   int
	Observer          ClickHouseBatchObserver
	ConnectionStatus  ingest.ConnectionStatusRecorder
	RealtimePublisher realtime.Publisher
	RecordUsage       bool
}

type ClickHouseBatchObserver interface {
	ObserveClickHouseBatch(rows int, duration time.Duration, err error)
}

// ClickHouseFlushObserver is optionally implemented by a ClickHouseBatchObserver
// to see why batches are sent and what the post-insert work costs.
type ClickHouseFlushObserver interface {
	ObserveClickHouseFlush(reason string, producers int)
	ObserveClickHouseSideEffects(duration time.Duration, synchronous bool)
}

func DefaultClickHouseWriterOptions() ClickHouseWriterOptions {
	return ClickHouseWriterOptions{
		MaxRows: 10_000, MaxBytes: 32 * 1024 * 1024, FlushInterval: 10 * time.Millisecond,
		MaxConcurrentFlushes: 2, MaxAttempts: 3, AttemptTimeout: 5 * time.Second,
		ParallelViews: true, SideEffectQueue: 64,
	}
}

type writerCommand struct {
	request *writeRequest
	close   chan error
}

type writeRequest struct {
	events []event.CanonicalEvent
	bytes  int
	result chan error
}

type writerBatch struct {
	requests []*writeRequest
	events   []event.CanonicalEvent
}

type flushResult struct {
	requests int
	err      error
}

type sideEffect struct {
	token  string
	events []event.CanonicalEvent
}

type BufferedClickHouseWriter struct {
	connection    driver.Conn
	options       ClickHouseWriterOptions
	flushObserver ClickHouseFlushObserver
	commands      chan writerCommand
	sideEffects   chan sideEffect
	sideEffectsWG sync.WaitGroup
	closed        atomic.Bool
	enqueue       sync.Mutex
	done          chan struct{}
}

func OpenBufferedClickHouseWriter(ctx context.Context, dsn string, options ClickHouseWriterOptions) (*BufferedClickHouseWriter, error) {
	connectionOptions, err := clickhouse.ParseDSN(dsn)
	if err != nil {
		return nil, fmt.Errorf("parse ClickHouse DSN: %w", err)
	}
	connectionOptions.Compression = &clickhouse.Compression{Method: clickhouse.CompressionLZ4}
	connectionOptions.MaxOpenConns = 8
	connectionOptions.MaxIdleConns = 4
	connectionOptions.ConnMaxLifetime = 30 * time.Minute
	connection, err := clickhouse.Open(connectionOptions)
	if err != nil {
		return nil, fmt.Errorf("open ClickHouse: %w", err)
	}
	if err := connection.Ping(ctx); err != nil {
		_ = connection.Close()
		return nil, fmt.Errorf("ping ClickHouse: %w", err)
	}
	return NewBufferedClickHouseWriter(ctx, connection, options), nil
}

func NewBufferedClickHouseWriter(ctx context.Context, connection driver.Conn, options ClickHouseWriterOptions) *BufferedClickHouseWriter {
	defaults := DefaultClickHouseWriterOptions()
	if options.MaxRows <= 0 {
		options.MaxRows = defaults.MaxRows
	}
	if options.MaxBytes <= 0 {
		options.MaxBytes = defaults.MaxBytes
	}
	if options.FlushInterval <= 0 {
		options.FlushInterval = defaults.FlushInterval
	}
	if options.MaxConcurrentFlushes <= 0 {
		options.MaxConcurrentFlushes = defaults.MaxConcurrentFlushes
	}
	if options.MaxAttempts <= 0 {
		options.MaxAttempts = defaults.MaxAttempts
	}
	if options.AttemptTimeout <= 0 {
		options.AttemptTimeout = defaults.AttemptTimeout
	}
	if options.SideEffectQueue <= 0 {
		options.SideEffectQueue = defaults.SideEffectQueue
	}
	writer := &BufferedClickHouseWriter{
		connection: connection, options: options, commands: make(chan writerCommand, 256), done: make(chan struct{}),
		sideEffects: make(chan sideEffect, options.SideEffectQueue),
	}
	writer.flushObserver, _ = options.Observer.(ClickHouseFlushObserver)
	background := context.WithoutCancel(ctx)
	writer.sideEffectsWG.Add(1)
	go writer.runSideEffects(background)
	go writer.run(background)
	return writer
}

func (writer *BufferedClickHouseWriter) WriteEvents(ctx context.Context, events []event.CanonicalEvent) error {
	if len(events) == 0 {
		return nil
	}
	request := &writeRequest{events: append([]event.CanonicalEvent(nil), events...), bytes: estimateEventsBytes(events), result: make(chan error, 1)}
	writer.enqueue.Lock()
	if writer.closed.Load() {
		writer.enqueue.Unlock()
		return ErrClickHouseWriterClosed
	}
	select {
	case writer.commands <- writerCommand{request: request}:
		writer.enqueue.Unlock()
	case <-ctx.Done():
		writer.enqueue.Unlock()
		return ctx.Err()
	}
	return <-request.result
}

func (writer *BufferedClickHouseWriter) Close() error {
	writer.enqueue.Lock()
	if writer.closed.Swap(true) {
		writer.enqueue.Unlock()
		<-writer.done
		return nil
	}
	result := make(chan error, 1)
	writer.commands <- writerCommand{close: result}
	writer.enqueue.Unlock()
	err := <-result
	<-writer.done
	close(writer.sideEffects)
	writer.sideEffectsWG.Wait()
	return errors.Join(err, writer.connection.Close())
}

// run gathers requests into batches and hands each batch to a flusher
// goroutine. Up to MaxConcurrentFlushes batches are written at once, so a slow
// insert or a retry backoff no longer stops the next batch from filling. Every
// producer keeps one request in flight and commits Kafka offsets only after its
// own result, so concurrent batches never reorder a partition.
func (writer *BufferedClickHouseWriter) run(ctx context.Context) {
	defer close(writer.done)
	var (
		requests         []*writeRequest
		events           []event.CanonicalEvent
		bytes            int
		inFlight         int
		inFlightRequests int
		pending          string
		timer            *time.Timer
		timerChannel     <-chan time.Time
		closing          bool
		closeErrors      []error
	)
	finished := make(chan flushResult, writer.options.MaxConcurrentFlushes)
	stopTimer := func() {
		if timer != nil && !timer.Stop() {
			select {
			case <-timer.C:
			default:
			}
		}
		timer = nil
		timerChannel = nil
	}
	settle := func(result flushResult) {
		inFlight--
		inFlightRequests -= result.requests
		if closing && result.err != nil {
			closeErrors = append(closeErrors, result.err)
		}
	}
	dispatch := func(reason string) {
		stopTimer()
		pending = ""
		if len(events) == 0 {
			return
		}
		batch := writerBatch{requests: requests, events: events}
		inFlight++
		inFlightRequests += len(requests)
		if writer.flushObserver != nil {
			writer.flushObserver.ObserveClickHouseFlush(reason, len(requests))
		}
		// The flusher owns the slices now; start fresh ones rather than reuse.
		requests = nil
		events = nil
		bytes = 0
		go func() { finished <- flushResult{requests: len(batch.requests), err: writer.flush(ctx, batch)} }()
	}
	// requestFlush sends the batch now when a flusher is free and otherwise
	// marks it to go as soon as one is; meanwhile it keeps growing.
	requestFlush := func(reason string) {
		if inFlight < writer.options.MaxConcurrentFlushes {
			dispatch(reason)
			return
		}
		stopTimer()
		pending = reason
	}
	waitForFlusher := func() {
		for inFlight >= writer.options.MaxConcurrentFlushes {
			settle(<-finished)
		}
	}
	for {
		select {
		case command := <-writer.commands:
			if command.close != nil {
				closing = true
				waitForFlusher()
				dispatch(flushReasonClose)
				for inFlight > 0 {
					settle(<-finished)
				}
				command.close <- errors.Join(closeErrors...)
				return
			}
			request := command.request
			if len(events) > 0 && (len(events)+len(request.events) > writer.options.MaxRows || bytes+request.bytes > writer.options.MaxBytes) {
				reason := flushReasonRows
				if bytes+request.bytes > writer.options.MaxBytes {
					reason = flushReasonBytes
				}
				waitForFlusher()
				dispatch(reason)
			}
			requests = append(requests, request)
			events = append(events, request.events...)
			bytes += request.bytes
			switch {
			case len(events) >= writer.options.MaxRows:
				requestFlush(flushReasonRows)
			case bytes >= writer.options.MaxBytes:
				requestFlush(flushReasonBytes)
			case writer.options.ExpectedProducers > 0 && len(requests)+inFlightRequests >= writer.options.ExpectedProducers:
				// Every producer is now blocked on this writer: waiting longer
				// cannot add a row, only latency.
				requestFlush(flushReasonProducers)
			case timer == nil && pending == "":
				timer = time.NewTimer(writer.options.FlushInterval)
				timerChannel = timer.C
			}
		case result := <-finished:
			settle(result)
			if pending != "" {
				dispatch(pending)
			}
		case <-timerChannel:
			timer = nil
			timerChannel = nil
			requestFlush(flushReasonTimer)
		}
	}
}

// flush writes one batch, reports the outcome to every waiting producer and
// only then queues the best-effort usage and queryable notifications, so they
// never delay a Kafka offset commit.
func (writer *BufferedClickHouseWriter) flush(ctx context.Context, batch writerBatch) error {
	token := eventBatchToken(batch.events)
	err := writer.insertWithRetry(ctx, token, batch.events)
	for _, request := range batch.requests {
		request.result <- err
	}
	if err == nil {
		writer.queueSideEffects(ctx, sideEffect{token: token, events: batch.events})
	}
	return err
}

func (writer *BufferedClickHouseWriter) queueSideEffects(ctx context.Context, effect sideEffect) {
	if !writer.options.RecordUsage && writer.options.ConnectionStatus == nil {
		return
	}
	select {
	case writer.sideEffects <- effect:
	default:
		// The queue is full: do the work here rather than lose usage records.
		writer.applySideEffects(ctx, effect, true)
	}
}

func (writer *BufferedClickHouseWriter) runSideEffects(ctx context.Context) {
	defer writer.sideEffectsWG.Done()
	for effect := range writer.sideEffects {
		writer.applySideEffects(ctx, effect, false)
	}
}

func (writer *BufferedClickHouseWriter) applySideEffects(ctx context.Context, effect sideEffect, synchronous bool) {
	started := time.Now()
	writer.recordAcceptedUsage(ctx, effect.token, effect.events)
	writer.markQueryable(ctx, effect.events)
	writer.notifyRealtime(ctx, effect.events)
	if writer.flushObserver != nil {
		writer.flushObserver.ObserveClickHouseSideEffects(time.Since(started), synchronous)
	}
}

// insertSettings deduplicate a retried or redelivered batch, including the
// blocks its materialized views derive, so rollups never count it twice.
func (writer *BufferedClickHouseWriter) insertSettings(token string) clickhouse.Settings {
	settings := clickhouse.Settings{
		"insert_deduplicate": 1, "insert_deduplication_token": token, "insert_distributed_sync": 1,
		"deduplicate_blocks_in_dependent_materialized_views": 1,
	}
	if writer.options.ParallelViews {
		settings["parallel_view_processing"] = 1
	}
	return settings
}

func (writer *BufferedClickHouseWriter) insertWithRetry(parent context.Context, token string, events []event.CanonicalEvent) error {
	started := time.Now()
	var lastErr error
	for attempt := 1; attempt <= writer.options.MaxAttempts; attempt++ {
		ctx, cancel := context.WithTimeout(parent, writer.options.AttemptTimeout)
		ctx = clickhouse.Context(ctx, clickhouse.WithSettings(writer.insertSettings(token)))
		lastErr = writer.insert(ctx, events)
		cancel()
		if lastErr == nil {
			if writer.options.Observer != nil {
				writer.options.Observer.ObserveClickHouseBatch(len(events), time.Since(started), nil)
			}
			return nil
		}
		if attempt < writer.options.MaxAttempts {
			time.Sleep(time.Duration(attempt*attempt) * 100 * time.Millisecond)
		}
	}
	err := fmt.Errorf("insert ClickHouse event batch after %d attempts: %w", writer.options.MaxAttempts, lastErr)
	if writer.options.Observer != nil {
		writer.options.Observer.ObserveClickHouseBatch(len(events), time.Since(started), err)
	}
	return err
}

func (writer *BufferedClickHouseWriter) markQueryable(ctx context.Context, events []event.CanonicalEvent) {
	if writer.options.ConnectionStatus == nil {
		return
	}
	latestByProject := make(map[uuid.UUID]time.Time)
	for _, current := range events {
		if latest, ok := latestByProject[current.ProjectID]; !ok || current.ReceivedAt.After(latest) {
			latestByProject[current.ProjectID] = current.ReceivedAt
		}
	}
	for projectID, receivedAt := range latestByProject {
		_ = writer.options.ConnectionStatus.MarkEventQueryable(ctx, projectID, receivedAt)
	}
}

func (writer *BufferedClickHouseWriter) notifyRealtime(ctx context.Context, events []event.CanonicalEvent) {
	if writer.options.RealtimePublisher == nil {
		return
	}
	type projectBatch struct {
		count    int
		hasError bool
	}
	batches := make(map[uuid.UUID]*projectBatch)
	for _, current := range events {
		entry, ok := batches[current.ProjectID]
		if !ok {
			entry = &projectBatch{}
			batches[current.ProjectID] = entry
		}
		entry.count++
		if current.EventType == event.EventTypeError {
			entry.hasError = true
		}
	}
	for projectID, entry := range batches {
		_ = writer.options.RealtimePublisher.PublishBatch(ctx, projectID, entry.count, entry.hasError)
	}
}

func (writer *BufferedClickHouseWriter) insert(ctx context.Context, events []event.CanonicalEvent) error {
	batch, err := writer.connection.PrepareBatch(ctx, insertEventsQuery)
	if err != nil {
		return err
	}
	defer func() { _ = batch.Close() }()
	for _, current := range events {
		if err := batch.Append(
			current.ProjectID, current.EventID, string(current.EventType), current.Timestamp, current.ReceivedAt,
			current.RawExpiresAt, current.AggregateExpiresAt,
			current.Environment, current.Release, current.Dist, current.SessionID, current.AnonymousUserID, current.UserID, current.PageID,
			current.PageURL, current.PageURLNormalized, current.Route, current.Referrer, current.Title, current.NavigationType,
			current.SDKName, current.SDKVersion, current.SchemaVersion, current.SampleRate, current.Browser, current.BrowserVersion,
			current.OS, current.OSVersion, current.DeviceType, current.Country, current.TraceID, current.SpanID,
			current.ErrorType, current.ErrorMessage, current.ErrorStack, current.ErrorMechanism, current.Fingerprint, current.FingerprintVersion, current.Handled, current.ErrorRepeatCount,
			current.APIMethod, current.APIURLNormalized, current.APIStatus, current.APIFailure, current.DurationMS, current.TransferSize,
			current.MetricName, current.MetricValue, current.MetricDelta, current.MetricRating, current.CustomName,
			current.Attributes, current.Measurements, current.Breadcrumbs, current.IngestFlags,
			current.LogLevel, current.LogMessage, current.LogLogger,
			nonNilHeaders(current.APIRequestHeaders), nonNilHeaders(current.APIResponseHeaders),
			current.APIRequestBody, current.APIResponseBody,
			current.ResourceType, current.ResourceURL, current.ResourceHost, current.ResourceStatus,
			current.ResourceEncodedBodySize, current.ResourceCacheHit, current.ResourceSuccess,
			current.City, current.Latitude, current.Longitude,
		); err != nil {
			return err
		}
	}
	return batch.Send()
}

// nonNilHeaders gives the driver an empty map rather than a nil one, which most
// rows have: nothing is captured unless a project opted an endpoint in.
func nonNilHeaders(headers map[string]string) map[string]string {
	if headers == nil {
		return map[string]string{}
	}
	return headers
}

func eventBatchToken(events []event.CanonicalEvent) string {
	digest := sha256.New()
	for _, current := range events {
		_, _ = digest.Write(current.ProjectID[:])
		_, _ = digest.Write(current.EventID[:])
	}
	return fmt.Sprintf("openrum-%x", digest.Sum(nil))
}

func estimateEventsBytes(events []event.CanonicalEvent) int {
	total := 0
	for _, current := range events {
		total += estimateEventBytes(current)
	}
	return total
}

func estimateEventBytes(current event.CanonicalEvent) int {
	total := 512 + len(current.PageURL) + len(current.PageURLNormalized) + len(current.Title) +
		len(current.ErrorMessage) + len(current.ErrorStack) + len(current.APIURLNormalized) + len(current.LogMessage) + len(current.LogLogger) +
		len(current.APIRequestBody) + len(current.APIResponseBody) + len(current.ResourceURL) + len(current.ResourceHost)
	for key, value := range current.Attributes {
		total += len(key) + len(value)
	}
	for _, headers := range []map[string]string{current.APIRequestHeaders, current.APIResponseHeaders} {
		for key, value := range headers {
			total += len(key) + len(value)
		}
	}
	for _, breadcrumb := range current.Breadcrumbs {
		total += len(breadcrumb)
	}
	return total
}
