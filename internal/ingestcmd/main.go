package ingestcmd

import (
	"context"
	"log"

	"github.com/rs/zerolog"

	"openrum/internal/config"
	"openrum/internal/httpx"
	"openrum/internal/observability"
	"openrum/internal/service"
	ingestapp "openrum/services/ingest/app"
)

func Main() {
	if err := service.MainWithRoutes(config.ServiceIngest, registerRoutes); err != nil {
		log.Fatal(err)
	}
}

func registerRoutes(ctx context.Context, router *httpx.Router, configuration config.Config, logger zerolog.Logger, registry *observability.MetricsRegistry) (func() error, error) {
	return ingestapp.RegisterRoutes(ctx, router, configuration, logger, registry, ingestapp.Options{})
}
