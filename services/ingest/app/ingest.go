package app

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"openrum/internal/clientip"
	"openrum/internal/config"
	openrumcrypto "openrum/internal/crypto"
	"openrum/internal/geo"
	"openrum/internal/geo/ipdb"
	"openrum/internal/httpx"
	"openrum/internal/ingest"
	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/internal/observability"
	"openrum/internal/sourcemap"
	"openrum/internal/storagepressure"
	ingestservice "openrum/services/ingest/internal"
)

// RegisterMetrics registers all ingest Prometheus collectors on registry.
func RegisterMetrics(registry *observability.MetricsRegistry) error {
	_, err := ingestservice.NewMetrics(registry)
	return err
}

// Options configures optional shared dependencies when embedding ingest routes
// into another process (such as the All-in-One server). Any nil dependency is
// created and closed by RegisterRoutes itself.
type Options struct {
	Database                 *sql.DB
	RedisClient              *redis.Client
	Producer                 *ingest.KafkaProducer
	PressureMonitor          *storagepressure.Monitor
	ObjectStorage            *sourcemap.SwitchableStorage
	SkipPressureMetrics      bool
	DisableInternalTestEvent bool
}

// RegisterRoutes wires the RUM ingest HTTP routes onto router and returns a
// cleanup function closing any resources owned by this call.
func RegisterRoutes(
	ctx context.Context,
	router *httpx.Router,
	configuration config.Config,
	logger zerolog.Logger,
	registry *observability.MetricsRegistry,
	options Options,
) (func() error, error) {
	connectCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	var ownClosers []func() error
	closeOwned := func() error {
		var errs []error
		for i := len(ownClosers) - 1; i >= 0; i-- {
			errs = append(errs, ownClosers[i]())
		}
		return errors.Join(errs...)
	}

	database := options.Database
	if database == nil {
		var err error
		database, err = metadata.OpenPostgres(connectCtx, configuration.PostgresDSN)
		if err != nil {
			return nil, err
		}
		ownClosers = append(ownClosers, database.Close)
	}

	redisClient := options.RedisClient
	if redisClient == nil {
		redisClient = redis.NewClient(&redis.Options{Addr: configuration.RedisAddress, ContextTimeoutEnabled: true})
		ownClosers = append(ownClosers, redisClient.Close)
	}

	producer := options.Producer
	if producer == nil {
		producer = ingest.NewKafkaProducer(configuration.KafkaBrokers, configuration.KafkaEventTopic)
		ownClosers = append(ownClosers, producer.Close)
	}

	authenticator := ingest.NewCachedAuthenticator(metadata.NewProjectKeyRepository(database))
	limiter := ingest.NewRedisRateLimiter(redisClient)
	connectionStatus := ingest.NewRedisConnectionStatus(redisClient)

	metrics, err := ingestservice.NewMetrics(registry)
	if err != nil {
		_ = closeOwned()
		return nil, err
	}

	handlerOptions := []ingestservice.HandlerOption{
		ingestservice.WithMetrics(metrics),
		ingestservice.WithConnectionStatus(connectionStatus),
	}

	var pressureMonitor *storagepressure.Monitor
	if configuration.StoragePressure.Enabled {
		pressureMonitor = options.PressureMonitor
		if pressureMonitor == nil {
			if configuration.ClickHouseDSN == "" {
				_ = closeOwned()
				return nil, errors.New("CLICKHOUSE_DSN is required when the storage-pressure guard is enabled")
			}
			clickHouse, openErr := migrate.OpenClickHouse(configuration.ClickHouseDSN)
			if openErr != nil {
				_ = closeOwned()
				return nil, openErr
			}
			ownClosers = append(ownClosers, clickHouse.Close)
			pressureMonitor = storagepressure.NewMonitor(
				storagepressure.SQLCapacityReader{Database: clickHouse}, configuration.StoragePressure,
			)
			if !options.SkipPressureMetrics {
				if registerErr := storagepressure.RegisterMetrics(registry, pressureMonitor); registerErr != nil {
					_ = closeOwned()
					return nil, registerErr
				}
			}
			go pressureMonitor.Run(ctx)
		} else if !options.SkipPressureMetrics {
			if registerErr := storagepressure.RegisterMetrics(registry, pressureMonitor); registerErr != nil {
				_ = closeOwned()
				return nil, registerErr
			}
		}
		handlerOptions = append(handlerOptions, ingestservice.WithStoragePressureGate(pressureMonitor))
	}

	objectStorage := options.ObjectStorage
	if objectStorage == nil {
		var storageSecrets sourcemap.ManagedStorageSource
		if configuration.AllowManagedSecrets {
			keyring, keyErr := openrumcrypto.NewKeyring(configuration.ManagedSecretsKeyID, openrumcrypto.Key{
				ID: configuration.ManagedSecretsKeyID, Material: configuration.ManagedSecretsMasterKey,
			})
			if keyErr != nil {
				_ = closeOwned()
				return nil, keyErr
			}
			storageSecrets = metadata.NewInstanceSecretRepository(database, keyring)
		}
		objectStorage = sourcemap.NewSwitchableStorage(nil, nil)
		refresher := sourcemap.NewStorageRefresher(objectStorage, configuration, storageSecrets)
		if _, refreshErr := refresher.Refresh(connectCtx); refreshErr != nil {
			logger.Error().Err(refreshErr).Msg("object storage could not be loaded for ingest; session replay waits for it")
		}
		refreshCtx, cancelRefresh := context.WithCancel(ctx)
		ownClosers = append(ownClosers, func() error { cancelRefresh(); return nil })
		go refresher.Run(refreshCtx, sourcemap.StorageRefreshInterval, func(err error) {
			logger.Error().Err(err).Msg("ingest object storage refresh failed")
		})
	}

	// A development stack has no edge to declare, and the peer address of a
	// request from the host to a published port differs by platform, so trust
	// there is decided by the environment rather than by address.
	countries := geo.NewForDevelopment(configuration.GeoCountryHeader)
	if configuration.AppEnv != "development" {
		countries, err = geo.New(configuration.GeoCountryHeader, configuration.GeoTrustedProxies)
		if err != nil {
			_ = closeOwned()
			return nil, err
		}
	}

	if configuration.GeoIPCityDatabasePath != "" {
		cityStarted := time.Now()
		cityDB, cityErr := geo.OpenCityMMDB(configuration.GeoIPCityDatabasePath)
		if cityErr != nil {
			logger.Error().Err(cityErr).Str("path", configuration.GeoIPCityDatabasePath).
				Msg("optional city GeoIP database unavailable; falling back to country-level resolution")
		} else {
			ownClosers = append(ownClosers, cityDB.Close)
			countries.WithCityLookup(cityDB)
			logger.Info().Str("path", configuration.GeoIPCityDatabasePath).Str("database_type", cityDB.DatabaseType()).
				Dur("load", time.Since(cityStarted)).Msg("loaded optional city GeoIP database")
		}
	}

	if configuration.GeoIPDatabaseEnabled {
		// The table is compiled into the binary and decoded once, so a
		// deployment resolves countries with no download and no network.
		// A table that cannot be decoded is a build defect; Ingest keeps
		// accepting events and stores ZZ rather than refusing to start.
		loadStarted := time.Now()
		table, loadErr := ipdb.Embedded()
		if loadErr != nil {
			logger.Error().Err(loadErr).Msg("built-in IP country database unavailable; countries resolve from the trusted header only")
		} else {
			ipv4, ipv6 := table.Ranges()
			logger.Info().Str("source", table.Source).Int("ipv4_ranges", ipv4).Int("ipv6_ranges", ipv6).
				Int("memory_bytes", table.MemoryBytes()).Dur("load", time.Since(loadStarted)).
				Msg("loaded built-in IP country database (IP Geolocation by DB-IP, CC BY 4.0)")
			countries.WithLookup(table)
		}
	}

	// Declaring the edge is opt-in and has no development relaxation: unlike a
	// country, the rate-limit identity is what keeps one caller from occupying
	// the whole limit, so an undeclared edge keeps the identity on the socket
	// peer rather than believing a header.
	callers, err := clientip.New(configuration.IngestTrustedProxies)
	if err != nil {
		_ = closeOwned()
		return nil, err
	}
	handlerOptions = append(handlerOptions, ingestservice.WithGeoResolver(countries), ingestservice.WithClientIPResolver(callers))
	handler := ingestservice.NewHandler(authenticator, limiter, ingestservice.NewKafkaAcceptor(producer), logger, handlerOptions...)
	router.Handle("POST /ingest/v1/envelope", http.HandlerFunc(handler.ServeHTTP))
	router.Handle("OPTIONS /ingest/v1/envelope", http.HandlerFunc(handler.ServeHTTP))

	replayOptions := []ingestservice.ReplayHandlerOption{
		ingestservice.WithReplayClientIPResolver(callers),
	}
	if pressureMonitor != nil {
		replayOptions = append(replayOptions, ingestservice.WithReplayStoragePressureGate(pressureMonitor))
	}
	replayHandler := ingestservice.NewReplayHandler(
		authenticator,
		limiter,
		metadata.NewProjectReplayRepository(database),
		metadata.NewProjectConfigRepository(database),
		configuration.SystemSettings,
		metadata.NewReplayRepository(database),
		objectStorage,
		logger,
		replayOptions...,
	)
	router.Handle("POST /ingest/v1/replay", http.HandlerFunc(replayHandler.ServeHTTP))
	router.Handle("OPTIONS /ingest/v1/replay", http.HandlerFunc(replayHandler.ServeHTTP))
	if !options.DisableInternalTestEvent {
		internalTestEventHandler := ingestservice.NewInternalTestEventHandler(producer, logger)
		router.Handle("POST /internal/v1/test-event", internalTestEventHandler)
	}
	return closeOwned, nil
}
