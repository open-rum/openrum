package config

import (
	"bytes"
	"encoding/base64"
	"strings"
	"testing"
	"time"

	"openrum/internal/chtopology"
)

func TestLoadValidConfigurationForEveryService(t *testing.T) {
	environment := map[string]string{
		"APP_ENV":         "test",
		"PUBLIC_BASE_URL": "http://127.0.0.1:8080",
		"POSTGRES_DSN":    "postgres://openrum:test@127.0.0.1/openrum",
		"CLICKHOUSE_DSN":  "clickhouse://127.0.0.1/openrum",
		"KAFKA_BROKERS":   "127.0.0.1:9092, 127.0.0.1:9093",
		"REDIS_ADDR":      "127.0.0.1:6379",
	}
	lookup := mapLookup(environment)

	for _, service := range []Service{ServiceAPI, ServiceIngest, ServiceConsumer, ServiceWorker, ServiceAll} {
		t.Run(string(service), func(t *testing.T) {
			configuration, err := load(service, lookup)
			if err != nil {
				t.Fatalf("load(%q) error = %v", service, err)
			}
			if configuration.Service != service {
				t.Fatalf("Service = %q, want %q", configuration.Service, service)
			}
			if configuration.ShutdownTimeout != 10*time.Second {
				t.Fatalf("ShutdownTimeout = %s, want 10s", configuration.ShutdownTimeout)
			}
			if configuration.KafkaEventTopic != "rum-events-v1" {
				t.Fatalf("KafkaEventTopic = %q, want rum-events-v1", configuration.KafkaEventTopic)
			}
			if configuration.KafkaRetention != 7*24*time.Hour {
				t.Fatalf("KafkaRetention = %s, want 168h", configuration.KafkaRetention)
			}
			if configuration.ObjectStorageProvider != ObjectStorageProviderNone {
				t.Fatalf("ObjectStorageProvider = %q, want optional storage disabled", configuration.ObjectStorageProvider)
			}
			if configuration.ClickHouseTopology != chtopology.ModeAuto {
				t.Fatalf("ClickHouseTopology = %q, want auto", configuration.ClickHouseTopology)
			}
			if configuration.ClickHouseCluster != chtopology.DefaultCluster {
				t.Fatalf("ClickHouseCluster = %q, want %q", configuration.ClickHouseCluster, chtopology.DefaultCluster)
			}
		})
	}
}

func TestClickHouseTopologyConfiguration(t *testing.T) {
	base := func() map[string]string {
		return map[string]string{
			"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:8080",
			"POSTGRES_DSN": "postgres://localhost/openrum", "CLICKHOUSE_DSN": "clickhouse://localhost/openrum",
			"KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379",
		}
	}

	env := base()
	env["CLICKHOUSE_TOPOLOGY"] = "shared"
	env["CLICKHOUSE_CLUSTER"] = "analytics_cluster"
	configuration, err := load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatal(err)
	}
	if configuration.ClickHouseTopology != chtopology.ModeShared || configuration.ClickHouseCluster != "analytics_cluster" {
		t.Fatalf("got topology=%q cluster=%q", configuration.ClickHouseTopology, configuration.ClickHouseCluster)
	}

	env = base()
	env["CLICKHOUSE_TOPOLOGY"] = "invalid"
	if _, err := load(ServiceAPI, mapLookup(env)); err == nil || !strings.Contains(err.Error(), "CLICKHOUSE_TOPOLOGY") {
		t.Fatalf("err=%v, want CLICKHOUSE_TOPOLOGY error", err)
	}

	env = base()
	env["CLICKHOUSE_CLUSTER"] = "bad;cluster"
	if _, err := load(ServiceAPI, mapLookup(env)); err == nil || !strings.Contains(err.Error(), "CLICKHOUSE_CLUSTER") {
		t.Fatalf("err=%v, want CLICKHOUSE_CLUSTER error", err)
	}
}

