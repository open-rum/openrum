package handlers

import (
	"errors"
	"net/http"

	"github.com/rs/zerolog"

	"openrum/internal/httpx"
	"openrum/internal/metadata"
)

func EventLibrary(repository *metadata.EventReportRepository, logger zerolog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		principal, ok := httpx.PrincipalFromContext(r.Context())
		if !ok {
			httpx.WriteError(w, r, 401, "UNAUTHENTICATED", "Authentication is required.")
			return
		}
		project, ok := parsePathUUID(w, r, "projectId")
		if !ok {
			return
		}
		var action *metadata.EventReportAction
		if r.Method == http.MethodPost {
			action = &metadata.EventReportAction{}
			if !decodeJSONBodyWithLimit(w, r, action, 64<<10) {
				return
			}
		}
		result, err := repository.Library(r.Context(), principal.UserID, project, action)
		switch {
		case err == nil:
			writeJSON(w, 200, result)
		case errors.Is(err, metadata.ErrConfigVersionConflict):
			httpx.WriteError(w, r, 409, "REVISION_CONFLICT", "The saved configuration has changed.")
		case errors.Is(err, metadata.ErrDashboardLimitReached):
			httpx.WriteError(w, r, 409, "PIN_LIMIT", "Up to six reports can be pinned.")
		case errors.Is(err, metadata.ErrInvalidEventReport):
			httpx.WriteError(w, r, 400, "VALIDATION_ERROR", "Invalid event report.")
		default:
			writeControlPlaneError(w, r, logger, err)
		}
	}
}
