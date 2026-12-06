package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/rs/zerolog"

	"openrum/internal/config"
	"openrum/internal/health"
	"openrum/internal/httpx"
	"openrum/internal/observability"
	"openrum/internal/service"
	"openrum/internal/storagepressure"
	"openrum/internal/webstatic"
	consumerapp "openrum/services/consumer/app"
	ingestapp "openrum/services/ingest/app"
)

func TestSinglePortRoutingDispatch(t *testing.T) {
	logger := zerolog.New(io.Discard)
	metrics := observability.NewMetricsRegistry(string(config.ServiceAll), "test")
	httpMetrics, err := httpx.NewHTTPMetrics(metrics)
	if err != nil {
		t.Fatalf("NewHTTPMetrics: %v", err)
	}
	healthManager := health.NewManager(map[string]health.Check{
		"postgres":   func(context.Context) error { return nil },
		"clickhouse": func(context.Context) error { return nil },
		"kafka":      func(context.Context) error { return nil },
		"redis":      func(context.Context) error { return nil },
	}, time.Second)

	router := httpx.NewRouter(logger, httpMetrics)
	router.Handle("GET /health/live", healthManager.LiveHandler())
	router.Handle("GET /health/ready", healthManager.ReadyHandler())
	router.Handle("GET /metrics", metrics.Handler())
	router.HandleFunc("GET /api/v1/setup/status", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"needs_setup":false}`))
	})
	router.HandleFunc("GET /sdk/openrum.iife.js", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/javascript")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("window.OpenRUM={};"))
	})
	router.HandleFunc("POST /ingest/v1/envelope", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{"accepted":true}`))
	})
	router.Handle("/", webstatic.NewHandlerFS(fstest.MapFS{
		"index.html":        {Data: []byte("<!doctype html><html><body>SPA</body></html>")},
		"assets/main-v1.js": {Data: []byte("console.log('spa');")},
	}))

	cases := []struct {
		name         string
		method       string
		path         string
		wantStatus   int
		wantBody     string
		wantCache    string
		checkSecHdrs bool
	}{
		{
			name:       "api route",
			method:     http.MethodGet,
			path:       "/api/v1/setup/status",
			wantStatus: http.StatusOK,
			wantBody:   `"needs_setup":false`,
		},
		{
			name:       "sdk route",
			method:     http.MethodGet,
			path:       "/sdk/openrum.iife.js",
			wantStatus: http.StatusOK,
			wantBody:   "window.OpenRUM",
		},
		{
			name:       "ingest route",
			method:     http.MethodPost,
			path:       "/ingest/v1/envelope",
			wantStatus: http.StatusAccepted,
			wantBody:   `"accepted":true`,
		},
		{
			name:       "health live",
			method:     http.MethodGet,
			path:       "/health/live",
			wantStatus: http.StatusOK,
			wantBody:   `"status":"ok"`,
		},
		{
			name:       "health ready aggregates dependencies",
			method:     http.MethodGet,
			path:       "/health/ready",
			wantStatus: http.StatusOK,
			wantBody:   `"kafka":{"status":"ok"}`,
		},
		{
			name:       "metrics endpoint",
			method:     http.MethodGet,
			path:       "/metrics",
			wantStatus: http.StatusOK,
			wantBody:   `openrum_service_info{environment="test",service="all"} 1`,
		},
		{
			name:         "root SPA index",
			method:       http.MethodGet,
			path:         "/",
			wantStatus:   http.StatusOK,
			wantBody:     "SPA",
			wantCache:    "no-cache",
			checkSecHdrs: true,
		},
		{
			name:         "client route SPA fallback",
			method:       http.MethodGet,
			path:         "/org/proj/issues",
			wantStatus:   http.StatusOK,
			wantBody:     "SPA",
			wantCache:    "no-cache",
			checkSecHdrs: true,
		},
		{
			name:         "immutable asset",
			method:       http.MethodGet,
			path:         "/assets/main-v1.js",
			wantStatus:   http.StatusOK,
			wantBody:     "console.log('spa')",
			wantCache:    "public, max-age=31536000, immutable",
			checkSecHdrs: true,
		},
		{
			name:       "unmatched api path does not fall back to SPA",
			method:     http.MethodGet,
			path:       "/api/v1/does-not-exist",
			wantStatus: http.StatusNotFound,
		},
		{
			name:       "internal test-event is not exposed on public all-in-one router",
			method:     http.MethodPost,
			path:       "/internal/v1/test-event",
			wantStatus: http.StatusNotFound,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequestWithContext(context.Background(), tc.method, tc.path, nil)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != tc.wantStatus {
				t.Fatalf("%s %s status = %d, want %d (body=%q)", tc.method, tc.path, rec.Code, tc.wantStatus, rec.Body.String())
			}
			if tc.wantBody != "" && !strings.Contains(rec.Body.String(), tc.wantBody) {
				t.Fatalf("%s %s body = %q, want substring %q", tc.method, tc.path, rec.Body.String(), tc.wantBody)
			}
			if tc.wantCache != "" && rec.Header().Get("Cache-Control") != tc.wantCache {
				t.Fatalf("Cache-Control = %q, want %q", rec.Header().Get("Cache-Control"), tc.wantCache)
			}
			if tc.checkSecHdrs {
				if rec.Header().Get("X-Content-Type-Options") != "nosniff" || rec.Header().Get("X-Frame-Options") != "DENY" {
					t.Fatalf("missing security headers: %v", rec.Header())
				}
			}
		})
	}
}

