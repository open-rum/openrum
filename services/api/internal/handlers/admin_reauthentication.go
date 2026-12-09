package handlers

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
)

const adminElevationMaximumAge = 5 * time.Minute

type recentElevationChecker interface {
	RequireRecentElevation(context.Context, auth.Principal, time.Duration) error
}

type elevationConfirmer interface {
	ConfirmElevation(context.Context, auth.Principal, auth.ReauthenticationInput, string) error
}

func confirmAdminElevation(writer http.ResponseWriter, request *http.Request, principal auth.Principal, confirmer elevationConfirmer, input auth.ReauthenticationInput, logger zerolog.Logger) bool {
	err := confirmer.ConfirmElevation(request.Context(), principal, input, remoteIPAddress(request))
	switch {
	case err == nil:
		return true
	case errors.Is(err, auth.ErrInvalidCredentials):
		httpx.WriteError(writer, request, http.StatusUnauthorized, "REAUTHENTICATION_FAILED", "Credentials could not be verified for this account.")
	case errors.Is(err, auth.ErrProviderUnavailable):
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "REAUTHENTICATION_PROVIDER_UNAVAILABLE", "Directory verification is temporarily unavailable.")
	case errors.Is(err, auth.ErrReauthenticationRateLimited):
		httpx.WriteError(writer, request, http.StatusTooManyRequests, "REAUTHENTICATION_RATE_LIMITED", "Too many verification attempts. Try again later.")
	case errors.Is(err, auth.ErrUnauthenticated):
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
	default:
		logger.Error().Err(err).Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("confirm admin elevation")
		httpx.WriteError(writer, request, http.StatusInternalServerError, "INTERNAL_ERROR", "An internal error occurred.")
	}
	return false
}

func requireAdminElevation(
	writer http.ResponseWriter,
	request *http.Request,
	principal auth.Principal,
	checker recentElevationChecker,
	logger zerolog.Logger,
) bool {
	if checker == nil {
		logger.Error().Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("admin elevation checker is unavailable")
		httpx.WriteError(writer, request, http.StatusInternalServerError, "INTERNAL_ERROR", "An internal error occurred.")
		return false
	}
	if err := checker.RequireRecentElevation(request.Context(), principal, adminElevationMaximumAge); err != nil {
		if errors.Is(err, auth.ErrReauthenticationRequired) || errors.Is(err, auth.ErrUnauthenticated) {
			httpx.WriteError(writer, request, http.StatusUnauthorized, "REAUTHENTICATION_REQUIRED", "Re-authenticate before this dangerous operation.")
			return false
		}
		logger.Error().Err(err).Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("check admin elevation")
		httpx.WriteError(writer, request, http.StatusInternalServerError, "INTERNAL_ERROR", "An internal error occurred.")
		return false
	}
	return true
}
