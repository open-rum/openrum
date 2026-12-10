package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/rs/zerolog"

	"openrum/internal/config"
	"openrum/internal/health"
	"openrum/internal/httpx"
	"openrum/internal/observability"
)

type Hooks struct {
	Start    func(context.Context, config.Config) error
	Shutdown func(context.Context) error
	Errors   <-chan error
}

type RouteRegistrar func(context.Context, *httpx.Router, config.Config, zerolog.Logger, *observability.MetricsRegistry) (func() error, error)

// ServerOptions overrides HTTP server timeouts for services that accept
// larger or slower requests (for example 16 MiB source map uploads).
type ServerOptions struct {
	ReadTimeout  time.Duration
	WriteTimeout time.Duration
}

// LargeRequestServerOptions allows up to 120s for 8-16 MiB source map
// multipart uploads and slow queries through /api/*. The all-in-one server
// and the standalone API share it, because a Kubernetes ingress that streams
// request bodies does not shield the API from slow uploads.
func LargeRequestServerOptions() ServerOptions {
	return ServerOptions{
		ReadTimeout:  120 * time.Second,
		WriteTimeout: 120 * time.Second,
	}
}

func Main(service config.Service) error {
	return MainWithRoutes(service, nil)
}

func MainWithRoutes(service config.Service, register RouteRegistrar) error {
	return MainWithOptions(service, register, ServerOptions{})
}

func MainWithOptions(service config.Service, register RouteRegistrar, options ServerOptions) error {
	configuration, err := config.Load(service)
	if err != nil {
		return fmt.Errorf("load %s configuration: %w", service, err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	logger := observability.NewLogger(os.Stdout, string(configuration.Service), configuration.AppEnv)
	checks, err := health.ChecksForConfig(configuration)
	if err != nil {
		return err
	}
	metrics := observability.NewMetricsRegistry(string(configuration.Service), configuration.AppEnv)
	httpMetrics, err := httpx.NewHTTPMetrics(metrics)
	if err != nil {
		return fmt.Errorf("register %s HTTP metrics: %w", configuration.Service, err)
	}
	healthManager := health.NewManager(checks, 2*time.Second)
	router := httpx.NewRouter(logger, httpMetrics)
	router.Handle("GET /health/live", healthManager.LiveHandler())
	router.Handle("GET /health/ready", healthManager.ReadyHandler())
	router.Handle("GET /metrics", metrics.Handler())
	var cleanup func() error
	if register != nil {
		cleanup, err = register(ctx, router, configuration, logger, metrics)
		if err != nil {
			return fmt.Errorf("register %s routes: %w", configuration.Service, err)
		}
	}

	server := newHTTPServer(configuration.ListenAddress, router, options)
	serverErrors := make(chan error, 1)
	hooks := Hooks{
		Start: func(context.Context, config.Config) error {
			go func() {
				if listenErr := server.ListenAndServe(); listenErr != nil && !errors.Is(listenErr, http.ErrServerClosed) {
					serverErrors <- listenErr
				}
			}()
			return nil
		},
		Shutdown: func(shutdownCtx context.Context) error {
			shutdownErr := server.Shutdown(shutdownCtx)
			if cleanup != nil {
				shutdownErr = errors.Join(shutdownErr, cleanup())
			}
			return shutdownErr
		},
		Errors: serverErrors,
	}
	return Run(ctx, configuration, hooks)
}

func newHTTPServer(address string, handler http.Handler, options ServerOptions) *http.Server {
	readTimeout := options.ReadTimeout
	if readTimeout <= 0 {
		readTimeout = 15 * time.Second
	}
	writeTimeout := options.WriteTimeout
	if writeTimeout <= 0 {
		writeTimeout = 30 * time.Second
	}
	return &http.Server{
		Addr:              address,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       readTimeout,
		WriteTimeout:      writeTimeout,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
}

func Run(ctx context.Context, configuration config.Config, hooks Hooks) error {
	logger := observability.NewLogger(os.Stdout, string(configuration.Service), configuration.AppEnv)

	if hooks.Start != nil {
		if err := hooks.Start(ctx, configuration); err != nil {
			return fmt.Errorf("start %s: %w", configuration.Service, err)
		}
	}

	logger.Info().Str("listen_address", configuration.ListenAddress).Msg("service started")
	var runErr error
	select {
	case <-ctx.Done():
		logger.Info().Msg("shutdown requested")
	case err := <-hooks.Errors:
		if err != nil {
			runErr = fmt.Errorf("run %s: %w", configuration.Service, err)
			logger.Error().Err(err).Msg("service runtime failed")
		}
	}

	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), configuration.ShutdownTimeout)
	defer cancel()
	if hooks.Shutdown != nil {
		if err := hooks.Shutdown(shutdownCtx); err != nil {
			return errors.Join(runErr, fmt.Errorf("shutdown %s: %w", configuration.Service, err))
		}
	}

	logger.Info().Msg("service stopped")
	return runErr
}
