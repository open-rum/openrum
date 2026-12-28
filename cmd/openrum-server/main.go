package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"openrum/internal/apicmd"
	"openrum/internal/chtopology"
	"openrum/internal/config"
	"openrum/internal/consumercmd"
	"openrum/internal/httpx"
	"openrum/internal/ingest"
	"openrum/internal/ingestcmd"
	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/internal/migratecmd"
	"openrum/internal/observability"
	"openrum/internal/service"
	"openrum/internal/sourcemap"
	"openrum/internal/storagepressure"
	"openrum/internal/webstatic"
	"openrum/internal/workercmd"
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

// The image exposes legacy paths as symlinks. Only the explicit openrum
// entry point consumes a subcommand; existing commands keep all their args.
func command(name string, args []string) (string, []string) {
	switch filepath.Base(name) {
	case "openrum":
		if len(args) == 0 {
			return "", nil
		}
		return args[0], args[1:]
	case "api", "ingest", "consumer", "worker", "migrate":
		return filepath.Base(name), args
	default:
		// Preserve go run and standalone server builds with custom output names.
		return "server", args
	}
}

func main() {
	mode, args := command(os.Args[0], os.Args[1:])
	switch mode {
	case "api":
		apicmd.Main(version, args)
	case "ingest":
		ingestcmd.Main()
	case "consumer":
		consumercmd.Main()
	case "worker":
		workercmd.Main()
	case "migrate":
		migratecmd.Main(args)
	case "server":
		runServer(args)
	default:
		log.Fatal("usage: openrum <server|api|ingest|consumer|worker|migrate> [args...]")
	}
}

func runServer(args []string) {
	if len(args) > 0 && args[0] == "reset-password" {
		if err := apiapp.RunResetPasswordCommand(context.Background(), args[1:]); err != nil {
			fmt.Fprintf(os.Stderr, "openrum-server reset-password: %v\n", err)
			os.Exit(1)
		}
		return
	}
	if err := service.MainWithOptions(config.ServiceAll, registerAll, service.LargeRequestServerOptions()); err != nil {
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

	sharedObjectStorage := sourcemap.NewSwitchableStorage(nil, nil)

	closeAPI, err := apiapp.RegisterRoutes(bgCtx, router, configuration, logger, metrics, apiapp.Options{
		Database:            database,
		ClickHouse:          clickHouse,
		ClickHouseTopology:  &clickHouseTopology,
		RedisClient:         redisClient,
		PressureMonitor:     pressureMonitor,
		ObjectStorage:       sharedObjectStorage,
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
		ObjectStorage:            sharedObjectStorage,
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
		ObjectStorage:      sharedObjectStorage,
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