func TestAPIDoesNotRequireKafkaAndSupportsAutoMigrateAndIngestURLs(t *testing.T) {
	env := map[string]string{
		"APP_ENV":         "test",
		"PUBLIC_BASE_URL": "http://localhost:8080",
		"POSTGRES_DSN":    "postgres://localhost/openrum",
		"CLICKHOUSE_DSN":  "clickhouse://localhost/openrum",
		"REDIS_ADDR":      "localhost:6379",
	}
	configuration, err := load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatalf("api load without KAFKA_BROKERS failed: %v", err)
	}
	if configuration.AutoMigrate {
		t.Fatal("AutoMigrate should default to false")
	}
	if configuration.IngestInternalTestEventURL() != "" {
		t.Fatalf("expected empty internal test-event URL, got %q", configuration.IngestInternalTestEventURL())
	}

	env["OPENRUM_AUTO_MIGRATE"] = "true"
	env["INGEST_BASE_URL"] = "http://ingest:8081"
	configuration, err = load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatal(err)
	}
	if !configuration.AutoMigrate {
		t.Fatal("AutoMigrate should honour true")
	}
	if got := configuration.IngestEnvelopeURL(); got != "http://ingest:8081/ingest/v1/envelope" {
		t.Fatalf("IngestEnvelopeURL=%q", got)
	}
	if got := configuration.IngestInternalTestEventURL(); got != "http://ingest:8081/internal/v1/test-event" {
		t.Fatalf("IngestInternalTestEventURL=%q", got)
	}

	env["INGEST_BASE_URL"] = "http://ingest:8081/ingest/"
	configuration, err = load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatal(err)
	}
	if got := configuration.IngestEnvelopeURL(); got != "http://ingest:8081/ingest/v1/envelope" {
		t.Fatalf("IngestEnvelopeURL with /ingest=%q", got)
	}
	if got := configuration.IngestInternalTestEventURL(); got != "http://ingest:8081/internal/v1/test-event" {
		t.Fatalf("IngestInternalTestEventURL with /ingest=%q", got)
	}

	env["OPENRUM_AUTO_MIGRATE"] = "maybe"
	if _, err := load(ServiceAPI, mapLookup(env)); err == nil || !strings.Contains(err.Error(), "OPENRUM_AUTO_MIGRATE") {
		t.Fatalf("invalid OPENRUM_AUTO_MIGRATE err=%v", err)
	}
}

func TestLoadReportsAllMissingRequiredValues(t *testing.T) {
	_, err := load(ServiceIngest, mapLookup(map[string]string{}))
	if err == nil {
		t.Fatal("load() error = nil, want validation error")
	}
	for _, key := range []string{"APP_ENV", "KAFKA_BROKERS", "POSTGRES_DSN", "PUBLIC_BASE_URL", "REDIS_ADDR"} {
		if !strings.Contains(err.Error(), key) {
			t.Errorf("error %q does not mention %s", err, key)
		}
	}
}

func TestLoadRejectsInvalidCommonValues(t *testing.T) {
	base := map[string]string{
		"APP_ENV":         "test",
		"PUBLIC_BASE_URL": "http://localhost:8080",
		"KAFKA_BROKERS":   "localhost:9092",
		"REDIS_ADDR":      "localhost:6379",
		"POSTGRES_DSN":    "postgres://openrum:test@localhost/openrum",
	}
	tests := []struct {
		name  string
		key   string
		value string
		want  string
	}{
		{name: "environment", key: "APP_ENV", value: "prod", want: "APP_ENV"},
		{name: "public URL", key: "PUBLIC_BASE_URL", value: "/relative", want: "PUBLIC_BASE_URL"},
		{name: "shutdown timeout", key: "SHUTDOWN_TIMEOUT", value: "forever", want: "SHUTDOWN_TIMEOUT"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			environment := make(map[string]string, len(base)+1)
			for key, value := range base {
				environment[key] = value
			}
			environment[test.key] = test.value
			_, err := load(ServiceIngest, mapLookup(environment))
			if err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("load() error = %v, want error containing %q", err, test.want)
			}
		})
	}
}

