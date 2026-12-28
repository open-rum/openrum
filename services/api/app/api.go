package app

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"os"
	"runtime/debug"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/chtopology"
	"openrum/internal/config"
	openrumcrypto "openrum/internal/crypto"
	"openrum/internal/httpx"
	"openrum/internal/ingest"
	"openrum/internal/mailservice"
	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/internal/observability"
	"openrum/internal/query"
	"openrum/internal/realtime"
	"openrum/internal/servicehealth"
	"openrum/internal/sourcemap"
	"openrum/internal/storagepressure"
	"openrum/internal/versioncheck"
	"openrum/migrations"
	"openrum/services/api/internal/handlers"
	"openrum/services/api/internal/mcp"
)

// Options configures optional shared dependencies when embedding the API
// routes into another process (such as the All-in-One server). Any nil
// dependency is created and closed by RegisterRoutes itself.
type Options struct {
	Database            *sql.DB
	ClickHouse          *sql.DB
	ClickHouseTopology  *chtopology.Topology
	RedisClient         *redis.Client
	PressureMonitor     *storagepressure.Monitor
	ObjectStorage       *sourcemap.SwitchableStorage
	TestEventPublisher  handlers.TestEventPublisher
	SkipAutoMigrate     bool
	SkipPressureMetrics bool
	Version             string
	StartedAt           time.Time
}

// BuildVersion resolves the canonical product version string from the
// injected linker version or Go build info.
func BuildVersion(raw string) string {
	if raw == "" || raw == "development" {
		if info, ok := debug.ReadBuildInfo(); ok && info.Main.Version != "" && info.Main.Version != "(devel)" {
			raw = info.Main.Version
		} else {
			return "development"
		}
	}
	if canonical := versioncheck.CanonicalProductVersion(raw); versioncheck.IsProductVersion(canonical) {
		return canonical
	}
	if raw != "development" {
		return raw
	}
	return "development"
}

func deploymentMode() string {
	if os.Getenv("KUBERNETES_SERVICE_HOST") != "" {
		return "kubernetes"
	}
	return "standalone"
}

