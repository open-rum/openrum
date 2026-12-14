package apicmd

import (
	"context"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/rs/zerolog"

	"openrum/internal/config"
	"openrum/internal/httpx"
	"openrum/internal/observability"
	"openrum/internal/service"
	apiapp "openrum/services/api/app"
)

var (
	startedAt = time.Now().UTC()
	// Match the all-in-one server: Source Map parts and slow queries reach the
	// split API through an ingress that streams request bodies.
	serverOptions = service.LargeRequestServerOptions()
)

func Main(version string, args []string) {
	if len(args) > 0 && args[0] == "reset-password" {
		if err := apiapp.RunResetPasswordCommand(context.Background(), args[1:]); err != nil {
			fmt.Fprintf(os.Stderr, "openrum api reset-password: %v\n", err)
			os.Exit(1)
		}
		return
	}
	if err := service.MainWithOptions(config.ServiceAPI, registerRoutes(version), serverOptions); err != nil {
		log.Fatal(err)
	}
}

func registerRoutes(version string) service.RouteRegistrar {
	return func(ctx context.Context, router *httpx.Router, configuration config.Config, logger zerolog.Logger, metrics *observability.MetricsRegistry) (func() error, error) {
		return apiapp.RegisterRoutes(ctx, router, configuration, logger, metrics, apiapp.Options{
			Version:   version,
			StartedAt: startedAt,
		})
	}
}