func TestUpdateCheckEnabledDefaultsTrue(t *testing.T) {
	base := map[string]string{
		"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:8080",
		"POSTGRES_DSN": "postgres://localhost/openrum", "CLICKHOUSE_DSN": "clickhouse://localhost/openrum",
		"KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379",
	}
	configuration, err := load(ServiceAPI, mapLookup(base))
	if err != nil {
		t.Fatal(err)
	}
	if !configuration.UpdateCheckEnabled {
		t.Fatal("update check should default to enabled")
	}

	base["OPENRUM_UPDATE_CHECK_ENABLED"] = "false"
	configuration, err = load(ServiceAPI, mapLookup(base))
	if err != nil {
		t.Fatal(err)
	}
	if configuration.UpdateCheckEnabled {
		t.Fatal("update check should honour false")
	}

	base["OPENRUM_UPDATE_CHECK_ENABLED"] = "maybe"
	if _, err := load(ServiceAPI, mapLookup(base)); err == nil || !strings.Contains(err.Error(), "OPENRUM_UPDATE_CHECK_ENABLED") {
		t.Fatalf("err=%v", err)
	}

	delete(base, "OPENRUM_UPDATE_CHECK_ENABLED")
	base["OPENRUM_DOCS_URL"] = "https://docs.example.com/docs/"
	configuration, err = load(ServiceAPI, mapLookup(base))
	if err != nil || configuration.DocsURL != "https://docs.example.com/docs" {
		t.Fatalf("docsURL=%q err=%v", configuration.DocsURL, err)
	}
	base["OPENRUM_DOCS_URL"] = "/relative/docs"
	if _, err := load(ServiceAPI, mapLookup(base)); err == nil || !strings.Contains(err.Error(), "OPENRUM_DOCS_URL") {
		t.Fatalf("err=%v", err)
	}
}

func TestGeoIPDatabaseIsOnUnlessExplicitlyDisabled(t *testing.T) {
	base := map[string]string{
		"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:8080",
		"KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379", "POSTGRES_DSN": "postgres://localhost/openrum",
	}
	configuration, err := load(ServiceIngest, mapLookup(base))
	if err != nil {
		t.Fatal(err)
	}
	// Countries must resolve on a fresh installation with no extra setting.
	if !configuration.GeoIPDatabaseEnabled {
		t.Fatal("the built-in IP database should default to enabled")
	}
	base["GEO_IP_DATABASE_ENABLED"] = "false"
	if configuration, err = load(ServiceIngest, mapLookup(base)); err != nil || configuration.GeoIPDatabaseEnabled {
		t.Fatalf("enabled=%v err=%v, want disabled", configuration.GeoIPDatabaseEnabled, err)
	}
	base["GEO_IP_DATABASE_ENABLED"] = "sometimes"
	if _, err := load(ServiceIngest, mapLookup(base)); err == nil || !strings.Contains(err.Error(), "GEO_IP_DATABASE_ENABLED") {
		t.Fatalf("err=%v", err)
	}
}

func TestStoragePressureConfiguration(t *testing.T) {
	base := map[string]string{
		"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:8080",
		"POSTGRES_DSN": "postgres://localhost/openrum", "CLICKHOUSE_DSN": "clickhouse://localhost/openrum",
		"KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379",
		"OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED": "true",
		"OPENRUM_STORAGE_WARNING_FREE_RATIO":     "0.20",
		"OPENRUM_STORAGE_CRITICAL_FREE_RATIO":    "0.12",
		"OPENRUM_STORAGE_HARD_STOP_FREE_RATIO":   "0.06",
		"OPENRUM_STORAGE_RECOVERY_FREE_RATIO":    "0.14",
		"OPENRUM_STORAGE_EMERGENCY_SAMPLE_RATE":  "0.05",
		"OPENRUM_STORAGE_POLL_INTERVAL":          "45s",
	}
	configuration, err := load(ServiceAPI, mapLookup(base))
	if err != nil {
		t.Fatal(err)
	}
	pressure := configuration.StoragePressure
	if !pressure.Enabled || pressure.WarningFreeRatio != 0.20 || pressure.CriticalFreeRatio != 0.12 ||
		pressure.HardStopFreeRatio != 0.06 || pressure.RecoveryFreeRatio != 0.14 ||
		pressure.EmergencyRate != 0.05 || pressure.PollInterval != 45*time.Second {
		t.Fatalf("pressure=%+v", pressure)
	}

	base["OPENRUM_STORAGE_RECOVERY_FREE_RATIO"] = "0.10"
	if _, err := load(ServiceAPI, mapLookup(base)); err == nil || !strings.Contains(err.Error(), "hard stop < critical <= recovery < warning") {
		t.Fatalf("invalid ratio ordering err=%v", err)
	}
}

