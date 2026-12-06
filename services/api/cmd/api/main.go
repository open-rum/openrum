package main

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
	version   = "development"
	startedAt = time.Now().UTC()
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "reset-password" {
		if err := apiapp.RunResetPasswordCommand(context.Background(), os.Args[2:]); err != nil {
			fmt.Fprintf(os.Stderr, "openrum api reset-password: %v\n", err)
			os.Exit(1)
		}
		return
	}
	if err := service.MainWithRoutes(config.ServiceAPI, registerRoutes); err != nil {
		log.Fatal(err)
	}
}

func registerRoutes(ctx context.Context, router *httpx.Router, configuration config.Config, logger zerolog.Logger, metrics *observability.MetricsRegistry) (func() error, error) {
	return apiapp.RegisterRoutes(ctx, router, configuration, logger, metrics, apiapp.Options{
		Version:   version,
		StartedAt: startedAt,
	})
}
