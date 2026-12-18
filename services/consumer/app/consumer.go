package app

import (
	"context"
	"database/sql"
	"errors"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"openrum/internal/config"
	"openrum/internal/ingest"
	"openrum/internal/metadata"
	"openrum/internal/observability"
	"openrum/internal/realtime"
	consumerservice "openrum/services/consumer/internal"
)

// RegisterMetrics registers all consumer Prometheus collectors on registry.
func RegisterMetrics(registry *observability.MetricsRegistry, kafkaRetention time.Duration) error {
	_, err := consumerservice.NewMetrics(registry, kafkaRetention)
	return err
}

// Options configures optional shared dependencies when embedding the consumer
// pipeline into another process (such as the All-in-One server). Any nil
// dependency is created and closed by Start itself.
type Options struct {
	Database    *sql.DB
	RedisClient *redis.Client
}

// Start launches the Kafka-to-ClickHouse consumer workers and returns a
// shutdown function that stops fetching, flushes buffered batches, and closes
// resources owned by this call.
func Start(
	ctx context.Context,
	configuration config.Config,
	logger zerolog.Logger,
	registry *observability.MetricsRegistry,
	options Options,
) (func() error, error) {
	metrics, err := consumerservice.NewMetrics(registry, configuration.KafkaRetention)
	if err != nil {
		return nil, err
	}
	connectCtx, cancelConnect := context.WithTimeout(ctx, 5*time.Second)
	defer cancelConnect()

	var ownClosers []func() error
	closeOwned := func() error {
		var errs []error
		for i := len(ownClosers) - 1; i >= 0; i-- {
			errs = append(errs, ownClosers[i]())
		}
		return errors.Join(errs...)
	}

	// More workers can fill shared ClickHouse batches across Kafka partitions.
	// Keep the default conservative; size this against partition count and CPU.
	workerCount := configuration.ConsumerWorkers
	writerOptions := consumerservice.DefaultClickHouseWriterOptions()
	// With every worker waiting on the writer the batch is flushed at once, so
	// the interval only bounds latency when some workers are idle.
	writerOptions.FlushInterval = configuration.ConsumerFlushInterval
	writerOptions.ExpectedProducers = workerCount
	if configuration.ConsumerMaxBatchRows > 0 {
		writerOptions.MaxRows = configuration.ConsumerMaxBatchRows
	}
	writerOptions.ParallelViews = configuration.ConsumerParallelViews
	writerOptions.Observer = metrics
	writerOptions.RecordUsage = true

	redisClient := options.RedisClient
	if redisClient == nil {
		redisClient = redis.NewClient(&redis.Options{Addr: configuration.RedisAddress, ContextTimeoutEnabled: true})
		ownClosers = append(ownClosers, redisClient.Close)
	}
	writerOptions.ConnectionStatus = ingest.NewRedisConnectionStatus(redisClient)
	writerOptions.RealtimePublisher = realtime.NewRedisBroker(redisClient)

	metadataDatabase := options.Database
	if metadataDatabase == nil {
		metadataDatabase, err = metadata.OpenPostgres(connectCtx, configuration.PostgresDSN)
		if err != nil {
			_ = closeOwned()
			return nil, err
		}
		ownClosers = append(ownClosers, metadataDatabase.Close)
	}

	writer, err := consumerservice.OpenBufferedClickHouseWriter(connectCtx, configuration.ClickHouseDSN, writerOptions)
	if err != nil {
		_ = closeOwned()
		return nil, err
	}

	retentionPolicies := consumerservice.NewCachedRetentionPolicyProvider(
		metadata.NewProjectConfigRepository(metadataDatabase), configuration.SystemSettings, 30*time.Second,
	)
	// Shared across workers so one project's settings are compiled once, not
	// once per worker goroutine.
	inboundFilters := consumerservice.NewCachedFilterSettingsProvider(
		metadata.NewProjectFilterRepository(metadataDatabase), 30*time.Second,
	)
	filterStats := consumerservice.NewFilterStats(ctx, writer, retentionPolicies, logger)
	processingRules := consumerservice.NewCachedProcessingSettingsProvider(
		metadata.NewProjectProcessingRepository(metadataDatabase), 30*time.Second,
	)
	apiCapture := consumerservice.NewCachedAPICaptureSettingsProvider(
		metadata.NewProjectCaptureRepository(metadataDatabase), 30*time.Second,
	)
	deadLetters := consumerservice.NewKafkaDeadLetterSink(configuration.KafkaBrokers, configuration.KafkaEventTopic+".dlq")
	workerCtx, cancelWorkers := context.WithCancel(ctx)
	consumers := make([]*consumerservice.Consumer, 0, workerCount)
	var workers sync.WaitGroup
	for range workerCount {
		source := consumerservice.NewKafkaMessageSource(configuration.KafkaBrokers, configuration.KafkaEventTopic, "openrum-consumer-v1")
		consumer := consumerservice.NewConsumer(source, writer, deadLetters,
			consumerservice.WithMetrics(metrics), consumerservice.WithUsageRecorder(writer),
			consumerservice.WithRetentionPolicies(retentionPolicies),
			consumerservice.WithInboundFilters(inboundFilters),
			consumerservice.WithFilterStats(filterStats),
			consumerservice.WithProcessingRules(processingRules),
			consumerservice.WithAPICapture(apiCapture),
			consumerservice.WithMessageBatching(configuration.ConsumerWorkerBatchRows, configuration.ConsumerWorkerLinger))
		consumers = append(consumers, consumer)
		workers.Add(1)
		go func() {
			defer workers.Done()
			if runErr := consumer.Run(workerCtx); runErr != nil {
				logger.Error().Err(runErr).Msg("consumer worker stopped")
			}
		}()
	}

	return func() error {
		cancelWorkers()
		closeErrors := make([]error, 0, len(consumers)+3)
		for _, consumer := range consumers {
			closeErrors = append(closeErrors, consumer.Close())
		}
		workers.Wait()
		filterStats.Close()
		closeErrors = append(closeErrors, deadLetters.Close(), writer.Close(), closeOwned())
		return errors.Join(closeErrors...)
	}, nil
}