func TestLoadRequiresHTTPSInProduction(t *testing.T) {
	environment := map[string]string{
		"APP_ENV":         "production",
		"PUBLIC_BASE_URL": "http://rum.example.com",
		"KAFKA_BROKERS":   "localhost:9092",
		"REDIS_ADDR":      "localhost:6379",
		"POSTGRES_DSN":    "postgres://openrum:test@localhost/openrum",
	}
	_, err := load(ServiceIngest, mapLookup(environment))
	if err == nil || !strings.Contains(err.Error(), "https") {
		t.Fatalf("load() error=%v", err)
	}
}

func TestObjectStorageCredentialSourcesAndMaskedIdentity(t *testing.T) {
	base := map[string]string{
		"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:8080",
		"POSTGRES_DSN": "postgres://localhost/openrum", "CLICKHOUSE_DSN": "clickhouse://localhost/openrum",
		"KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379",
		"OBJECT_STORAGE_PROVIDER": "oss", "OBJECT_STORAGE_REGION": "cn-hangzhou", "OBJECT_STORAGE_BUCKET": "openrum-test",
	}
	configuration, err := load(ServiceAPI, mapLookup(base))
	if err != nil {
		t.Fatal(err)
	}
	if configuration.ObjectStorageCredential != ObjectStorageCredentialRAMRole {
		t.Fatalf("source=%q", configuration.ObjectStorageCredential)
	}

	base["OSS_ACCESS_KEY_ID"] = "LTAI1234567890"
	base["OSS_ACCESS_KEY_SECRET"] = "secret-value"
	configuration, err = load(ServiceAPI, mapLookup(base))
	if err != nil {
		t.Fatal(err)
	}
	if configuration.ObjectStorageCredential != ObjectStorageCredentialEnvironment || configuration.ObjectStorageMaskedIdentity != "LTA••••7890" {
		t.Fatalf("source=%q identity=%q", configuration.ObjectStorageCredential, configuration.ObjectStorageMaskedIdentity)
	}
	base["KUBERNETES_SERVICE_HOST"] = "10.0.0.1"
	configuration, err = load(ServiceAPI, mapLookup(base))
	if err != nil || configuration.ObjectStorageCredential != ObjectStorageCredentialKubernetesSecret {
		t.Fatalf("source=%q err=%v", configuration.ObjectStorageCredential, err)
	}

	delete(base, "OSS_ACCESS_KEY_ID")
	delete(base, "OSS_ACCESS_KEY_SECRET")
	delete(base, "KUBERNETES_SERVICE_HOST")
	base["OBJECT_STORAGE_PROVIDER"] = "s3"
	base["AWS_ACCESS_KEY_ID"] = "AKIA1234567890"
	base["AWS_SECRET_ACCESS_KEY"] = "secret-value"
	configuration, err = load(ServiceAPI, mapLookup(base))
	if err != nil || configuration.ObjectStorageCredential != ObjectStorageCredentialEnvironment || configuration.ObjectStorageMaskedIdentity != "AKI••••7890" {
		t.Fatalf("source=%q identity=%q err=%v", configuration.ObjectStorageCredential, configuration.ObjectStorageMaskedIdentity, err)
	}
}

