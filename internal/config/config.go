package config

import (
	"encoding/base64"
	"fmt"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"openrum/internal/chtopology"
	"openrum/internal/mailer"
)

type Service string

const (
	ServiceAPI      Service = "api"
	ServiceIngest   Service = "ingest"
	ServiceConsumer Service = "consumer"
	ServiceWorker   Service = "worker"
	ServiceAll      Service = "all"
)

type Config struct {
	Service                     Service
	AppEnv                      string
	PublicBaseURL               *url.URL
	ListenAddress               string
	ShutdownTimeout             time.Duration
	PostgresDSN                 string
	ClickHouseDSN               string
	ClickHouseTopology          chtopology.Mode
	ClickHouseCluster           string
	KafkaBrokers                []string
	KafkaEventTopic             string
	KafkaRetention              time.Duration
	ConsumerWorkers             int
	ConsumerFlushInterval       time.Duration
	ConsumerMaxBatchRows        int
	ConsumerWorkerBatchRows     int
	ConsumerWorkerLinger        time.Duration
	ConsumerParallelViews       bool
	RedisAddress                string
	GeoCountryHeader            string
	GeoTrustedProxies           []string
	GeoIPDatabaseEnabled        bool
	GeoIPCityDatabasePath       string
	IngestTrustedProxies        []string
	IngestBaseURL               string
	ObjectStorageProvider       ObjectStorageProvider
	ObjectStorageEndpoint       string
	ObjectStorageBucket         string
	ObjectStorageRegion         string
	ObjectStorageForcePathStyle bool
	ObjectStorageCredential     ObjectStorageCredentialSource
	ObjectStorageMaskedIdentity string
	ObjectStorageAllowlist      []string
	AllowManagedSecrets         bool
	ManagedSecretsKeyID         string
	ManagedSecretsMasterKey     []byte
	SystemSettings              []SystemSettingDefinition
	StoragePressure             StoragePressureConfig
	// UpdateCheckEnabled controls whether the API asks GitHub Releases for a newer
	// Product version. The check never sends Instance or user data.
	UpdateCheckEnabled bool
	// MCPEnabled serves the remote MCP endpoint at /mcp for personal access tokens.
	MCPEnabled bool
	// MCPRateLimitPerMinute caps POST /mcp requests per personal access token per minute.
	// Zero disables the per-token rate limit.
	MCPRateLimitPerMinute int
	// MCPMaxConcurrency caps simultaneous in-flight POST /mcp requests per personal access token.
	// Zero disables the per-token concurrency limit.
	MCPMaxConcurrency int
	// AutoMigrate runs idempotent PostgreSQL and ClickHouse migrations during API
	// or All-in-One startup under the shared PostgreSQL advisory lock before serving traffic.
	AutoMigrate bool
	// PublicDir is the directory containing the built Console static assets served
	// by the All-in-One server. Defaults to /app/public.
	PublicDir string
	// DocsURL overrides the documentation base URL shown in the Console. When empty,
	// the API falls back to the GitHub repository homepage (when update checks are enabled).
	DocsURL string
	// SMTP is the deployment's mail server. When it names a host the Console shows it as
	// locked and ignores any Console-managed server.
	SMTP mailer.Settings
	// Auth holds optional deployment-managed signup policy and external login providers.
	Auth AuthConfig
}

// StoragePressureConfig controls the optional ClickHouse capacity guard. The
// guard is deliberately opt-in because external ClickHouse providers do not
// all expose system.disks to application users.
type StoragePressureConfig struct {
	Enabled           bool
	WarningFreeRatio  float64
	CriticalFreeRatio float64
	HardStopFreeRatio float64
	RecoveryFreeRatio float64
	EmergencyRate     float64
	PollInterval      time.Duration
}

type ObjectStorageCredentialSource string

type ObjectStorageProvider string

