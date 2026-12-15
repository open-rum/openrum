package handlers

import (
	"errors"
	"net/http"
	"net/url"

	"openrum/internal/httpx"
	"openrum/internal/metadata"
)

type InstanceConsoleHandler struct {
	repository *metadata.InstanceConsoleRepository
	endpoint   string
}

func NewInstanceConsoleHandler(repository *metadata.InstanceConsoleRepository, baseURL *url.URL) *InstanceConsoleHandler {
	endpoint := *baseURL
	endpoint.Path = "/ingest/v1/envelope"
	return &InstanceConsoleHandler{repository: repository, endpoint: endpoint.String()}
}

func (handler *InstanceConsoleHandler) Get(writer http.ResponseWriter, request *http.Request) {
	principal, _ := httpx.PrincipalFromContext(request.Context())
	console, err := handler.repository.ForUser(request.Context(), principal.UserID)
	writer.Header().Set("Cache-Control", "no-store")
	if errors.Is(err, metadata.ErrNotFound) {
		writer.WriteHeader(http.StatusNoContent)
		return
	}
	if err != nil {
		httpx.WriteError(writer, request, http.StatusInternalServerError, "INTERNAL_ERROR", "An internal error occurred.")
		return
	}
	// Use the stored rate even for the first requests, before /sdk/config arrives.
	response := map[string]any{
		"dsn":           clientDSN(handler.endpoint, console.PublicKey),
		"apiSampleRate": console.APISampleRate,
	}
	if console.CanView {
		response["projectId"] = console.ProjectID.String()
		response["organizationId"] = console.OrganizationID.String()
	}
	writeJSON(writer, http.StatusOK, response)
}
