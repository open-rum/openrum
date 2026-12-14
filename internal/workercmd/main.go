package workercmd

import (
	"context"
	"log"

	"github.com/rs/zerolog"

	"openrum/internal/config"
	"openrum/internal/httpx"
	"openrum/internal/observability"
	"openrum/internal/service"
	workerapp "openrum/services/worker/app"
)

func Main() {
	if err := service.MainWithRoutes(config.ServiceWorker, registerWorker); err != nil {
		log.Fatal(err)
	}
}

func registerWorker(ctx context.Context, _ *httpx.Router, configuration config.Config, logger zerolog.Logger, _ *observability.MetricsRegistry) (func() error, error) {
	return workerapp.Start(ctx, configuration, logger, workerapp.Options{})
}