const (
	ObjectStorageProviderNone ObjectStorageProvider = "none"
	ObjectStorageProviderOSS  ObjectStorageProvider = "oss"
	ObjectStorageProviderS3   ObjectStorageProvider = "s3"

	ObjectStorageCredentialNone             ObjectStorageCredentialSource = "none"
	ObjectStorageCredentialRAMRole          ObjectStorageCredentialSource = "ram_role"
	ObjectStorageCredentialIAMRole          ObjectStorageCredentialSource = "iam_role"
	ObjectStorageCredentialEnvironment      ObjectStorageCredentialSource = "environment"
	ObjectStorageCredentialKubernetesSecret ObjectStorageCredentialSource = "kubernetes_secret"
	ObjectStorageCredentialManaged          ObjectStorageCredentialSource = "managed_encrypted"
)

type lookupEnv func(string) (string, bool)

var serviceDefaults = map[Service]string{
	ServiceAPI:      ":8080",
	ServiceIngest:   ":8081",
	ServiceConsumer: ":8082",
	ServiceWorker:   ":8083",
	ServiceAll:      ":8080",
}

var serviceRequirements = map[Service][]string{
	ServiceAPI:      {"POSTGRES_DSN", "CLICKHOUSE_DSN", "REDIS_ADDR"},
	ServiceIngest:   {"POSTGRES_DSN", "KAFKA_BROKERS", "REDIS_ADDR"},
	ServiceConsumer: {"POSTGRES_DSN", "CLICKHOUSE_DSN", "KAFKA_BROKERS", "REDIS_ADDR"},
	ServiceWorker:   {"POSTGRES_DSN", "CLICKHOUSE_DSN"},
	ServiceAll:      {"POSTGRES_DSN", "CLICKHOUSE_DSN", "KAFKA_BROKERS", "REDIS_ADDR"},
}

func Load(service Service) (Config, error) {
	return load(service, os.LookupEnv)
}

