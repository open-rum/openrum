package app

import (
	"context"
	"database/sql"
	"errors"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"openrum/internal/chtopology"
	"openrum/internal/config"
	openrumcrypto "openrum/internal/crypto"
	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/internal/servicehealth"
	"openrum/internal/sourcemap"
	worker "openrum/services/worker/internal"
)

// Options configures optional shared dependencies when embedding the worker
// background loops into another process (such as the All-in-One server). Any
// nil dependency is created and closed by Start itself.
type Options struct {
	Database           *sql.DB
	ClickHouse         *sql.DB
	ClickHouseTopology *chtopology.Topology
	RedisClient        *redis.Client
	ObjectStorage      *sourcemap.SwitchableStorage
}

// Start launches all background worker loops and returns a shutdown function
// that cancels them, waits for them to stop, and closes any owned resources.
func Start(ctx context.Context, configuration config.Config, logger zerolog.Logger, options Options) (func() error, error) {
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

	clickHouse := options.ClickHouse
	if clickHouse == nil {
		var err error
		clickHouse, err = migrate.OpenClickHouse(configuration.ClickHouseDSN)
		if err != nil {
			_ = closeOwned()
			return nil, err
		}
		ownClosers = append(ownClosers, clickHouse.Close)
	}

	var clickHouseTopology chtopology.Topology
	if options.ClickHouseTopology != nil {
		clickHouseTopology = *options.ClickHouseTopology
	} else {
		var err error
		clickHouseTopology, err = chtopology.Resolve(connectCtx, clickHouse, configuration.ClickHouseTopology, configuration.ClickHouseCluster)
		if err != nil {
			_ = closeOwned()
			return nil, err
		}
	}

	// Channel configs and the managed object storage secret are sealed with the
	// Instance master key. Without it, breaches are still recorded and shown in
	// the Console, and each delivery is logged as secrets_unavailable so the
	// Console can say why nothing arrived.
	var channelOpener worker.ChannelOpener
	var storageSecrets sourcemap.ManagedStorageSource
	if configuration.AllowManagedSecrets {
		keyring, keyErr := openrumcrypto.NewKeyring(configuration.ManagedSecretsKeyID, openrumcrypto.Key{
			ID: configuration.ManagedSecretsKeyID, Material: configuration.ManagedSecretsMasterKey,
		})
		if keyErr != nil {
			_ = closeOwned()
			return nil, keyErr
		}
		channelOpener = keyring
		storageSecrets = metadata.NewInstanceSecretRepository(database, keyring)
	}

	// Storage follows the same managed-or-deployment configuration as the API,
	// and is refreshed so a Console change reaches this replica too. Every job
	// holds the switcher, never a concrete client.
	storage := options.ObjectStorage
	var refresher *sourcemap.StorageRefresher
	if storage == nil {
		storage = sourcemap.NewSwitchableStorage(nil, nil)
		refresher = sourcemap.NewStorageRefresher(storage, configuration, storageSecrets)
		if _, err := refresher.Refresh(connectCtx); err != nil {
			logger.Error().Err(err).Msg("object storage could not be loaded; source map processing waits for it")
		}
	}

	workerCtx, cancelWorkers := context.WithCancel(ctx)
	var workers sync.WaitGroup
	spawn := func(fn func()) {
		workers.Add(1)
		go func() {
			defer workers.Done()
			fn()
		}()
	}

	if refresher != nil {
		// Without managed secrets the poll is a no-op once loaded, but it still
		// retries a deployment configuration whose client failed to build.
		spawn(func() {
			refresher.Run(workerCtx, sourcemap.StorageRefreshInterval, func(err error) {
				logger.Error().Err(err).Msg("object storage refresh failed")
			})
		})
	}

	if storage.State() == sourcemap.StorageNotConfigured {
		logger.Info().Msg("object storage is not configured; source map processing is paused until it is")
	}
	deletionJob := worker.NewProjectDeletionJob(worker.NewPostgresProjectDeletionStore(database), worker.NewClickHouseProjectDeleter(clickHouse, clickHouseTopology), storage)
	dataPurgeJob := worker.NewProjectDataPurgeJob(worker.NewPostgresProjectDataPurgeStore(database), worker.NewClickHouseProjectDeleter(clickHouse, clickHouseTopology), storage)
	retentionJob := worker.NewRetentionCleanupJob(metadata.NewMaintenanceJobRepository(database), worker.NewClickHouseRetentionCleaner(clickHouse, clickHouseTopology))
	emergencyCleanupJob := worker.NewEmergencyCleanupJob(
		metadata.NewEmergencyCleanupRepository(database),
		worker.NewClickHouseEmergencyPartitionCleaner(clickHouse, clickHouseTopology),
	)
	mapper := sourcemap.NewMapper(sourcemap.NewArtifactCatalog(database), storage, sourcemap.NewCache(256<<20))
	mappings := worker.NewClickHouseMappings(clickHouse)

	spawn(func() { runSourceMapWorker(workerCtx, worker.NewSourceMapJob(mappings, mapper, storage), logger) })
	spawn(func() {
		runSourceMapRemapWorker(workerCtx, worker.NewSourceMapRemapJob(metadata.NewRemapRepository(database), mappings, mapper, storage), logger)
	})
	spawn(func() {
		runSourceMapCleanupWorker(workerCtx, worker.NewSourceMapCleanupJob(worker.NewPostgresSourceMapCleanupStore(database), storage), logger)
	})
	spawn(func() {
		runReplayCleanupWorker(workerCtx, worker.NewReplayCleanupJob(metadata.NewReplayRepository(database), storage), logger)
	})
	spawn(func() { runProjectDeletionWorker(workerCtx, deletionJob, logger) })
	spawn(func() { runProjectDataPurgeWorker(workerCtx, dataPurgeJob, logger) })
	spawn(func() { runRetentionWorker(workerCtx, retentionJob, logger) })
	spawn(func() { runEmergencyCleanupWorker(workerCtx, emergencyCleanupJob, logger) })

	heartbeatRedis := options.RedisClient
	if heartbeatRedis == nil && configuration.RedisAddress != "" {
		heartbeatRedis = redis.NewClient(&redis.Options{Addr: configuration.RedisAddress, ContextTimeoutEnabled: true})
		ownClosers = append(ownClosers, heartbeatRedis.Close)
	}
	if heartbeatRedis != nil {
		spawn(func() {
			runWorkerHeartbeat(workerCtx, heartbeatRedis, servicehealth.WorkerHeartbeatKey(configuration.PublicBaseURL.String()), logger)
		})
	} else {
		logger.Warn().Msg("REDIS_ADDR is missing; worker heartbeat is unavailable")
	}

	alertStore := worker.NewPostgresAlertStore(database)
	alertScheduler := worker.NewAlertScheduler(
		worker.NewPostgresAlertLeader(database),
		worker.NewAlertEvaluator(
			alertStore,
			worker.NewClickHouseAlertMetrics(clickHouse, alertStore),
			alertStore,
			worker.NewChannelDispatcher(alertStore, channelOpener, configuration.PublicBaseURL, func(message string) {
				logger.Warn().Msg(message)
			}),
		),
	)
	spawn(func() { runAlertScheduler(workerCtx, alertScheduler, logger) })

	return func() error {
		cancelWorkers()
		workers.Wait()
		return closeOwned()
	}, nil
}