func TestObjectStorageRejectsPartialCredentialsAndUnsafeProductionEndpoint(t *testing.T) {
	base := map[string]string{
		"APP_ENV": "production", "PUBLIC_BASE_URL": "https://rum.example.com",
		"POSTGRES_DSN": "postgres://localhost/openrum", "CLICKHOUSE_DSN": "clickhouse://localhost/openrum",
		"KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379",
		"OBJECT_STORAGE_PROVIDER": "oss", "OBJECT_STORAGE_REGION": "cn-hangzhou", "OBJECT_STORAGE_BUCKET": "openrum-test",
	}
	base["OSS_ACCESS_KEY_ID"] = "only-id"
	if _, err := load(ServiceAPI, mapLookup(base)); err == nil || !strings.Contains(err.Error(), "configured together") {
		t.Fatalf("partial credentials err=%v", err)
	}
	delete(base, "OSS_ACCESS_KEY_ID")
	base["OBJECT_STORAGE_ENDPOINT"] = "http://127.0.0.1:9000"
	if _, err := load(ServiceAPI, mapLookup(base)); err == nil || !strings.Contains(err.Error(), "https") {
		t.Fatalf("insecure endpoint err=%v", err)
	}
	base["OBJECT_STORAGE_ENDPOINT"] = "https://storage.example.com"
	if _, err := load(ServiceAPI, mapLookup(base)); err == nil || !strings.Contains(err.Error(), "ALLOWLIST") {
		t.Fatalf("custom endpoint err=%v", err)
	}
	base["OPENRUM_OBJECT_STORAGE_ENDPOINT_ALLOWLIST"] = "storage.example.com"
	if _, err := load(ServiceAPI, mapLookup(base)); err != nil {
		t.Fatalf("allowlisted endpoint err=%v", err)
	}
}

func TestObjectStorageProviderValidationAndLegacyOSSCompatibility(t *testing.T) {
	base := map[string]string{
		"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:8080",
		"POSTGRES_DSN": "postgres://localhost/openrum", "CLICKHOUSE_DSN": "clickhouse://localhost/openrum",
		"KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379",
	}
	base["OBJECT_STORAGE_PROVIDER"] = "azure"
	if _, err := load(ServiceAPI, mapLookup(base)); err == nil || !strings.Contains(err.Error(), "OBJECT_STORAGE_PROVIDER") {
		t.Fatalf("provider err=%v", err)
	}
	base["OBJECT_STORAGE_PROVIDER"] = "s3"
	if _, err := load(ServiceAPI, mapLookup(base)); err == nil || !strings.Contains(err.Error(), "OBJECT_STORAGE_BUCKET") {
		t.Fatalf("partial configuration err=%v", err)
	}
	delete(base, "OBJECT_STORAGE_PROVIDER")
	base["OSS_REGION"], base["OSS_BUCKET"] = "cn-hangzhou", "legacy-bucket"
	configuration, err := load(ServiceAPI, mapLookup(base))
	if err != nil || configuration.ObjectStorageProvider != ObjectStorageProviderOSS || configuration.ObjectStorageBucket != "legacy-bucket" {
		t.Fatalf("configuration=%+v err=%v", configuration, err)
	}
}