// RegisterRoutes wires all Console API and Browser SDK routes onto router and
// returns a cleanup function closing any resources owned by this call.
func RegisterRoutes(
	ctx context.Context,
	router *httpx.Router,
	configuration config.Config,
	logger zerolog.Logger,
	metrics *observability.MetricsRegistry,
	options Options,
) (func() error, error) {
	browserSDKBundle, err := loadBrowserSDKBundle()
	if err != nil {
		return nil, err
	}
	browserSDKHandler, err := handlers.NewBrowserSDKHandler(browserSDKBundle)
	if err != nil {
		return nil, err
	}
	var browserSDKReplayHandler http.Handler
	if replayBundle, replayErr := loadBrowserSDKReplayBundle(); replayErr == nil {
		if h, hErr := handlers.NewBrowserSDKHandler(replayBundle); hErr == nil {
			browserSDKReplayHandler = h
		}
	}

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
		database, err = metadata.OpenPostgres(connectCtx, configuration.PostgresDSN)
		if err != nil {
			return nil, err
		}
		ownClosers = append(ownClosers, database.Close)
	}

	clickHouse := options.ClickHouse
	if clickHouse == nil {
		clickHouse, err = migrate.OpenClickHouse(configuration.ClickHouseDSN)
		if err != nil {
			_ = closeOwned()
			return nil, err
		}
		ownClosers = append(ownClosers, clickHouse.Close)
		if err := clickHouse.PingContext(connectCtx); err != nil {
			_ = closeOwned()
			return nil, err
		}
	}

	var clickHouseTopology chtopology.Topology
	switch {
	case options.ClickHouseTopology != nil:
		clickHouseTopology = *options.ClickHouseTopology
	case configuration.AutoMigrate && !options.SkipAutoMigrate:
		migratePostgres, migErr := migrate.OpenPostgres(configuration.PostgresDSN)
		if migErr != nil {
			_ = closeOwned()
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
			_ = closeOwned()
			return nil, fmt.Errorf("auto-migrate: %w", err)
		}
		logger.Info().Str("clickhouse_topology", string(clickHouseTopology.Mode)).Msg("startup migrations applied")
	default:
		clickHouseTopology, err = chtopology.Resolve(connectCtx, clickHouse, configuration.ClickHouseTopology, configuration.ClickHouseCluster)
		if err != nil {
			_ = closeOwned()
			return nil, err
		}
	}

	secureCookie := configuration.PublicBaseURL.Scheme == "https"
	publicOrigin := configuration.PublicBaseURL.Scheme + "://" + configuration.PublicBaseURL.Host
	consoleRepository := metadata.NewInstanceConsoleRepository(database)
	if err := consoleRepository.EnsureProject(ctx, publicOrigin); err != nil {
		_ = closeOwned()
		return nil, fmt.Errorf("ensure Console Project: %w", err)
	}
	setupHandler := handlers.NewSetupHandler(auth.NewBootstrapper(database, publicOrigin), logger, secureCookie)
	consoleHandler := handlers.NewInstanceConsoleHandler(consoleRepository, configuration.PublicBaseURL)

	redisClient := options.RedisClient
	if redisClient == nil {
		redisClient = redis.NewClient(&redis.Options{Addr: configuration.RedisAddress, ContextTimeoutEnabled: true})
		ownClosers = append(ownClosers, redisClient.Close)
	}

	failureLimiter := auth.NewRedisFailureLimiter(redisClient)
	loginManager, err := auth.NewLoginManager(database, failureLimiter)
	if err != nil {
		_ = closeOwned()
		return nil, err
	}
	sessionManager := auth.NewSessionManager(database)
	authHandler := handlers.NewAuthHandler(loginManager, sessionManager, logger, secureCookie)
	organizationRepository := metadata.NewOrganizationRepository(database)
	projectRepository := metadata.NewProjectRepository(database)
	projectKeyRepository := metadata.NewProjectKeyRepository(database)
	projectConfigRepository := metadata.NewProjectConfigRepository(database)

	pressureMonitor := options.PressureMonitor
	if pressureMonitor == nil {
		pressureMonitor = storagepressure.NewMonitor(
			storagepressure.SQLCapacityReader{Database: clickHouse}, configuration.StoragePressure,
		)
		if !options.SkipPressureMetrics {
			if err := storagepressure.RegisterMetrics(metrics, pressureMonitor); err != nil {
				_ = closeOwned()
				return nil, err
			}
		}
		go pressureMonitor.Run(ctx)
	} else if !options.SkipPressureMetrics {
		if err := storagepressure.RegisterMetrics(metrics, pressureMonitor); err != nil {
			_ = closeOwned()
			return nil, err
		}
	}

	connectionStatus := ingest.NewRedisConnectionStatus(redisClient)
	var testEventPublisher handlers.TestEventPublisher = handlers.UnavailableTestEventPublisher{}
	switch {
	case options.TestEventPublisher != nil:
		testEventPublisher = options.TestEventPublisher
	case configuration.IngestInternalTestEventURL() != "":
		testEventPublisher = handlers.NewHTTPTestEventPublisher(configuration.IngestInternalTestEventURL())
	case len(configuration.KafkaBrokers) > 0:
		kafkaProducer := ingest.NewKafkaProducer(configuration.KafkaBrokers, configuration.KafkaEventTopic)
		testEventPublisher = kafkaProducer
		ownClosers = append(ownClosers, kafkaProducer.Close)
	}

	resolvedVersion := BuildVersion(options.Version)
	startedAt := options.StartedAt
	if startedAt.IsZero() {
		startedAt = time.Now().UTC()
	}

	organizationHandler := handlers.NewOrganizationHandler(organizationRepository, logger)
	memberHandler := handlers.NewMemberHandler(organizationRepository, logger)
	invitationRepository := metadata.NewInvitationRepository(database)
	authHandler.EnablePendingOrganizations(invitationRepository)
	instanceMemberRepository := metadata.NewInstanceMemberRepository(database)
	instanceAuditRepository := metadata.NewInstanceAuditRepository(database)
	adminMutationAudit := handlers.AdminMutationAudit(instanceAuditRepository, logger)
	adminAuditHandler := handlers.NewAdminAuditHandler(instanceMemberRepository, instanceAuditRepository, logger)
	adminMemberHandler := handlers.NewAdminMemberHandler(instanceMemberRepository, sessionManager, logger)
	accountApprovalHandler := handlers.NewAccountApprovalHandler(instanceMemberRepository, logger)
	adminDirectoryHandler := handlers.NewAdminDirectoryHandler(instanceMemberRepository, metadata.NewInstanceDirectoryRepository(database), logger)
	adminConfigurationHandler := handlers.NewAdminConfigurationHandler(
		metadata.NewInstanceSettingRepository(database), instanceMemberRepository, sessionManager, configuration.SystemSettings, logger,
	)
	adminRetentionHandler := handlers.NewAdminRetentionHandler(
		instanceMemberRepository, metadata.NewMaintenanceJobRepository(database), projectConfigRepository,
		handlers.NewSQLRetentionPreviewSource(clickHouse, clickHouseTopology), sessionManager, configuration.SystemSettings, logger,
	)
	adminEmergencyCleanupHandler := handlers.NewAdminEmergencyCleanupHandler(
		instanceMemberRepository,
		metadata.NewEmergencyCleanupRepository(database),
		handlers.NewSQLEmergencyCleanupPlanner(database, clickHouse, clickHouseTopology),
		pressureMonitor,
		sessionManager,
		logger,
	)
	versionChecker := versioncheck.New(configuration.UpdateCheckEnabled, resolvedVersion, redisClient).
		WithDocsURL(configuration.DocsURL).
		WithDeployment(os.Getenv("OPENRUM_DEPLOYMENT"))
	adminOverviewHandler := handlers.NewAdminOverviewHandler(
		instanceMemberRepository,
		handlers.NewSQLAdminOverviewSource(
			database, clickHouse, redisClient, resolvedVersion, configuration.AppEnv, deploymentMode(),
			configuration.ObjectStorageProvider != config.ObjectStorageProviderNone,
			servicehealth.WorkerHeartbeatKey(configuration.PublicBaseURL.String()), startedAt, versionChecker, pressureMonitor,
		),
		logger,
	)
	systemVersionHandler := handlers.NewSystemVersionHandler(instanceMemberRepository, versionChecker)
	projectHandler := handlers.NewProjectHandler(organizationRepository, projectRepository, projectConfigRepository, configuration.SystemSettings, configuration.PublicIngestEnvelopeURL(), logger)
	projectKeyHandler := handlers.NewProjectKeyHandler(projectKeyRepository, configuration.PublicIngestEnvelopeURL(), logger)
	projectFilterHandler := handlers.NewProjectFilterHandler(projectRepository,
		metadata.NewProjectFilterRepository(database), query.NewFilterStatsRepository(clickHouse), logger)
	projectCaptureHandler := handlers.NewProjectCaptureHandler(projectRepository,
		metadata.NewProjectCaptureRepository(database), logger)
	projectProcessingHandler := handlers.NewProjectProcessingHandler(projectRepository,
		metadata.NewProjectProcessingRepository(database), logger)
	sdkConfigHandler := handlers.NewSDKConfigHandler(projectKeyRepository, projectConfigRepository, logger, pressureMonitor)
	storagePressureHandler := handlers.NewStoragePressureHandler(pressureMonitor)
	connectionStatusHandler := handlers.NewConnectionStatusHandler(projectKeyRepository, connectionStatus, logger)
	testEventHandler := handlers.NewTestEventHandler(projectRepository, testEventPublisher, connectionStatus, logger)
	devDataHandler := handlers.NewDevDataHandler(configuration.AppEnv, projectRepository, configuration.IngestEnvelopeURL(), logger, projectKeyRepository)
	overviewRepository := query.NewOverviewRepository(clickHouse)
	overviewHandler := handlers.NewOverviewHandler(projectRepository, overviewRepository, query.NewOverviewCache(redisClient), connectionStatus, logger)
	realtimeHandler := handlers.NewRealtimeHandler(projectRepository, query.NewRealtimeRepository(clickHouse), realtime.NewRedisBroker(redisClient), logger)
	dashboardHandler := handlers.NewDashboardHandler(projectRepository, metadata.NewDashboardRepository(database), logger)
	metricsHandler := handlers.NewMetricsHandler(projectRepository, query.NewMetricsRepository(clickHouse), query.NewMetricsCache(redisClient), connectionStatus, logger)
	analyticsHandler := handlers.NewAnalyticsHandler(projectRepository, query.NewBehaviorRepository(clickHouse), logger)
	environmentHandler := handlers.NewEnvironmentHandler(projectRepository, query.NewEnvironmentRepository(clickHouse), logger)
	funnelHandler := handlers.NewFunnelHandler(projectRepository, query.NewFunnelRepository(clickHouse), logger)
	journeyHandler := handlers.NewJourneyHandler(projectRepository, query.NewPathRepository(clickHouse), query.NewRetentionRepository(clickHouse), logger)
	performanceHandler := handlers.NewPerformanceHandler(projectRepository, query.NewPerformanceRepository(clickHouse), logger)
	logHandler := handlers.NewLogHandler(projectRepository, query.NewLogRepository(clickHouse), logger)
	searchValueHandler := handlers.NewSearchValueHandler(projectRepository, query.NewSearchValueRepository(clickHouse), redisClient, logger)
	apiHandler := handlers.NewAPIHandler(projectRepository, query.NewAPIRepository(clickHouse), logger)
	resourceHandler := handlers.NewResourceHandler(projectRepository, query.NewResourceRepository(clickHouse), logger)
	usageHandler := handlers.NewUsageHandler(projectRepository, query.NewUsageRepository(clickHouse), logger)
	issueStateRepository := metadata.NewIssueRepository(database)
	issuesRepository := query.NewIssuesRepository(clickHouse, issueStateRepository)
	eventRepository := query.NewEventRepository(clickHouse)
	issueHandler := handlers.NewIssueHandler(projectRepository, issuesRepository, eventRepository, issueStateRepository, logger)
	eventHandler := handlers.NewEventHandler(projectRepository, eventRepository, logger)
	replayRepository := metadata.NewReplayRepository(database)
	eventHandler.UseReplays(replayRepository)
	sessionHandler := handlers.NewSessionHandler(projectRepository, query.NewSessionRepository(clickHouse), logger)
	sessionHandler.UseReplays(replayRepository)
	issueHandler.UseReplays(replayRepository)
	var instanceSecretRepository *metadata.InstanceSecretRepository
	var authKeyring *openrumcrypto.Keyring
	var storageSecrets sourcemap.ManagedStorageSource
	var emailManaged mailservice.ManagedStore
	// Nil until managed secrets are configured. Alert rules work regardless;
	// only notification channels need to seal a webhook secret at rest.
	var channelCodec metadata.EnvelopeCodec
	if configuration.AllowManagedSecrets {
		keyring, keyErr := openrumcrypto.NewKeyring(configuration.ManagedSecretsKeyID, openrumcrypto.Key{ID: configuration.ManagedSecretsKeyID, Material: configuration.ManagedSecretsMasterKey})
		if keyErr != nil {
			_ = closeOwned()
			return nil, keyErr
		}
		authKeyring = keyring
		channelCodec = keyring
		instanceSecretRepository = metadata.NewInstanceSecretRepository(database, keyring)
		storageSecrets = instanceSecretRepository
		emailManaged = instanceSecretRepository
	}
	// Every consumer holds the switcher, so the refresher can replace the client
	// when the managed configuration changes on any replica.
	storageSwitcher := options.ObjectStorage
	if storageSwitcher == nil {
		storageSwitcher = sourcemap.NewSwitchableStorage(nil, nil)
	}
	sdkConfigHandler.UseReplayStorage(storageSwitcher)
	avatarHandler := handlers.NewAvatarHandler(metadata.NewAvatarRepository(database), storageSwitcher, logger)
	adminStorageHandler := handlers.NewAdminStorageHandler(instanceMemberRepository, sessionManager, storageSwitcher, configuration, logger)
	adminStorageHandler.EnableArtifactUsage(issueStateRepository)
	// One service decides which mail server applies, so alerts and invitations added later
	// send through the same configuration the Console shows.
	mailService := mailservice.New(configuration.SMTP, emailManaged, nil)
	adminEmailHandler := handlers.NewAdminEmailHandler(instanceMemberRepository, sessionManager, mailService, logger)
	invitationHandler := handlers.NewInvitationHandler(invitationRepository, organizationRepository, sessionManager, mailService,
		redisClient, configuration.PublicBaseURL, secureCookie, logger)
	if instanceSecretRepository != nil {
		adminEmailHandler.EnableManagedSecrets(instanceSecretRepository)
	}
	registrationRepository := metadata.NewRegistrationRepository(database)
	registrationHandler := handlers.NewRegistrationHandler(registrationRepository, sessionManager, mailService,
		instanceMemberRepository, redisClient, configuration.PublicBaseURL, secureCookie, logger)
	registrationHandler.SetDeploymentOpen(configuration.Auth.AllowSignup)
	passwordResetRepository := metadata.NewPasswordResetRepository(database)
	passwordResetHandler := handlers.NewPasswordResetHandler(passwordResetRepository, mailService,
		redisClient, configuration.PublicBaseURL, logger)
	deploymentProviders, err := deploymentAuthProviders(configuration.Auth.Providers)
	if err != nil {
		_ = closeOwned()
		return nil, err
	}
	externalStore := auth.NewExternalStoreWithDeployment(database, authKeyring, deploymentProviders)
	if err := externalStore.SyncDeploymentProviders(connectCtx); err != nil {
		_ = closeOwned()
		return nil, err
	}
	sessionManager.EnableReauthentication(externalStore, failureLimiter)
	for _, provider := range deploymentProviders {
		if provider.Kind == "ldap" {
			setupHandler.EnableLDAP(provider, publicOrigin, failureLimiter)
		}
	}
	externalAuthHandler := handlers.NewExternalAuthHandler(externalStore, sessionManager,
		redisClient, failureLimiter, instanceMemberRepository, configuration.PublicBaseURL, secureCookie, logger)
	externalAuthHandler.EnableRegistration(registrationHandler)
	if instanceSecretRepository != nil {
		adminStorageHandler.EnableManagedSecrets(instanceSecretRepository, storageSwitcher)
	}
	storageRefresher := sourcemap.NewStorageRefresher(storageSwitcher, configuration, storageSecrets)
	storageRefresher.OnChange(func(loaded sourcemap.LoadedStorage) {
		if loaded.Managed != nil {
			adminStorageHandler.ApplyManagedStorage(*loaded.Managed)
		}
	})
	if _, err := storageRefresher.Refresh(connectCtx); err != nil {
		logger.Error().Err(err).Msg("object storage could not be loaded; source map uploads are unavailable until it recovers")
	}
	go storageRefresher.Run(ctx, sourcemap.StorageRefreshInterval, func(err error) {
		logger.Error().Err(err).Msg("object storage refresh failed")
	})
	uploadTokenRepository := metadata.NewUploadTokenRepository(database)
	uploadTokenHandler := handlers.NewUploadTokenHandler(projectRepository, uploadTokenRepository, logger)
	accessTokenRepository := metadata.NewAccessTokenRepository(database)
	accessTokenHandler := handlers.NewAccessTokenHandler(accessTokenRepository, logger)
	releaseHandler := handlers.NewReleaseHandler(projectRepository, issueStateRepository, storageSwitcher, metadata.NewRemapRepository(database), logger)
	sourceMapMapper := sourcemap.NewMapper(sourcemap.NewArtifactCatalog(database), storageSwitcher, sourcemap.NewCache(128<<20))
	sourceMapMatchHandler := handlers.NewSourceMapMatchHandler(projectRepository, sourceMapMapper, logger)
	sourceMapMatchHandler.UseStorageState(storageSwitcher)
	sessionReplayHandler := handlers.NewSessionReplayHandler(projectRepository, replayRepository, storageSwitcher, logger)
	projectReplaySettingsHandler := handlers.NewProjectReplaySettingsHandler(
		projectRepository,
		metadata.NewProjectReplayRepository(database),
		projectConfigRepository,
		configuration.SystemSettings,
		storageSwitcher,
		logger,
	)
	alertRepository := metadata.NewAlertRepository(database, channelCodec)
	alertHandler := handlers.NewAlertHandler(alertRepository, logger)
	channelHandler := handlers.NewChannelHandler(alertRepository, organizationRepository, logger)
	router.HandleFunc("GET /api/v1/setup/status", setupHandler.Status)
	router.HandleFunc("POST /api/v1/setup/bootstrap", setupHandler.Bootstrap)
	router.HandleFunc("GET /api/v1/system/version/current", systemVersionHandler.Current)
	router.HandleFunc("POST /api/v1/auth/login", authHandler.Login)
	router.HandleFunc("GET /api/v1/auth/methods", externalAuthHandler.Methods)
	router.HandleFunc("GET /api/v1/auth/registration", registrationHandler.Status)
	router.HandleFunc("POST /api/v1/auth/register", registrationHandler.Register)
	router.HandleFunc("POST /api/v1/auth/register/resend", registrationHandler.Resend)
	router.HandleFunc("POST /api/v1/auth/register/verify", registrationHandler.Verify)
	router.HandleFunc("GET /api/v1/auth/password-reset/status", passwordResetHandler.Status)
	router.HandleFunc("POST /api/v1/auth/password-reset/request", passwordResetHandler.Request)
	router.HandleFunc("POST /api/v1/auth/password-reset/confirm", passwordResetHandler.Confirm)
	router.HandleFunc("GET /api/v1/auth/register/external", externalAuthHandler.Profile)
	router.HandleFunc("POST /api/v1/auth/register/external", externalAuthHandler.CompleteProfile)
	router.HandleFunc("GET /api/v1/invitations/{token}", invitationHandler.Preview)
	router.HandleFunc("POST /api/v1/invitations/{token}/register", invitationHandler.Register)
	router.HandleFunc("POST /api/v1/auth/providers/{providerId}/start", externalAuthHandler.StartLogin)
	router.HandleFunc("GET /api/v1/auth/providers/{providerId}/callback", externalAuthHandler.Callback)
	router.HandleFunc("POST /api/v1/auth/providers/{providerId}/ldap/login", externalAuthHandler.LDAPLogin)
	router.Handle("GET "+handlers.BrowserSDKPublicPath, browserSDKHandler)
	if browserSDKReplayHandler != nil {
		router.Handle("GET "+handlers.BrowserSDKReplayPublicPath, browserSDKReplayHandler)
	}
	router.Handle("GET "+handlers.BrowserSDKLegacyPublicPath, browserSDKHandler)
	router.HandleFunc("GET /api/v1/sdk/config", sdkConfigHandler.Get)
	router.HandleFunc("OPTIONS /api/v1/sdk/config", sdkConfigHandler.Options)
	requireSession := httpx.RequireSession(sessionManager)
	requireSessionAllowPending := httpx.RequireSessionAllowPending(sessionManager)
	requireCSRF := httpx.RequireCSRF(configuration.PublicBaseURL)
	router.Handle("GET /api/v1/auth/me", requireSessionAllowPending(http.HandlerFunc(authHandler.Me)))
	router.Handle("GET /api/v1/console-monitoring", requireSession(http.HandlerFunc(consoleHandler.Get)))
	router.Handle("GET /api/v1/storage-pressure", requireSession(http.HandlerFunc(storagePressureHandler.Get)))
	router.Handle("GET /api/v1/system/version", requireSession(http.HandlerFunc(systemVersionHandler.Get)))
	router.Handle("POST /api/v1/auth/logout", requireSessionAllowPending(requireCSRF(http.HandlerFunc(authHandler.Logout))))
	router.Handle("POST /api/v1/auth/password", requireSession(requireCSRF(http.HandlerFunc(authHandler.ChangePassword))))
	router.Handle("POST /api/v1/auth/password/set", requireSession(requireCSRF(http.HandlerFunc(authHandler.SetInitialPassword))))
	router.Handle("POST /api/v1/auth/reauthenticate", requireSession(requireCSRF(http.HandlerFunc(authHandler.Reauthenticate))))
	router.Handle("GET /api/v1/auth/identities", requireSession(http.HandlerFunc(externalAuthHandler.Identities)))
	router.Handle("DELETE /api/v1/auth/identities/{identityId}", requireSession(requireCSRF(http.HandlerFunc(externalAuthHandler.Unlink))))
	router.Handle("POST /api/v1/auth/providers/{providerId}/link", requireSession(requireCSRF(http.HandlerFunc(externalAuthHandler.StartLink))))
	router.Handle("POST /api/v1/auth/providers/{providerId}/ldap/link", requireSession(requireCSRF(http.HandlerFunc(externalAuthHandler.LDAPLink))))
	router.Handle("GET /api/v1/auth/avatar/status", requireSession(http.HandlerFunc(avatarHandler.Status)))
	router.Handle("PUT /api/v1/auth/avatar", requireSession(requireCSRF(http.HandlerFunc(avatarHandler.Set))))
	router.Handle("GET /api/v1/users/{userId}/avatar", requireSession(http.HandlerFunc(avatarHandler.Get)))
	router.Handle("GET /api/v1/organizations", requireSession(http.HandlerFunc(organizationHandler.List)))
	router.Handle("POST /api/v1/organizations", requireSession(requireCSRF(http.HandlerFunc(organizationHandler.Create))))
	router.Handle("GET /api/v1/organizations/{orgId}/members", requireSession(http.HandlerFunc(memberHandler.List)))
	router.Handle("POST /api/v1/organizations/{orgId}/members", requireSession(requireCSRF(http.HandlerFunc(memberHandler.Add))))
	router.Handle("PATCH /api/v1/organizations/{orgId}/members/{userId}", requireSession(requireCSRF(http.HandlerFunc(memberHandler.Update))))
	router.Handle("DELETE /api/v1/organizations/{orgId}/members/{userId}", requireSession(requireCSRF(http.HandlerFunc(memberHandler.Remove))))
	router.Handle("GET /api/v1/organizations/{orgId}/invitations", requireSession(http.HandlerFunc(invitationHandler.List)))
	router.Handle("POST /api/v1/organizations/{orgId}/invitations", requireSession(requireCSRF(http.HandlerFunc(invitationHandler.Create))))
	router.Handle("DELETE /api/v1/organizations/{orgId}/invitations/{invitationId}", requireSession(requireCSRF(http.HandlerFunc(invitationHandler.Revoke))))
	router.Handle("GET /api/v1/organizations/{orgId}/join-requests", requireSession(http.HandlerFunc(invitationHandler.ListRequests)))
	router.Handle("POST /api/v1/organizations/{orgId}/join-requests/{requestId}/approve", requireSession(requireCSRF(http.HandlerFunc(invitationHandler.Approve))))
	router.Handle("POST /api/v1/organizations/{orgId}/join-requests/{requestId}/reject", requireSession(requireCSRF(http.HandlerFunc(invitationHandler.Reject))))
	router.Handle("POST /api/v1/invitations/{token}/join", requireSessionAllowPending(requireCSRF(http.HandlerFunc(invitationHandler.Join))))
	router.Handle("GET /api/v1/admin/members", requireSession(http.HandlerFunc(adminMemberHandler.List)))
	router.Handle("GET /api/v1/admin/account-approvals", requireSession(http.HandlerFunc(accountApprovalHandler.List)))
	router.Handle("GET /api/v1/admin/users", requireSession(http.HandlerFunc(adminDirectoryHandler.ListUsers)))
	router.Handle("GET /api/v1/admin/organizations", requireSession(http.HandlerFunc(adminDirectoryHandler.ListOrganizations)))
	router.Handle("POST /api/v1/admin/account-approvals/{userId}/approve", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(accountApprovalHandler.Approve)))))
	router.Handle("POST /api/v1/admin/members", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminMemberHandler.Add)))))
	router.Handle("PATCH /api/v1/admin/members/{userId}", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminMemberHandler.Update)))))
	router.Handle("DELETE /api/v1/admin/members/{userId}", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminMemberHandler.Remove)))))
	router.Handle("GET /api/v1/admin/configuration", requireSession(http.HandlerFunc(adminConfigurationHandler.Get)))
	router.Handle("GET /api/v1/admin/registration", requireSession(http.HandlerFunc(registrationHandler.AdminGet)))
	router.Handle("PUT /api/v1/admin/registration", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(registrationHandler.AdminPut)))))
	router.Handle("GET /api/v1/admin/authentication", requireSession(http.HandlerFunc(externalAuthHandler.AdminGet)))
	router.Handle("PUT /api/v1/admin/authentication/providers/{providerId}", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(externalAuthHandler.AdminPut)))))
	router.Handle("DELETE /api/v1/admin/authentication/providers/{providerId}", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(externalAuthHandler.AdminDisable)))))
	router.Handle("POST /api/v1/admin/authentication/providers/{providerId}/test", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(externalAuthHandler.AdminTest)))))
	router.Handle("PATCH /api/v1/admin/configuration", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminConfigurationHandler.Patch)))))
	router.Handle("POST /api/v1/admin/retention-policy/preview", requireSession(requireCSRF(http.HandlerFunc(adminRetentionHandler.Preview))))
	router.Handle("POST /api/v1/admin/retention-jobs", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminRetentionHandler.CreateJob)))))
	router.Handle("GET /api/v1/admin/maintenance-jobs", requireSession(http.HandlerFunc(adminRetentionHandler.ListJobs)))
	router.Handle("POST /api/v1/admin/emergency-cleanup/preview", requireSession(requireCSRF(http.HandlerFunc(adminEmergencyCleanupHandler.Preview))))
	router.Handle("POST /api/v1/admin/emergency-cleanup/jobs", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminEmergencyCleanupHandler.CreateJob)))))
	router.Handle("GET /api/v1/admin/emergency-cleanup/jobs/latest", requireSession(http.HandlerFunc(adminEmergencyCleanupHandler.LatestJob)))
	router.Handle("GET /api/v1/admin/overview", requireSession(http.HandlerFunc(adminOverviewHandler.Get)))
	router.Handle("GET /api/v1/admin/audit-logs", requireSession(http.HandlerFunc(adminAuditHandler.List)))
	router.Handle("GET /api/v1/admin/object-storage", requireSession(http.HandlerFunc(adminStorageHandler.Get)))
	router.Handle("POST /api/v1/admin/object-storage/test", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminStorageHandler.Test)))))
	router.Handle("PUT /api/v1/admin/object-storage/managed", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminStorageHandler.PutManaged)))))
	router.Handle("GET /api/v1/admin/email", requireSession(http.HandlerFunc(adminEmailHandler.Get)))
	router.Handle("PUT /api/v1/admin/email/managed", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminEmailHandler.PutManaged)))))
	router.Handle("DELETE /api/v1/admin/email/managed", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminEmailHandler.DeleteManaged)))))
	router.Handle("POST /api/v1/admin/email/test", requireSession(adminMutationAudit(requireCSRF(http.HandlerFunc(adminEmailHandler.Test)))))
	router.Handle("GET /api/v1/organizations/{orgId}/projects", requireSession(http.HandlerFunc(projectHandler.List)))
	router.Handle("GET /api/v1/organizations/{orgId}/projects/summary", requireSession(handlers.ProjectListSummaries(organizationRepository, projectRepository, overviewRepository, connectionStatus, logger)))
	router.Handle("POST /api/v1/organizations/{orgId}/projects", requireSession(requireCSRF(http.HandlerFunc(projectHandler.Create))))
	router.Handle("GET /api/v1/projects/{projectId}", requireSession(http.HandlerFunc(projectHandler.Get)))
	router.Handle("PATCH /api/v1/projects/{projectId}", requireSession(requireCSRF(http.HandlerFunc(projectHandler.Update))))
	router.Handle("DELETE /api/v1/projects/{projectId}", requireSession(requireCSRF(http.HandlerFunc(projectHandler.Delete))))
	router.Handle("GET /api/v1/projects/{projectId}/data-purge", requireSession(http.HandlerFunc(projectHandler.GetDataPurge)))
	router.Handle("POST /api/v1/projects/{projectId}/data-purge", requireSession(requireCSRF(http.HandlerFunc(projectHandler.CreateDataPurge))))
	router.Handle("GET /api/v1/projects/{projectId}/filters", requireSession(http.HandlerFunc(projectFilterHandler.Get)))
	router.Handle("GET /api/v1/projects/{projectId}/filters/stats", requireSession(http.HandlerFunc(projectFilterHandler.Stats)))
	router.Handle("PUT /api/v1/projects/{projectId}/filters", requireSession(requireCSRF(http.HandlerFunc(projectFilterHandler.Put))))
	router.Handle("GET /api/v1/projects/{projectId}/api-capture", requireSession(http.HandlerFunc(projectCaptureHandler.Get)))
	router.Handle("PUT /api/v1/projects/{projectId}/api-capture", requireSession(requireCSRF(http.HandlerFunc(projectCaptureHandler.Put))))
	router.Handle("GET /api/v1/projects/{projectId}/url-rules", requireSession(http.HandlerFunc(projectProcessingHandler.GetURLRules)))
	router.Handle("PUT /api/v1/projects/{projectId}/url-rules", requireSession(requireCSRF(http.HandlerFunc(projectProcessingHandler.PutURLRules))))
	router.Handle("GET /api/v1/projects/{projectId}/scrub-rules", requireSession(http.HandlerFunc(projectProcessingHandler.GetScrubRules)))
	router.Handle("PUT /api/v1/projects/{projectId}/scrub-rules", requireSession(requireCSRF(http.HandlerFunc(projectProcessingHandler.PutScrubRules))))
	router.Handle("GET /api/v1/projects/{projectId}/replay-settings", requireSession(http.HandlerFunc(projectReplaySettingsHandler.Get)))
	router.Handle("PUT /api/v1/projects/{projectId}/replay-settings", requireSession(requireCSRF(http.HandlerFunc(projectReplaySettingsHandler.Put))))
	router.Handle("GET /api/v1/projects/{projectId}/keys", requireSession(http.HandlerFunc(projectKeyHandler.List)))
	router.Handle("GET /api/v1/projects/{projectId}/connection-status", requireSession(http.HandlerFunc(connectionStatusHandler.Get)))
	router.Handle("GET /api/v1/projects/{projectId}/overview", requireSession(http.HandlerFunc(overviewHandler.Get)))
	libraryHandler := handlers.EventLibrary(metadata.NewEventReportRepository(database), logger)
	router.Handle("GET /api/v1/projects/{projectId}/event-reports", requireSession(libraryHandler))
	router.Handle("POST /api/v1/projects/{projectId}/event-reports", requireSession(requireCSRF(libraryHandler)))
	router.Handle("GET /api/v1/projects/{projectId}/overview/config", requireSession(http.HandlerFunc(dashboardHandler.Get)))
	router.Handle("PUT /api/v1/projects/{projectId}/overview/config", requireSession(requireCSRF(http.HandlerFunc(dashboardHandler.Put))))
	router.Handle("GET /api/v1/projects/{projectId}/dashboards", requireSession(http.HandlerFunc(dashboardHandler.List)))
	router.Handle("POST /api/v1/projects/{projectId}/dashboards", requireSession(requireCSRF(http.HandlerFunc(dashboardHandler.Create))))
	router.Handle("PUT /api/v1/projects/{projectId}/dashboards/order", requireSession(requireCSRF(http.HandlerFunc(dashboardHandler.Reorder))))
	router.Handle("GET /api/v1/projects/{projectId}/dashboards/{dashboardId}", requireSession(http.HandlerFunc(dashboardHandler.GetByID)))
	router.Handle("PATCH /api/v1/projects/{projectId}/dashboards/{dashboardId}", requireSession(requireCSRF(http.HandlerFunc(dashboardHandler.Rename))))
	router.Handle("DELETE /api/v1/projects/{projectId}/dashboards/{dashboardId}", requireSession(requireCSRF(http.HandlerFunc(dashboardHandler.Delete))))
	router.Handle("PUT /api/v1/projects/{projectId}/dashboards/{dashboardId}/config", requireSession(requireCSRF(http.HandlerFunc(dashboardHandler.PutConfig))))
	router.Handle("POST /api/v1/projects/{projectId}/dashboards/{dashboardId}/duplicate", requireSession(requireCSRF(http.HandlerFunc(dashboardHandler.Duplicate))))
	router.Handle("GET /api/v1/projects/{projectId}/metrics/catalog", requireSession(http.HandlerFunc(metricsHandler.Catalog)))
	router.Handle("GET /api/v1/projects/{projectId}/metrics/query", requireSession(http.HandlerFunc(metricsHandler.Query)))
	router.Handle("GET /api/v1/projects/{projectId}/environments", requireSession(http.HandlerFunc(environmentHandler.List)))
	// Behavior queries live under /behavior/: EasyPrivacy and the ad blockers that ship it
	// block any request whose path contains /analytics/event, so the Console must not call
	// one. The /analytics/ paths stay registered for existing API clients.
	for _, prefix := range []string{"/behavior", "/analytics"} {
		router.Handle("GET /api/v1/projects/{projectId}"+prefix+"/report-fields", requireSession(http.HandlerFunc(analyticsHandler.Report)))
		router.Handle("POST /api/v1/projects/{projectId}"+prefix+"/report", requireSession(requireCSRF(http.HandlerFunc(analyticsHandler.Report))))
		router.Handle("GET /api/v1/projects/{projectId}"+prefix+"/events", requireSession(http.HandlerFunc(analyticsHandler.Get)))
		router.Handle("GET /api/v1/projects/{projectId}"+prefix+"/events/samples", requireSession(http.HandlerFunc(analyticsHandler.Samples)))
		router.Handle("POST /api/v1/projects/{projectId}"+prefix+"/funnels/query", requireSession(requireCSRF(http.HandlerFunc(funnelHandler.Query))))
		router.Handle("GET /api/v1/projects/{projectId}"+prefix+"/paths", requireSession(http.HandlerFunc(journeyHandler.Paths)))
		router.Handle("GET /api/v1/projects/{projectId}"+prefix+"/retention", requireSession(http.HandlerFunc(journeyHandler.Retention)))
		router.Handle("GET /api/v1/projects/{projectId}"+prefix+"/sessions", requireSession(http.HandlerFunc(sessionHandler.List)))
		router.Handle("GET /api/v1/projects/{projectId}"+prefix+"/sessions/{sessionId}", requireSession(http.HandlerFunc(sessionHandler.Get)))
	}
	router.Handle("GET /api/v1/projects/{projectId}/sessions/{sessionId}/replay", requireSession(http.HandlerFunc(sessionReplayHandler.Get)))
	router.Handle("GET /api/v1/projects/{projectId}/sessions/{sessionId}/replay/segments/{seq}", requireSession(http.HandlerFunc(sessionReplayHandler.Segment)))
	router.Handle("GET /api/v1/projects/{projectId}/performance", requireSession(http.HandlerFunc(performanceHandler.Get)))
	router.Handle("GET /api/v1/projects/{projectId}/mobile-performance", requireSession(http.HandlerFunc(performanceHandler.GetMobile)))
	router.Handle("GET /api/v1/projects/{projectId}/realtime/summary", requireSession(http.HandlerFunc(realtimeHandler.Summary)))
	router.Handle("GET /api/v1/projects/{projectId}/realtime/feed", requireSession(http.HandlerFunc(realtimeHandler.Feed)))
	router.Handle("GET /api/v1/projects/{projectId}/realtime/location", requireSession(http.HandlerFunc(realtimeHandler.Location)))
	router.Handle("GET /api/v1/projects/{projectId}/realtime/stream", requireSession(http.HandlerFunc(realtimeHandler.Stream)))
	router.Handle("GET /api/v1/projects/{projectId}/logs", requireSession(http.HandlerFunc(logHandler.List)))
	router.Handle("GET /api/v1/projects/{projectId}/search/values", requireSession(http.HandlerFunc(searchValueHandler.List)))
	router.Handle("GET /api/v1/projects/{projectId}/apis", requireSession(http.HandlerFunc(apiHandler.Get)))
	router.Handle("GET /api/v1/projects/{projectId}/apis/samples", requireSession(http.HandlerFunc(apiHandler.Samples)))
	router.Handle("GET /api/v1/projects/{projectId}/resources", requireSession(http.HandlerFunc(resourceHandler.List)))
	router.Handle("GET /api/v1/projects/{projectId}/resources/overview", requireSession(http.HandlerFunc(resourceHandler.Overview)))
	router.Handle("GET /api/v1/projects/{projectId}/resources/samples", requireSession(http.HandlerFunc(resourceHandler.Samples)))
	router.Handle("GET /api/v1/projects/{projectId}/usage", requireSession(http.HandlerFunc(usageHandler.Get)))
	router.Handle("GET /api/v1/projects/{projectId}/usage.csv", requireSession(http.HandlerFunc(usageHandler.CSV)))
	router.Handle("GET /api/v1/projects/{projectId}/issues", requireSession(http.HandlerFunc(issueHandler.List)))
	router.Handle("GET /api/v1/projects/{projectId}/issues/overview", requireSession(http.HandlerFunc(issueHandler.Overview)))
	router.Handle("GET /api/v1/projects/{projectId}/issues/{fingerprint}", requireSession(http.HandlerFunc(issueHandler.Get)))
	router.Handle("POST /api/v1/projects/{projectId}/issues/batch", requireSession(requireCSRF(http.HandlerFunc(issueHandler.Batch))))
	router.Handle("PATCH /api/v1/projects/{projectId}/issues/{fingerprint}", requireSession(requireCSRF(http.HandlerFunc(issueHandler.Patch))))
	router.Handle("GET /api/v1/projects/{projectId}/issues/{fingerprint}/events", requireSession(http.HandlerFunc(issueHandler.Events)))
	router.Handle("GET /api/v1/projects/{projectId}/issues/{fingerprint}/tags", requireSession(http.HandlerFunc(issueHandler.Tags)))
	router.Handle("GET /api/v1/events/{eventId}", requireSession(http.HandlerFunc(eventHandler.Get)))
	// Release and artifact routes also accept a project upload token so build
	// pipelines need no Console session; the handlers scope tokens to their
	// project and refuse them on DELETE.
	requireSessionOrUploadToken := httpx.RequireSessionOrUploadToken(sessionManager, uploadTokenRepository, configuration.PublicBaseURL)
	router.Handle("POST /api/v1/projects/{projectId}/releases", requireSessionOrUploadToken(http.HandlerFunc(releaseHandler.Create)))
	router.Handle("GET /api/v1/projects/{projectId}/releases", requireSessionOrUploadToken(http.HandlerFunc(releaseHandler.ListReleases)))
	router.Handle("DELETE /api/v1/projects/{projectId}/releases/{releaseId}", requireSessionOrUploadToken(http.HandlerFunc(releaseHandler.DeleteRelease)))
	router.Handle("POST /api/v1/projects/{projectId}/releases/{releaseId}/artifacts/presign", requireSessionOrUploadToken(http.HandlerFunc(releaseHandler.Presign)))
	router.Handle("POST /api/v1/projects/{projectId}/releases/{releaseId}/artifacts", requireSessionOrUploadToken(http.HandlerFunc(releaseHandler.CreateArtifact)))
	router.Handle("PUT /api/v1/projects/{projectId}/releases/{releaseId}/artifacts/{artifactId}/parts/{part}", requireSessionOrUploadToken(http.HandlerFunc(releaseHandler.UploadPart)))
	router.Handle("POST /api/v1/projects/{projectId}/releases/{releaseId}/artifacts/{artifactId}/complete", requireSessionOrUploadToken(http.HandlerFunc(releaseHandler.Complete)))
	router.Handle("GET /api/v1/projects/{projectId}/releases/{releaseId}/artifacts", requireSessionOrUploadToken(http.HandlerFunc(releaseHandler.List)))
	router.Handle("DELETE /api/v1/projects/{projectId}/releases/{releaseId}/artifacts/{artifactId}", requireSessionOrUploadToken(http.HandlerFunc(releaseHandler.Delete)))
	router.Handle("GET /api/v1/projects/{projectId}/sourcemaps/status", requireSession(http.HandlerFunc(releaseHandler.SourceMapStatus)))
	router.Handle("GET /api/v1/projects/{projectId}/upload-tokens", requireSession(http.HandlerFunc(uploadTokenHandler.List)))
	router.Handle("POST /api/v1/projects/{projectId}/upload-tokens", requireSession(requireCSRF(http.HandlerFunc(uploadTokenHandler.Create))))
	router.Handle("DELETE /api/v1/projects/{projectId}/upload-tokens/{tokenId}", requireSession(requireCSRF(http.HandlerFunc(uploadTokenHandler.Revoke))))
	// Personal access tokens are managed only from a Console session.
	router.Handle("GET /api/v1/me/access-tokens", requireSession(http.HandlerFunc(accessTokenHandler.List)))
	router.Handle("POST /api/v1/me/access-tokens", requireSession(requireCSRF(http.HandlerFunc(accessTokenHandler.Create))))
	router.Handle("DELETE /api/v1/me/access-tokens/{tokenId}", requireSession(requireCSRF(http.HandlerFunc(accessTokenHandler.Revoke))))
	router.Handle("POST /api/v1/projects/{projectId}/sourcemaps/test", requireSession(requireCSRF(http.HandlerFunc(sourceMapMatchHandler.Test))))
	router.Handle("POST /api/v1/projects/{projectId}/test-event", requireSession(requireCSRF(http.HandlerFunc(testEventHandler.Create))))
	router.Handle("POST /api/v1/projects/{projectId}/keys", requireSession(requireCSRF(http.HandlerFunc(projectKeyHandler.Create))))
	router.Handle("POST /api/v1/projects/{projectId}/keys/{keyId}/rotate", requireSession(requireCSRF(http.HandlerFunc(projectKeyHandler.Rotate))))
	router.Handle("DELETE /api/v1/projects/{projectId}/keys/{keyId}", requireSession(requireCSRF(http.HandlerFunc(projectKeyHandler.Revoke))))
	router.Handle("GET /api/v1/projects/{projectId}/alerts", requireSession(http.HandlerFunc(alertHandler.List)))
	router.Handle("POST /api/v1/projects/{projectId}/alerts", requireSession(requireCSRF(http.HandlerFunc(alertHandler.Create))))
	router.Handle("PATCH /api/v1/projects/{projectId}/alerts/{ruleId}", requireSession(requireCSRF(http.HandlerFunc(alertHandler.Update))))
	router.Handle("DELETE /api/v1/projects/{projectId}/alerts/{ruleId}", requireSession(requireCSRF(http.HandlerFunc(alertHandler.Delete))))
	router.Handle("GET /api/v1/organizations/{orgId}/channels", requireSession(http.HandlerFunc(channelHandler.List)))
	router.Handle("POST /api/v1/organizations/{orgId}/channels", requireSession(requireCSRF(http.HandlerFunc(channelHandler.Create))))
	router.Handle("PATCH /api/v1/organizations/{orgId}/channels/{channelId}", requireSession(requireCSRF(http.HandlerFunc(channelHandler.Update))))
	router.Handle("DELETE /api/v1/organizations/{orgId}/channels/{channelId}", requireSession(requireCSRF(http.HandlerFunc(channelHandler.Delete))))
	router.Handle("POST /api/v1/organizations/{orgId}/channels/{channelId}/test", requireSession(requireCSRF(http.HandlerFunc(channelHandler.Test))))
	if configuration.MCPEnabled {
		mcpServer := mcp.NewServer(mcp.Dependencies{
			Projects: projectRepository, Releases: issueStateRepository,
			Environments: query.NewEnvironmentRepository(clickHouse),
			Issues:       issuesRepository, Events: eventRepository, Logs: query.NewLogRepository(clickHouse),
			Sessions: query.NewSessionRepository(clickHouse), APIs: query.NewAPIRepository(clickHouse),
			Resources: query.NewResourceRepository(clickHouse),
			Metrics:   query.NewMetricsRepository(clickHouse), Funnels: query.NewFunnelRepository(clickHouse),
			Paths: query.NewPathRepository(clickHouse), Logger: logger, Version: resolvedVersion,
		})
		// The MCP endpoint accepts personal access tokens only; a browser session cannot
		// reach it, so it needs no CSRF check. Stateless mode answers POST alone.
		var tokenLimiter httpx.AccessTokenRateLimiter
		if configuration.MCPRateLimitPerMinute > 0 {
			tokenLimiter = auth.NewRedisTokenLimiterWithLimit(redisClient, int64(configuration.MCPRateLimitPerMinute))
		}
		requireAccessToken := httpx.RequireAccessToken(accessTokenRepository, tokenLimiter)
		concurrencyGuard := mcp.NewConcurrencyGuard(configuration.MCPMaxConcurrency)
		router.Handle("POST /mcp", requireAccessToken(concurrencyGuard.Middleware(mcp.NewHandler(mcpServer))))
	}
	// Registered only outside production, so the generator is absent rather
	// than merely refusing requests wherever it must not run.
	if devDataHandler != nil {
		router.Handle("GET /api/v1/projects/{projectId}/dev-data/presets", requireSession(http.HandlerFunc(devDataHandler.Presets)))
		router.Handle("POST /api/v1/projects/{projectId}/dev-data", requireSession(requireCSRF(http.HandlerFunc(devDataHandler.Create))))
	}
	return closeOwned, nil
}