func load(service Service, lookup lookupEnv) (Config, error) {
	defaultAddress, knownService := serviceDefaults[service]
	if !knownService {
		return Config{}, fmt.Errorf("unknown service %q", service)
	}

	values := func(key string) string {
		value, _ := lookup(key)
		return strings.TrimSpace(value)
	}

	missing := make([]string, 0)
	required := append([]string{"APP_ENV", "PUBLIC_BASE_URL"}, serviceRequirements[service]...)
	for _, key := range required {
		if values(key) == "" {
			missing = append(missing, key)
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)
		return Config{}, fmt.Errorf("missing required environment variables: %s", strings.Join(missing, ", "))
	}

	appEnv := values("APP_ENV")
	if !isSupportedEnvironment(appEnv) {
		return Config{}, fmt.Errorf("APP_ENV must be one of development, test, staging, production; got %q", appEnv)
	}

	publicBaseURL, err := url.ParseRequestURI(values("PUBLIC_BASE_URL"))
	if err != nil || publicBaseURL.Host == "" || (publicBaseURL.Scheme != "http" && publicBaseURL.Scheme != "https") {
		return Config{}, fmt.Errorf("PUBLIC_BASE_URL must be an absolute http(s) URL")
	}
	if appEnv == "production" && publicBaseURL.Scheme != "https" {
		return Config{}, fmt.Errorf("PUBLIC_BASE_URL must use https in production")
	}

	shutdownTimeout := 10 * time.Second
	if raw := values("SHUTDOWN_TIMEOUT"); raw != "" {
		shutdownTimeout, err = time.ParseDuration(raw)
		if err != nil || shutdownTimeout <= 0 {
			return Config{}, fmt.Errorf("SHUTDOWN_TIMEOUT must be a positive duration")
		}
	}

	listenAddress := values(strings.ToUpper(string(service)) + "_HTTP_ADDR")
	if listenAddress == "" {
		listenAddress = defaultAddress
	}

	topic := values("KAFKA_EVENT_TOPIC")
	if topic == "" {
		topic = "rum-events-v1"
	}
	kafkaRetention := 7 * 24 * time.Hour
	if raw := values("OPENRUM_KAFKA_RETENTION_DURATION"); raw != "" {
		kafkaRetention, err = time.ParseDuration(raw)
		if err != nil || kafkaRetention < time.Hour {
			return Config{}, fmt.Errorf("OPENRUM_KAFKA_RETENTION_DURATION must be a duration of at least 1h")
		}
	}
	systemSettings, err := loadSystemSettings(values)
	if err != nil {
		return Config{}, err
	}
	storage, err := loadObjectStorage(values, appEnv)
	if err != nil {
		return Config{}, err
	}
	allowManagedSecrets, managedKeyID, managedMasterKey, err := loadManagedSecrets(values)
	if err != nil {
		return Config{}, err
	}
	storagePressure, err := loadStoragePressure(values)
	if err != nil {
		return Config{}, err
	}

	smtpSettings, err := loadSMTP(values)
	if err != nil {
		return Config{}, err
	}
	authSettings, err := loadAuth(values)
	if err != nil {
		return Config{}, err
	}

	clickHouseTopology, err := chtopology.ParseMode(values("CLICKHOUSE_TOPOLOGY"))
	if err != nil {
		return Config{}, err
	}
	clickHouseCluster, err := chtopology.ValidateCluster(values("CLICKHOUSE_CLUSTER"))
	if err != nil {
		return Config{}, err
	}

	consumerWorkers := 4
	if raw := values("OPENRUM_CONSUMER_WORKERS"); raw != "" {
		consumerWorkers, err = strconv.Atoi(raw)
		if err != nil || consumerWorkers < 1 || consumerWorkers > 64 {
			return Config{}, fmt.Errorf("OPENRUM_CONSUMER_WORKERS must be an integer between 1 and 64")
		}
	}
	consumerFlushInterval := 10 * time.Millisecond
	if raw := values("OPENRUM_CONSUMER_FLUSH_INTERVAL"); raw != "" {
		consumerFlushInterval, err = time.ParseDuration(raw)
		if err != nil || consumerFlushInterval < time.Millisecond || consumerFlushInterval > time.Second {
			return Config{}, fmt.Errorf("OPENRUM_CONSUMER_FLUSH_INTERVAL must be between 1ms and 1s")
		}
	}
	consumerMaxBatchRows := 10_000
	if raw := values("OPENRUM_CONSUMER_MAX_BATCH_ROWS"); raw != "" {
		consumerMaxBatchRows, err = strconv.Atoi(raw)
		if err != nil || consumerMaxBatchRows < 100 || consumerMaxBatchRows > 100_000 {
			return Config{}, fmt.Errorf("OPENRUM_CONSUMER_MAX_BATCH_ROWS must be an integer between 100 and 100000")
		}
	}
	consumerWorkerBatchRows := 500
	if raw := values("OPENRUM_CONSUMER_WORKER_BATCH_ROWS"); raw != "" {
		consumerWorkerBatchRows, err = strconv.Atoi(raw)
		if err != nil || consumerWorkerBatchRows < 1 || consumerWorkerBatchRows > consumerMaxBatchRows {
			return Config{}, fmt.Errorf("OPENRUM_CONSUMER_WORKER_BATCH_ROWS must be an integer between 1 and OPENRUM_CONSUMER_MAX_BATCH_ROWS")
		}
	}
	consumerWorkerLinger := 100 * time.Millisecond
	if raw := values("OPENRUM_CONSUMER_WORKER_LINGER"); raw != "" {
		consumerWorkerLinger, err = time.ParseDuration(raw)
		if err != nil || consumerWorkerLinger < 0 || consumerWorkerLinger > time.Second {
			return Config{}, fmt.Errorf("OPENRUM_CONSUMER_WORKER_LINGER must be between 0s and 1s")
		}
	}
	consumerParallelViews := true
	if raw := values("OPENRUM_CONSUMER_PARALLEL_VIEWS"); raw != "" {
		consumerParallelViews, err = strconv.ParseBool(raw)
		if err != nil {
			return Config{}, fmt.Errorf("OPENRUM_CONSUMER_PARALLEL_VIEWS must be true or false")
		}
	}
	mcpEnabled := true
	if raw := values("OPENRUM_MCP_ENABLED"); raw != "" {
		mcpEnabled, err = strconv.ParseBool(raw)
		if err != nil {
			return Config{}, fmt.Errorf("OPENRUM_MCP_ENABLED must be true or false")
		}
	}
	mcpRateLimitPerMinute := 60
	if raw := values("OPENRUM_MCP_RATE_LIMIT_PER_MINUTE"); raw != "" {
		mcpRateLimitPerMinute, err = strconv.Atoi(raw)
		if err != nil || mcpRateLimitPerMinute < 0 || mcpRateLimitPerMinute > 10_000 {
			return Config{}, fmt.Errorf("OPENRUM_MCP_RATE_LIMIT_PER_MINUTE must be an integer between 0 and 10000")
		}
	}
	mcpMaxConcurrency := 4
	if raw := values("OPENRUM_MCP_MAX_CONCURRENCY"); raw != "" {
		mcpMaxConcurrency, err = strconv.Atoi(raw)
		if err != nil || mcpMaxConcurrency < 0 || mcpMaxConcurrency > 128 {
			return Config{}, fmt.Errorf("OPENRUM_MCP_MAX_CONCURRENCY must be an integer between 0 and 128")
		}
	}
	updateCheckEnabled := true
	if raw := values("OPENRUM_UPDATE_CHECK_ENABLED"); raw != "" {
		updateCheckEnabled, err = strconv.ParseBool(raw)
		if err != nil {
			return Config{}, fmt.Errorf("OPENRUM_UPDATE_CHECK_ENABLED must be true or false")
		}
	}
	geoIPDatabaseEnabled := true
	if raw := values("GEO_IP_DATABASE_ENABLED"); raw != "" {
		geoIPDatabaseEnabled, err = strconv.ParseBool(raw)
		if err != nil {
			return Config{}, fmt.Errorf("GEO_IP_DATABASE_ENABLED must be true or false")
		}
	}
	autoMigrate := false
	if raw := values("OPENRUM_AUTO_MIGRATE"); raw != "" {
		autoMigrate, err = strconv.ParseBool(raw)
		if err != nil {
			return Config{}, fmt.Errorf("OPENRUM_AUTO_MIGRATE must be true or false")
		}
	}
	publicDir := values("OPENRUM_PUBLIC_DIR")
	if publicDir == "" {
		publicDir = "/app/public"
	}
	docsURL := strings.TrimRight(strings.TrimSpace(values("OPENRUM_DOCS_URL")), "/")
	if docsURL != "" {
		parsedDocs, parseErr := url.Parse(docsURL)
		if parseErr != nil || (parsedDocs.Scheme != "http" && parsedDocs.Scheme != "https") || parsedDocs.Host == "" {
			return Config{}, fmt.Errorf("OPENRUM_DOCS_URL must be an absolute http or https URL")
		}
	}

	return Config{
		Service:                     service,
		AppEnv:                      appEnv,
		PublicBaseURL:               publicBaseURL,
		ListenAddress:               listenAddress,
		ShutdownTimeout:             shutdownTimeout,
		PostgresDSN:                 values("POSTGRES_DSN"),
		ClickHouseDSN:               values("CLICKHOUSE_DSN"),
		ClickHouseTopology:          clickHouseTopology,
		ClickHouseCluster:           clickHouseCluster,
		KafkaBrokers:                splitCommaSeparated(values("KAFKA_BROKERS")),
		KafkaEventTopic:             topic,
		KafkaRetention:              kafkaRetention,
		ConsumerWorkers:             consumerWorkers,
		ConsumerFlushInterval:       consumerFlushInterval,
		ConsumerMaxBatchRows:        consumerMaxBatchRows,
		ConsumerWorkerBatchRows:     consumerWorkerBatchRows,
		ConsumerWorkerLinger:        consumerWorkerLinger,
		ConsumerParallelViews:       consumerParallelViews,
		RedisAddress:                values("REDIS_ADDR"),
		GeoCountryHeader:            strings.TrimSpace(values("GEO_COUNTRY_HEADER")),
		GeoTrustedProxies:           splitCommaSeparated(values("GEO_TRUSTED_PROXIES")),
		GeoIPDatabaseEnabled:        geoIPDatabaseEnabled,
		GeoIPCityDatabasePath:       strings.TrimSpace(values("GEO_IP_CITY_DATABASE_PATH")),
		IngestTrustedProxies:        splitCommaSeparated(values("INGEST_TRUSTED_PROXIES")),
		IngestBaseURL:               strings.TrimRight(strings.TrimSpace(values("INGEST_BASE_URL")), "/"),
		ObjectStorageProvider:       storage.provider,
		ObjectStorageEndpoint:       storage.endpoint,
		ObjectStorageBucket:         storage.bucket,
		ObjectStorageRegion:         storage.region,
		ObjectStorageForcePathStyle: storage.forcePathStyle,
		ObjectStorageCredential:     storage.credential,
		ObjectStorageMaskedIdentity: storage.maskedIdentity,
		ObjectStorageAllowlist:      storage.allowlist,
		AllowManagedSecrets:         allowManagedSecrets,
		ManagedSecretsKeyID:         managedKeyID,
		ManagedSecretsMasterKey:     managedMasterKey,
		SystemSettings:              systemSettings,
		StoragePressure:             storagePressure,
		UpdateCheckEnabled:          updateCheckEnabled,
		MCPEnabled:                  mcpEnabled,
		MCPRateLimitPerMinute:       mcpRateLimitPerMinute,
		MCPMaxConcurrency:           mcpMaxConcurrency,
		AutoMigrate:                 autoMigrate,
		PublicDir:                   publicDir,
		DocsURL:                     docsURL,
		SMTP:                        smtpSettings,
		Auth:                        authSettings,
	}, nil
}