func TestManagedSecretsAutoEnableAndCompatibility(t *testing.T) {
	validMasterKey := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0x42}, 32))
	base := func() map[string]string {
		return map[string]string{
			"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:8080",
			"POSTGRES_DSN": "postgres://localhost/openrum", "CLICKHOUSE_DSN": "clickhouse://localhost/openrum",
			"KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379",
		}
	}

	// Disabled when neither variable is set.
	configuration, err := load(ServiceAPI, mapLookup(base()))
	if err != nil {
		t.Fatal(err)
	}
	if configuration.AllowManagedSecrets || len(configuration.ManagedSecretsMasterKey) != 0 {
		t.Fatalf("expected managed secrets disabled by default, got %#v", configuration)
	}

	// Automatically enabled when a valid OPENRUM_MASTER_KEY is provided.
	env := base()
	env["OPENRUM_MASTER_KEY"] = validMasterKey
	configuration, err = load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatal(err)
	}
	if !configuration.AllowManagedSecrets || configuration.ManagedSecretsKeyID != "v1" || len(configuration.ManagedSecretsMasterKey) != 32 {
		t.Fatalf("expected managed secrets auto-enabled, got %#v", configuration)
	}

	// Invalid OPENRUM_MASTER_KEY fails fast even without OPENRUM_ALLOW_MANAGED_SECRETS.
	env = base()
	env["OPENRUM_MASTER_KEY"] = "not-valid-base64"
	if _, err := load(ServiceAPI, mapLookup(env)); err == nil || !strings.Contains(err.Error(), "OPENRUM_MASTER_KEY") {
		t.Fatalf("invalid master key err = %v", err)
	}

	// Explicit OPENRUM_ALLOW_MANAGED_SECRETS=false disables managed secrets even with a master key.
	env = base()
	env["OPENRUM_ALLOW_MANAGED_SECRETS"] = "false"
	env["OPENRUM_MASTER_KEY"] = validMasterKey
	configuration, err = load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatal(err)
	}
	if configuration.AllowManagedSecrets || len(configuration.ManagedSecretsMasterKey) != 0 {
		t.Fatalf("expected explicit false to disable managed secrets, got %#v", configuration)
	}

	// Explicit OPENRUM_ALLOW_MANAGED_SECRETS=true without master key fails with clear error.
	env = base()
	env["OPENRUM_ALLOW_MANAGED_SECRETS"] = "true"
	if _, err := load(ServiceAPI, mapLookup(env)); err == nil || !strings.Contains(err.Error(), "OPENRUM_MASTER_KEY") {
		t.Fatalf("managed secrets accepted without master key: err=%v", err)
	}

	// Backward compatibility: explicit true + master key + custom key ID.
	env["OPENRUM_MASTER_KEY"] = validMasterKey
	env["OPENRUM_MASTER_KEY_ID"] = "rotation-2"
	configuration, err = load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatal(err)
	}
	if !configuration.AllowManagedSecrets || configuration.ManagedSecretsKeyID != "rotation-2" || len(configuration.ManagedSecretsMasterKey) != 32 {
		t.Fatalf("managed secret configuration not loaded safely: %#v", configuration)
	}

	// Invalid boolean value for OPENRUM_ALLOW_MANAGED_SECRETS fails fast.
	env = base()
	env["OPENRUM_ALLOW_MANAGED_SECRETS"] = "maybe"
	if _, err := load(ServiceAPI, mapLookup(env)); err == nil || !strings.Contains(err.Error(), "OPENRUM_ALLOW_MANAGED_SECRETS") {
		t.Fatalf("invalid boolean err = %v", err)
	}
}

func mapLookup(values map[string]string) lookupEnv {
	return func(key string) (string, bool) {
		value, ok := values[key]
		return value, ok
	}
}

func smtpBase() map[string]string {
	return map[string]string{
		"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:8080",
		"POSTGRES_DSN": "postgres://openrum:test@127.0.0.1/openrum", "CLICKHOUSE_DSN": "clickhouse://127.0.0.1/openrum",
		"KAFKA_BROKERS": "127.0.0.1:9092", "REDIS_ADDR": "127.0.0.1:6379",
	}
}

func TestLoadSMTPIsOffByDefault(t *testing.T) {
	configuration, err := load(ServiceAPI, mapLookup(smtpBase()))
	if err != nil {
		t.Fatal(err)
	}
	if configuration.SMTP.Configured() {
		t.Fatalf("SMTP = %+v, want unconfigured", configuration.SMTP)
	}
}

func TestLoadSMTPAppliesDefaults(t *testing.T) {
	environment := smtpBase()
	environment["SMTP_HOST"] = "smtp.example.com"
	environment["SMTP_FROM"] = "no-reply@example.com"
	configuration, err := load(ServiceAPI, mapLookup(environment))
	if err != nil {
		t.Fatal(err)
	}
	if got := configuration.SMTP; got.Port != 587 || got.Security != "starttls" || got.Username != "" {
		t.Fatalf("SMTP = %+v, want STARTTLS on 587 without credentials", got)
	}
	environment["SMTP_SECURITY"] = "TLS"
	environment["SMTP_USERNAME"], environment["SMTP_PASSWORD"] = "mailer", "secret"
	configuration, err = load(ServiceAPI, mapLookup(environment))
	if err != nil {
		t.Fatal(err)
	}
	if got := configuration.SMTP; got.Port != 465 || got.Security != "tls" || got.Password != "secret" {
		t.Fatalf("SMTP = %+v, want TLS on 465 with credentials", got)
	}
}

