package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"openrum/internal/chtopology"
	"openrum/internal/config"
	"openrum/internal/httpx"
	"openrum/internal/ingest"
	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/internal/observability"
	"openrum/internal/service"
	"openrum/internal/storagepressure"
	"openrum/internal/webstatic"
	"openrum/migrations"
	apiapp "openrum/services/api/app"
	consumerapp "openrum/services/consumer/app"
	ingestapp "openrum/services/ingest/app"
	workerapp "openrum/services/worker/app"
)

var (
	version   = "development"
	startedAt = time.Now().UTC()
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "reset-password" {
		if err := apiapp.RunResetPasswordCommand(context.Background(), os.Args[2:]); err != nil {
			fmt.Fprintf(os.Stderr, "openrum-server reset-password: %v\n", err)
			os.Exit(1)
		}
		return
	}
	// Allow up to 120s for 8-16 MiB source map multipart uploads through /api/*.
	opts := service.ServerOptions{
		ReadTimeout:  120 * time.Second,
		WriteTimeout: 120 * time.Second,
	}
	if err := service.MainWithOptions(config.ServiceAll, registerAll, opts); err != nil {
		log.Fatal(err)
	}
}

func registerAll(
	ctx context.Context,
	router *httpx.Router,
	configuration config.Config,
	logger zerolog.Logger,
	metrics *observability.MetricsRegistry,
) (func() error, error) {
	connectCtx, cancelConnect := context.WithTimeout(ctx, 5*time.Second)
	defer cancelConnect()

	database, err := metadata.OpenPostgres(connectCtx, configuration.PostgresDSN)
	if err != nil {
		return nil, err
	}
	clickHouse, err := migrate.OpenClickHouse(configuration.ClickHouseDSN)
	if err != nil {
		_ = database.Close()
		return nil, err
	}
	if err := clickHouse.PingContext(connectCtx); err != nil {
		_ = clickHouse.Close()
		_ = database.Close()
		return nil, err
	}

	var clickHouseTopology chtopology.Topology
	if configuration.AutoMigrate {
		migratePostgres, migErr := migrate.OpenPostgres(configuration.PostgresDSN)
		if migErr != nil {
			_ = clickHouse.Close()
			_ = database.Close()
			return nil, migErr
		}
		migrateCtx, cancelMigrate := context.WithTimeout(ctx, 2*time.Minute)
		clickHouseTopology, err = migrate.UpAll(migrateCtx, migratePostgres, clickHouse, migrations.Files, migrate.ClickHouseOptions{
			Topology: configuration.ClickHouseTopology,
			Cluster:  configuration.ClickHouseCluster,
		})
		cancelMigrate()
		_ = migratePostgres.Close()
		if err != nil {
			_ = clickHouse.Close()
			_ = database.Close()
			return nil, fmt.Errorf("auto-migrate: %w", err)
		}
		logger.Info().Str("clickhouse_topology", string(clickHouseTopology.Mode)).Msg("startup migrations applied")
	} else {
		clickHouseTopology, err = chtopology.Resolve(connectCtx, clickHouse, configuration.ClickHouseTopology, configuration.ClickHouseCluster)
		if err != nil {
			_ = clickHouse.Close()
			_ = database.Close()
			return nil, err
		}
	}

	redisClient := redis.NewClient(&redis.Options{Addr: configuration.RedisAddress, ContextTimeoutEnabled: true})
	producer := ingest.NewKafkaProducer(configuration.KafkaBrokers, configuration.KafkaEventTopic)

	// Detach background loops from the signal context so service.Run shuts down
	// the HTTP listener first, then calls our cleanup in strict order:
	// consumer flush -> worker stop -> background monitors -> shared clients.
	bgCtx, cancelBG := context.WithCancel(context.WithoutCancel(ctx))

	closeBase := func() error {
		cancelBG()
		return errors.Join(producer.Close(), redisClient.Close(), clickHouse.Close(), database.Close())
	}

	pressureMonitor := storagepressure.NewMonitor(
		storagepressure.SQLCapacityReader{Database: clickHouse}, configuration.StoragePressure,
	)
	if err := storagepressure.RegisterMetrics(metrics, pressureMonitor); err != nil {
		_ = closeBase()
		return nil, err
	}
	go pressureMonitor.Run(bgCtx)

	closeAPI, err := apiapp.RegisterRoutes(bgCtx, router, configuration, logger, metrics, apiapp.Options{
		Database:            database,
		ClickHouse:          clickHouse,
		ClickHouseTopology:  &clickHouseTopology,
		RedisClient:         redisClient,
		PressureMonitor:     pressureMonitor,
		TestEventPublisher:  producer,
		SkipAutoMigrate:     true,
		SkipPressureMetrics: true,
		Version:             version,
		StartedAt:           startedAt,
	})
	if err != nil {
		_ = closeBase()
		return nil, fmt.Errorf("register api: %w", err)
	}

	closeIngest, err := ingestapp.RegisterRoutes(bgCtx, router, configuration, logger, metrics, ingestapp.Options{
		Database:                 database,
		RedisClient:              redisClient,
		Producer:                 producer,
		PressureMonitor:          pressureMonitor,
		SkipPressureMetrics:      true,
		DisableInternalTestEvent: true,
	})
	if err != nil {
		_ = closeAPI()
		_ = closeBase()
		return nil, fmt.Errorf("register ingest: %w", err)
	}

	router.Handle("/", webstatic.NewHandler(configuration.PublicDir))

	stopConsumer, err := consumerapp.Start(bgCtx, configuration, logger, metrics, consumerapp.Options{
		Database:    database,
		RedisClient: redisClient,
	})
	if err != nil {
		_ = closeIngest()
		_ = closeAPI()
		_ = closeBase()
		return nil, fmt.Errorf("start consumer: %w", err)
	}

	stopWorker, err := workerapp.Start(bgCtx, configuration, logger, workerapp.Options{
		Database:           database,
		ClickHouse:         clickHouse,
		ClickHouseTopology: &clickHouseTopology,
		RedisClient:        redisClient,
	})
	if err != nil {
		_ = stopConsumer()
		_ = closeIngest()
		_ = closeAPI()
		_ = closeBase()
		return nil, fmt.Errorf("start worker: %w", err)
	}

	return orderedShutdown(
		stopConsumer,
		stopWorker,
		func() error { cancelBG(); return nil },
		closeIngest,
		closeAPI,
		producer.Close,
		redisClient.Close,
		clickHouse.Close,
		database.Close,
	), nil
}

// orderedShutdown runs shutdown steps sequentially so upstream pipelines
// (consumer flush, worker loops) finish before shared clients are closed.
func orderedShutdown(steps ...func() error) func() error {
	return func() error {
		var errs []error
		for _, step := range steps {
			if step == nil {
				continue
			}
			if err := step(); err != nil {
				errs = append(errs, err)
			}
		}
		return errors.Join(errs...)
	}
}