// loadSMTP reads the optional deployment mail server. Everything is off unless SMTP_HOST is set,
// and setting any other SMTP_* variable without it is an error so a typo cannot silently disable mail.
func loadSMTP(values func(string) string) (mailer.Settings, error) {
	host := values("SMTP_HOST")
	if host == "" {
		for _, key := range []string{"SMTP_PORT", "SMTP_SECURITY", "SMTP_USERNAME", "SMTP_PASSWORD", "SMTP_FROM"} {
			if values(key) != "" {
				return mailer.Settings{}, fmt.Errorf("SMTP_HOST is required when %s is set", key)
			}
		}
		return mailer.Settings{}, nil
	}
	settings := mailer.Settings{
		Host: host, Security: mailer.Security(values("SMTP_SECURITY")),
		Username: values("SMTP_USERNAME"), Password: values("SMTP_PASSWORD"), From: values("SMTP_FROM"),
	}
	if raw := values("SMTP_PORT"); raw != "" {
		port, err := strconv.Atoi(raw)
		if err != nil {
			return mailer.Settings{}, fmt.Errorf("SMTP_PORT must be an integer between 1 and 65535")
		}
		settings.Port = port
	}
	settings = settings.Normalize()
	if err := settings.Validate(); err != nil {
		return mailer.Settings{}, fmt.Errorf("SMTP configuration is invalid: %w", err)
	}
	return settings, nil
}

