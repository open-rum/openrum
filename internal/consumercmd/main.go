package consumercmd

import (
	"context"
	"log"

	"github.com/rs/zerolog"

	"openrum/internal/config"
	"openrum/internal/httpx"
	"openrum/internal/observability"
	"openrum/internal/service"
	consumerapp "openrum/services/consumer/app"
)

func Main() {
	if err := service.MainWithRoutes(config.ServiceConsumer, registerRoutes); err != nil {
		log.Fatal(err)
	}
}

func registerRoutes(ctx context.Context, _ *httpx.Router, configuration config.Config, logger zerolog.Logger, registry *observability.MetricsRegistry) (func() error, error) {
	return consumerapp.Start(ctx, configuration, logger, registry, consumerapp.Options{})
}