func TestLoadSMTPRejectsInvalidSettings(t *testing.T) {
	cases := map[string]map[string]string{
		"SMTP_HOST is required":      {"SMTP_FROM": "no-reply@example.com"},
		"SMTP_PORT must be":          {"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "a@example.com", "SMTP_PORT": "abc"},
		"from must be":               {"SMTP_HOST": "smtp.example.com"},
		"security must be":           {"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "a@example.com", "SMTP_SECURITY": "ssl"},
		"set together":               {"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "a@example.com", "SMTP_USERNAME": "u"},
		"would be sent in the clear": {"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "a@example.com", "SMTP_SECURITY": "none", "SMTP_USERNAME": "u", "SMTP_PASSWORD": "p"},
	}
	for want, extra := range cases {
		t.Run(want, func(t *testing.T) {
			environment := smtpBase()
			for key, value := range extra {
				environment[key] = value
			}
			_, err := load(ServiceAPI, mapLookup(environment))
			if err == nil || !strings.Contains(err.Error(), want) {
				t.Fatalf("error = %v, want containing %q", err, want)
			}
		})
	}
}

func TestMCPConfigurationDefaultsAndValidation(t *testing.T) {
	base := func() map[string]string {
		return map[string]string{
			"APP_ENV": "test", "PUBLIC_BASE_URL": "http://localhost:8080",
			"POSTGRES_DSN": "postgres://localhost/openrum", "CLICKHOUSE_DSN": "clickhouse://localhost/openrum",
			"KAFKA_BROKERS": "localhost:9092", "REDIS_ADDR": "localhost:6379",
		}
	}
	configuration, err := load(ServiceAPI, mapLookup(base()))
	if err != nil || !configuration.MCPEnabled || configuration.MCPRateLimitPerMinute != 60 || configuration.MCPMaxConcurrency != 4 {
		t.Fatalf("unexpected MCP defaults: enabled=%v rpm=%d concurrency=%d err=%v",
			configuration.MCPEnabled, configuration.MCPRateLimitPerMinute, configuration.MCPMaxConcurrency, err)
	}

	env := base()
	env["OPENRUM_MCP_ENABLED"] = "false"
	env["OPENRUM_MCP_RATE_LIMIT_PER_MINUTE"] = "0"
	env["OPENRUM_MCP_MAX_CONCURRENCY"] = "0"
	if configuration, err = load(ServiceAPI, mapLookup(env)); err != nil || configuration.MCPEnabled ||
		configuration.MCPRateLimitPerMinute != 0 || configuration.MCPMaxConcurrency != 0 {
		t.Fatalf("MCP should honour explicit disable values: %+v err=%v", configuration, err)
	}

	env = base()
	env["OPENRUM_MCP_RATE_LIMIT_PER_MINUTE"] = "120"
	env["OPENRUM_MCP_MAX_CONCURRENCY"] = "8"
	if configuration, err = load(ServiceAPI, mapLookup(env)); err != nil ||
		configuration.MCPRateLimitPerMinute != 120 || configuration.MCPMaxConcurrency != 8 {
		t.Fatalf("MCP should honour custom limits: rpm=%d concurrency=%d err=%v",
			configuration.MCPRateLimitPerMinute, configuration.MCPMaxConcurrency, err)
	}

	for _, test := range []struct {
		key   string
		value string
	}{
		{"OPENRUM_MCP_ENABLED", "maybe"},
		{"OPENRUM_MCP_RATE_LIMIT_PER_MINUTE", "-1"},
		{"OPENRUM_MCP_RATE_LIMIT_PER_MINUTE", "10001"},
		{"OPENRUM_MCP_RATE_LIMIT_PER_MINUTE", "fast"},
		{"OPENRUM_MCP_MAX_CONCURRENCY", "-1"},
		{"OPENRUM_MCP_MAX_CONCURRENCY", "129"},
		{"OPENRUM_MCP_MAX_CONCURRENCY", "many"},
	} {
		invalid := base()
		invalid[test.key] = test.value
		if _, err := load(ServiceAPI, mapLookup(invalid)); err == nil || !strings.Contains(err.Error(), test.key) {
			t.Fatalf("%s=%q: err=%v, want error naming key", test.key, test.value, err)
		}
	}
}