func loadStoragePressure(values func(string) string) (StoragePressureConfig, error) {
	result := StoragePressureConfig{
		WarningFreeRatio: 0.15, CriticalFreeRatio: 0.10, HardStopFreeRatio: 0.05, RecoveryFreeRatio: 0.10,
		EmergencyRate: 0.10, PollInterval: 30 * time.Second,
	}
	if raw := values("OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED"); raw != "" {
		enabled, err := strconv.ParseBool(raw)
		if err != nil {
			return StoragePressureConfig{}, fmt.Errorf("OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED must be true or false")
		}
		result.Enabled = enabled
	}
	for key, destination := range map[string]*float64{
		"OPENRUM_STORAGE_WARNING_FREE_RATIO":   &result.WarningFreeRatio,
		"OPENRUM_STORAGE_CRITICAL_FREE_RATIO":  &result.CriticalFreeRatio,
		"OPENRUM_STORAGE_HARD_STOP_FREE_RATIO": &result.HardStopFreeRatio,
		"OPENRUM_STORAGE_RECOVERY_FREE_RATIO":  &result.RecoveryFreeRatio,
	} {
		if raw := values(key); raw != "" {
			parsed, err := strconv.ParseFloat(raw, 64)
			if err != nil || parsed <= 0 || parsed > 1 {
				return StoragePressureConfig{}, fmt.Errorf("%s must be greater than 0 and at most 1", key)
			}
			*destination = parsed
		}
	}
	if raw := values("OPENRUM_STORAGE_EMERGENCY_SAMPLE_RATE"); raw != "" {
		parsed, err := strconv.ParseFloat(raw, 64)
		if err != nil || parsed < 0 || parsed > 1 {
			return StoragePressureConfig{}, fmt.Errorf("OPENRUM_STORAGE_EMERGENCY_SAMPLE_RATE must be between 0 and 1")
		}
		result.EmergencyRate = parsed
	}
	if raw := values("OPENRUM_STORAGE_POLL_INTERVAL"); raw != "" {
		parsed, err := time.ParseDuration(raw)
		if err != nil || parsed < 10*time.Second || parsed > 10*time.Minute {
			return StoragePressureConfig{}, fmt.Errorf("OPENRUM_STORAGE_POLL_INTERVAL must be between 10s and 10m")
		}
		result.PollInterval = parsed
	}
	if !(result.HardStopFreeRatio < result.CriticalFreeRatio &&
		result.CriticalFreeRatio <= result.RecoveryFreeRatio &&
		result.RecoveryFreeRatio < result.WarningFreeRatio) {
		return StoragePressureConfig{}, fmt.Errorf("storage pressure ratios must satisfy hard stop < critical <= recovery < warning")
	}
	return result, nil
}