func loadBrowserSDKReplayBundle() ([]byte, error) {
	paths := []string{
		"/app/sdk/replay.iife.js",
		"packages/browser-sdk/dist/replay.iife.js",
	}
	var failures []error
	for _, path := range paths {
		bundle, err := os.ReadFile(path)
		if err == nil {
			return bundle, nil
		}
		failures = append(failures, fmt.Errorf("%s: %w", path, err))
	}
	return nil, errors.Join(failures...)
}

func loadBrowserSDKBundle() ([]byte, error) {
	paths := []string{
		"/app/sdk/index.iife.js",
		"packages/browser-sdk/dist/index.iife.js",
	}
	var failures []error
	for _, path := range paths {
		bundle, err := os.ReadFile(path)
		if err == nil {
			return bundle, nil
		}
		failures = append(failures, fmt.Errorf("%s: %w", path, err))
	}
	return nil, fmt.Errorf("load Browser SDK bundle (run pnpm --filter @openrum/browser build): %w", errors.Join(failures...))
}

func deploymentAuthProviders(configured []config.AuthProviderConfig) ([]auth.Provider, error) {
	if len(configured) == 0 {
		return nil, nil
	}
	providers := make([]auth.Provider, 0, len(configured))
	for _, item := range configured {
		provider := auth.Provider{
			ID:    item.ID,
			Kind:  item.Kind,
			Label: item.Label,
			Settings: auth.ProviderSettings{
				ClientID:       item.ClientID,
				IssuerURL:      item.IssuerURL,
				Region:         item.Region,
				CorpID:         item.CorpID,
				AgentID:        item.AgentID,
				LDAPURL:        item.LDAPURL,
				BaseDN:         item.BaseDN,
				BindDN:         item.BindDN,
				UserFilter:     item.UserFilter,
				IDAttribute:    item.IDAttribute,
				EmailAttribute: item.EmailAttribute,
				NameAttribute:  item.NameAttribute,
				CACertificate:  item.CACertificate,
			},
			Secret: item.Secret,
		}
		if err := auth.ValidateProvider(&provider); err != nil {
			return nil, fmt.Errorf("invalid deployment auth provider %q: %w", item.ID, err)
		}
		providers = append(providers, provider)
	}
	return providers, nil
}