func runWorkerHeartbeat(ctx context.Context, client servicehealth.WorkerHeartbeatWriter, key string, logger zerolog.Logger) {
	ticker := time.NewTicker(servicehealth.WorkerHeartbeatInterval)
	defer ticker.Stop()
	previouslyFailed := false
	for {
		pulseCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
		err := servicehealth.WriteWorkerHeartbeat(pulseCtx, client, key)
		cancel()
		if err != nil && !errors.Is(err, context.Canceled) && !previouslyFailed {
			logger.Warn().Err(err).Msg("worker heartbeat unavailable")
		} else if err == nil && previouslyFailed {
			logger.Info().Msg("worker heartbeat restored")
		}
		previouslyFailed = err != nil
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func runEmergencyCleanupWorker(ctx context.Context, job *worker.EmergencyCleanupJob, logger zerolog.Logger) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		jobCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		processed, err := job.RunOne(jobCtx)
		cancel()
		if err != nil && !errors.Is(err, context.Canceled) {
			logger.Error().Err(err).Msg("emergency storage cleanup step failed")
		} else if processed {
			logger.Info().Msg("emergency storage cleanup step completed")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// runAlertScheduler keeps the scheduler alive across failures. Run returns on
// the first evaluation error, but a single unreadable metric must not silence
// alerting for the rest of the process lifetime.
func runAlertScheduler(ctx context.Context, scheduler *worker.AlertScheduler, logger zerolog.Logger) {
	for {
		if err := scheduler.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
			logger.Error().Err(err).Msg("alert evaluation failed")
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Minute):
		}
	}
}

func runRetentionWorker(ctx context.Context, job *worker.RetentionCleanupJob, logger zerolog.Logger) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		jobCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		processed, err := job.RunOne(jobCtx)
		cancel()
		if err != nil && !errors.Is(err, context.Canceled) {
			logger.Error().Err(err).Msg("retention cleanup step failed")
		} else if processed {
			logger.Info().Msg("retention cleanup step completed")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func runProjectDeletionWorker(ctx context.Context, job *worker.ProjectDeletionJob, logger zerolog.Logger) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		jobCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		processed, err := job.RunOne(jobCtx)
		cancel()
		if err != nil && !errors.Is(err, context.Canceled) {
			logger.Error().Err(err).Msg("project deletion failed")
		} else if processed {
			logger.Info().Msg("project deletion completed")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func runProjectDataPurgeWorker(ctx context.Context, job *worker.ProjectDataPurgeJob, logger zerolog.Logger) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		jobCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		processed, err := job.RunOne(jobCtx)
		cancel()
		if err != nil && !errors.Is(err, context.Canceled) {
			logger.Error().Err(err).Msg("project data deletion failed")
		} else if processed {
			logger.Info().Msg("project data deletion step completed")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// runSourceMapRemapWorker drains remap requests one at a time; each request is
// bounded to a few thousand events, so a generous timeout covers the batch.
func runSourceMapRemapWorker(ctx context.Context, job *worker.SourceMapRemapJob, logger zerolog.Logger) {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		for range 10 {
			jobCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
			processed, saved, err := job.RunOne(jobCtx)
			cancel()
			if err != nil && !errors.Is(err, context.Canceled) {
				logger.Warn().Err(err).Int("saved", saved).Msg("source map remap will be retried")
			} else if processed {
				logger.Info().Int("saved", saved).Msg("source map remap completed")
			}
			if !processed || err != nil {
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func runReplayCleanupWorker(ctx context.Context, job *worker.ReplayCleanupJob, logger zerolog.Logger) {
	ticker := time.NewTicker(worker.ReplayCleanupInterval)
	defer ticker.Stop()
	select {
	case <-ctx.Done():
		return
	case <-time.After(45 * time.Second):
	}
	for {
		jobCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		summary, err := job.RunOnce(jobCtx)
		cancel()
		if err != nil && !errors.Is(err, context.Canceled) {
			logger.Warn().Err(err).Msg("session replay cleanup sweep failed")
		} else if summary.DeletedReplays > 0 {
			logger.Info().
				Int("deleted_replays", summary.DeletedReplays).
				Int("deleted_objects", summary.DeletedObjects).
				Msg("session replay cleanup sweep completed")
		}
		if len(summary.RetainedObjects) > 0 {
			logger.Warn().Strs("object_keys", summary.RetainedObjects).
				Msg("object storage refused to delete expired session replay segments (no DeleteObject permission); rely on bucket lifecycle rule for replays/ prefix")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func runSourceMapCleanupWorker(ctx context.Context, job *worker.SourceMapCleanupJob, logger zerolog.Logger) {
	ticker := time.NewTicker(worker.SourceMapCleanupInterval)
	defer ticker.Stop()
	// Wait briefly after startup so storage refresh has completed before the first sweep.
	select {
	case <-ctx.Done():
		return
	case <-time.After(30 * time.Second):
	}
	for {
		jobCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		summary, err := job.RunOnce(jobCtx)
		cancel()
		if err != nil && !errors.Is(err, context.Canceled) {
			logger.Warn().Err(err).Msg("source map cleanup sweep failed")
		} else if summary.DeletedPendingArtifacts > 0 || summary.AbortedUploads > 0 {
			logger.Info().
				Int("deleted_pending_artifacts", summary.DeletedPendingArtifacts).
				Int("deleted_objects", summary.DeletedObjects).
				Int("aborted_uploads", summary.AbortedUploads).
				Msg("source map cleanup sweep completed")
		}
		if len(summary.RetainedObjects) > 0 {
			logger.Warn().Strs("object_keys", summary.RetainedObjects).
				Msg("object storage refused to delete expired source maps (no DeleteObject permission); objects retained in bucket")
		}
		if len(summary.AbortForbidden) > 0 {
			logger.Warn().Strs("object_keys", summary.AbortForbidden).
				Msg("object storage refused to abort expired multipart uploads (no AbortMultipartUpload permission); parts retained until a lifecycle rule removes them")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func runSourceMapWorker(ctx context.Context, job *worker.SourceMapJob, logger zerolog.Logger) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		batchCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		processed, err := job.RunBatch(batchCtx, worker.MaxBatchSize)
		cancel()
		if errors.Is(err, sourcemap.ErrRetryable) {
			logger.Warn().Err(err).Int("processed", processed).Msg("source map batch deferred events")
		} else if err != nil && !errors.Is(err, context.Canceled) {
			logger.Error().Err(err).Msg("source map batch failed")
		} else if processed > 0 {
			logger.Info().Int("processed", processed).Msg("source map batch completed")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