// IngestEnvelopeURL is the endpoint the development data generator posts to.
// It falls back to the public origin, where the bundled reverse proxy already
// exposes ingest, so a developer running only the API on the host needs no
// extra configuration. Accepts INGEST_BASE_URL with or without a trailing
// /ingest prefix.
func (configuration Config) IngestEnvelopeURL() string {
	base := strings.TrimRight(configuration.IngestBaseURL, "/")
	if base == "" && configuration.PublicBaseURL != nil {
		base = strings.TrimRight(configuration.PublicBaseURL.String(), "/") + "/ingest"
	} else if base != "" && !strings.HasSuffix(base, "/ingest") {
		base += "/ingest"
	}
	return base + "/v1/envelope"
}

// IngestInternalTestEventURL returns the internal ingest endpoint used by the
// API to forward synthetic Console test events without talking to Kafka
// directly. Returns empty when INGEST_BASE_URL is not configured.
func (configuration Config) IngestInternalTestEventURL() string {
	base := strings.TrimRight(configuration.IngestBaseURL, "/")
	if base == "" {
		return ""
	}
	base = strings.TrimSuffix(base, "/ingest")
	return strings.TrimRight(base, "/") + "/internal/v1/test-event"
}

// PublicIngestEnvelopeURL is the browser-facing ingest URL embedded in project
// DSNs. It uses PublicBaseURL (where the reverse proxy exposes both /ingest and
// /api on one origin) rather than the internal container-to-container
// INGEST_BASE_URL.
func (configuration Config) PublicIngestEnvelopeURL() string {
	if configuration.PublicBaseURL != nil {
		return strings.TrimRight(configuration.PublicBaseURL.String(), "/") + "/ingest/v1/envelope"
	}
	return configuration.IngestEnvelopeURL()
}

func loadManagedSecrets(values func(string) string) (bool, string, []byte, error) {
	raw := values("OPENRUM_ALLOW_MANAGED_SECRETS")
	encoded := values("OPENRUM_MASTER_KEY")
	if raw != "" {
		allowed, err := strconv.ParseBool(raw)
		if err != nil {
			return false, "", nil, fmt.Errorf("OPENRUM_ALLOW_MANAGED_SECRETS must be true or false")
		}
		if !allowed {
			return false, "", nil, nil
		}
	} else if encoded == "" {
		return false, "", nil, nil
	}
	material, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(material) != 32 {
		return false, "", nil, fmt.Errorf("OPENRUM_MASTER_KEY must be base64 for exactly 32 bytes")
	}
	keyID := values("OPENRUM_MASTER_KEY_ID")
	if keyID == "" {
		keyID = "v1"
	}
	if len(keyID) > 32 {
		return false, "", nil, fmt.Errorf("OPENRUM_MASTER_KEY_ID must not exceed 32 characters")
	}
	return true, keyID, material, nil
}