func TestAggregatedMetricsRegistrationHasNoDuplicateCollectors(t *testing.T) {
	registry := observability.NewMetricsRegistry(string(config.ServiceAll), "production")

	if _, err := httpx.NewHTTPMetrics(registry); err != nil {
		t.Fatalf("NewHTTPMetrics: %v", err)
	}
	monitor := storagepressure.NewMonitor(nil, config.StoragePressureConfig{
		WarningFreeRatio:  0.15,
		CriticalFreeRatio: 0.10,
		HardStopFreeRatio: 0.05,
		RecoveryFreeRatio: 0.10,
		EmergencyRate:     0.10,
		PollInterval:      30 * time.Second,
	})
	if err := storagepressure.RegisterMetrics(registry, monitor); err != nil {
		t.Fatalf("storagepressure.RegisterMetrics: %v", err)
	}
	if err := ingestapp.RegisterMetrics(registry); err != nil {
		t.Fatalf("ingestapp.RegisterMetrics: %v", err)
	}
	if err := consumerapp.RegisterMetrics(registry, 7*24*time.Hour); err != nil {
		t.Fatalf("consumerapp.RegisterMetrics: %v", err)
	}

	// Registering storage pressure metrics a second time must fail rather than
	// panic, confirming why All-in-One registers it once for both API and Ingest.
	if err := storagepressure.RegisterMetrics(registry, monitor); err == nil {
		t.Fatal("expected duplicate storagepressure.RegisterMetrics to return an error")
	}

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/metrics", nil)
	rec := httptest.NewRecorder()
	registry.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("metrics status = %d, want 200", rec.Code)
	}
	body := rec.Body.String()
	for _, metric := range []string{
		`openrum_service_info{environment="production",service="all"} 1`,
		`openrum_storage_free_ratio{backend="clickhouse"}`,
		`openrum_storage_pressure_guard_active{backend="clickhouse"}`,
		`openrum_consumer_kafka_retention_headroom_seconds`,
		`openrum_storage_write_available{backend="clickhouse"}`,
	} {
		if !strings.Contains(body, metric) {
			t.Fatalf("metrics output missing %q", metric)
		}
	}
}

func TestOrderedShutdownRunsSequentiallyAndJoinsErrors(t *testing.T) {
	var order []string
	errConsumer := errors.New("consumer flush error")
	errWorker := errors.New("worker stop error")

	cleanup := orderedShutdown(
		func() error { order = append(order, "consumer"); return errConsumer },
		nil,
		func() error { order = append(order, "worker"); return errWorker },
		func() error { order = append(order, "clients"); return nil },
	)

	err := cleanup()
	wantOrder := []string{"consumer", "worker", "clients"}
	if !reflect.DeepEqual(order, wantOrder) {
		t.Fatalf("shutdown order = %v, want %v", order, wantOrder)
	}
	if !errors.Is(err, errConsumer) || !errors.Is(err, errWorker) {
		t.Fatalf("joined error = %v, want both consumer and worker errors", err)
	}
}

func TestGracefulShutdownStopsHTTPBeforeBackgroundPipelines(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	var events []string
	cfg := config.Config{
		Service:         config.ServiceAll,
		AppEnv:          "test",
		ListenAddress:   ":0",
		ShutdownTimeout: 2 * time.Second,
	}

	cleanup := orderedShutdown(
		func() error { events = append(events, "consumer_flush"); return nil },
		func() error { events = append(events, "worker_stop"); return nil },
		func() error { events = append(events, "close_clients"); return nil },
	)

	err := service.Run(ctx, cfg, service.Hooks{
		Start: func(context.Context, config.Config) error {
			events = append(events, "started")
			cancel()
			return nil
		},
		Shutdown: func(shutdownCtx context.Context) error {
			if _, hasDeadline := shutdownCtx.Deadline(); !hasDeadline {
				t.Error("expected shutdownCtx to carry SHUTDOWN_TIMEOUT deadline")
			}
			events = append(events, "http_shutdown")
			return cleanup()
		},
	})
	if err != nil {
		t.Fatalf("service.Run: %v", err)
	}
	want := []string{"started", "http_shutdown", "consumer_flush", "worker_stop", "close_clients"}
	if !reflect.DeepEqual(events, want) {
		t.Fatalf("lifecycle order = %v, want %v", events, want)
	}
}

func TestServiceAllConfigLoading(t *testing.T) {
	t.Setenv("APP_ENV", "test")
	t.Setenv("PUBLIC_BASE_URL", "http://127.0.0.1:8080")
	t.Setenv("POSTGRES_DSN", "postgres://openrum:test@127.0.0.1:5432/openrum")
	t.Setenv("CLICKHOUSE_DSN", "clickhouse://127.0.0.1:9000/openrum")
	t.Setenv("KAFKA_BROKERS", "127.0.0.1:9092")
	t.Setenv("REDIS_ADDR", "127.0.0.1:6379")
	t.Setenv("OPENRUM_AUTO_MIGRATE", "true")
	t.Setenv("OPENRUM_PUBLIC_DIR", "/custom/public")
	t.Setenv("ALL_HTTP_ADDR", ":9090")

	cfg, err := config.Load(config.ServiceAll)
	if err != nil {
		t.Fatalf("config.Load(ServiceAll): %v", err)
	}
	if cfg.ListenAddress != ":9090" {
		t.Fatalf("ListenAddress = %q, want :9090", cfg.ListenAddress)
	}
	if !cfg.AutoMigrate {
		t.Fatal("AutoMigrate = false, want true")
	}
	if cfg.PublicDir != "/custom/public" {
		t.Fatalf("PublicDir = %q, want /custom/public", cfg.PublicDir)
	}
}