type objectStorageConfig struct {
	provider       ObjectStorageProvider
	endpoint       string
	bucket         string
	region         string
	forcePathStyle bool
	credential     ObjectStorageCredentialSource
	maskedIdentity string
	allowlist      []string
}

func loadObjectStorage(values func(string) string, appEnv string) (objectStorageConfig, error) {
	provider := ObjectStorageProvider(strings.ToLower(values("OBJECT_STORAGE_PROVIDER")))
	if provider == "" && (values("OSS_ENDPOINT") != "" || values("OSS_BUCKET") != "" || values("OSS_REGION") != "") {
		provider = ObjectStorageProviderOSS
	}
	if provider == "" {
		provider = ObjectStorageProviderNone
	}
	if provider != ObjectStorageProviderNone && provider != ObjectStorageProviderOSS && provider != ObjectStorageProviderS3 {
		return objectStorageConfig{}, fmt.Errorf("OBJECT_STORAGE_PROVIDER must be one of oss or s3")
	}
	endpoint, bucket, region := values("OBJECT_STORAGE_ENDPOINT"), values("OBJECT_STORAGE_BUCKET"), values("OBJECT_STORAGE_REGION")
	if provider == ObjectStorageProviderOSS {
		endpoint, bucket, region = firstValue(endpoint, values("OSS_ENDPOINT")), firstValue(bucket, values("OSS_BUCKET")), firstValue(region, values("OSS_REGION"))
	}
	if provider == ObjectStorageProviderNone {
		if endpoint != "" || bucket != "" || region != "" {
			return objectStorageConfig{}, fmt.Errorf("OBJECT_STORAGE_PROVIDER is required when object storage fields are configured")
		}
		return objectStorageConfig{provider: provider, credential: ObjectStorageCredentialNone}, nil
	}
	if bucket == "" || region == "" {
		return objectStorageConfig{}, fmt.Errorf("OBJECT_STORAGE_BUCKET and OBJECT_STORAGE_REGION are required when object storage is enabled")
	}
	if err := ValidateObjectStorageBucket(bucket); err != nil {
		return objectStorageConfig{}, err
	}
	allowlist := splitCommaSeparated(firstValue(values("OPENRUM_OBJECT_STORAGE_ENDPOINT_ALLOWLIST"), values("OPENRUM_OSS_ENDPOINT_ALLOWLIST")))
	if err := ValidateObjectStorageEndpoint(endpoint, appEnv, provider, allowlist); err != nil {
		return objectStorageConfig{}, err
	}
	forcePathStyle := provider == ObjectStorageProviderS3 && endpoint != ""
	if raw := values("OBJECT_STORAGE_FORCE_PATH_STYLE"); raw != "" {
		parsed, err := strconv.ParseBool(raw)
		if err != nil {
			return objectStorageConfig{}, fmt.Errorf("OBJECT_STORAGE_FORCE_PATH_STYLE must be true or false")
		}
		forcePathStyle = parsed
	}
	credential, maskedIdentity, err := objectStorageCredentials(values, provider)
	if err != nil {
		return objectStorageConfig{}, err
	}
	return objectStorageConfig{
		provider: provider, endpoint: endpoint, bucket: bucket, region: region, forcePathStyle: forcePathStyle,
		credential: credential, maskedIdentity: maskedIdentity, allowlist: allowlist,
	}, nil
}

func objectStorageCredentials(values func(string) string, provider ObjectStorageProvider) (ObjectStorageCredentialSource, string, error) {
	accessKeyID, accessKeySecret := values("AWS_ACCESS_KEY_ID"), values("AWS_SECRET_ACCESS_KEY")
	credentialName := "AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY"
	roleSource := ObjectStorageCredentialIAMRole
	if provider == ObjectStorageProviderOSS {
		accessKeyID, accessKeySecret = values("OSS_ACCESS_KEY_ID"), values("OSS_ACCESS_KEY_SECRET")
		credentialName = "OSS_ACCESS_KEY_ID and OSS_ACCESS_KEY_SECRET"
		roleSource = ObjectStorageCredentialRAMRole
	}
	if (accessKeyID == "") != (accessKeySecret == "") {
		return "", "", fmt.Errorf("%s must be configured together", credentialName)
	}
	if accessKeyID != "" {
		source := ObjectStorageCredentialEnvironment
		if values("KUBERNETES_SERVICE_HOST") != "" {
			source = ObjectStorageCredentialKubernetesSecret
		}
		return source, maskCredentialIdentity(accessKeyID), nil
	}
	return roleSource, "运行时角色（启动后解析）", nil
}

func maskCredentialIdentity(value string) string {
	runes := []rune(value)
	if len(runes) <= 7 {
		return "••••"
	}
	return string(runes[:3]) + "••••" + string(runes[len(runes)-4:])
}

// ValidateObjectStorageBucket enforces standard S3/OSS bucket naming rules so
// invalid names fail fast with a clear validation error instead of an opaque
// SDK network error.
func ValidateObjectStorageBucket(bucket string) error {
	bucket = strings.TrimSpace(bucket)
	if len(bucket) < 3 || len(bucket) > 63 {
		return fmt.Errorf("OBJECT_STORAGE_BUCKET must be 3 to 63 characters long")
	}
	if !isLowerAlnum(bucket[0]) || !isLowerAlnum(bucket[len(bucket)-1]) {
		return fmt.Errorf("OBJECT_STORAGE_BUCKET must start and end with a lowercase letter or digit")
	}
	prevDot := false
	for i := 0; i < len(bucket); i++ {
		ch := bucket[i]
		if !isLowerAlnum(ch) && ch != '-' && ch != '.' {
			return fmt.Errorf("OBJECT_STORAGE_BUCKET may contain only lowercase letters, digits, hyphens and dots")
		}
		if ch == '.' && prevDot {
			return fmt.Errorf("OBJECT_STORAGE_BUCKET must not contain consecutive dots")
		}
		prevDot = ch == '.'
	}
	return nil
}

func isLowerAlnum(ch byte) bool {
	return (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')
}

// ValidateObjectStorageEndpoint applies the SSRF boundary shared by deployment
// configuration and Console-managed storage: outside production any http(s) URL is
// accepted, while production requires https and an Alibaba OSS or allowlisted host.
func ValidateObjectStorageEndpoint(raw, appEnv string, provider ObjectStorageProvider, allowlist []string) error {
	if raw == "" {
		return nil
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") ||
		parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return fmt.Errorf("OBJECT_STORAGE_ENDPOINT must be an absolute http(s) URL without credentials, query, or fragment")
	}
	if parsed.Path != "" && parsed.Path != "/" {
		return fmt.Errorf("OBJECT_STORAGE_ENDPOINT must not include a path; configure the bucket name separately")
	}
	if appEnv != "production" {
		return nil
	}
	if parsed.Scheme != "https" {
		return fmt.Errorf("OBJECT_STORAGE_ENDPOINT must use https in production")
	}
	host := strings.ToLower(parsed.Hostname())
	if provider == ObjectStorageProviderOSS && (host == "aliyuncs.com" || strings.HasSuffix(host, ".aliyuncs.com")) {
		return nil
	}
	for _, allowed := range allowlist {
		if strings.EqualFold(strings.TrimSpace(allowed), host) {
			return nil
		}
	}
	return fmt.Errorf("OBJECT_STORAGE_ENDPOINT host must be listed in OPENRUM_OBJECT_STORAGE_ENDPOINT_ALLOWLIST")
}

func firstValue(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

func isSupportedEnvironment(value string) bool {
	switch value {
	case "development", "test", "staging", "production":
		return true
	default:
		return false
	}
}

func splitCommaSeparated(value string) []string {
	if value == "" {
		return nil
	}
	parts := strings.Split(value, ",")
	result := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			result = append(result, trimmed)
		}
	}
	return result
}
