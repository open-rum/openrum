package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/query"
	"openrum/internal/realtime"
)

const (
	realtimeHeartbeatInterval     = 25 * time.Second
	realtimeAccessRecheckInterval = 60 * time.Second
)

type realtimeQueries interface {
	Summary(context.Context, query.RealtimeFilters) (query.RealtimeSummary, error)
	Feed(context.Context, query.RealtimeFilters) (query.RealtimeFeed, error)
	LocationDetail(context.Context, query.RealtimeLocationFilters) (query.RealtimeLocationDetail, error)
}

type RealtimeHandler struct {
	projects   overviewProjects
	queries    realtimeQueries
	subscriber realtime.Subscriber
	logger     zerolog.Logger
}

func NewRealtimeHandler(
	projects overviewProjects,
	queries realtimeQueries,
	subscriber realtime.Subscriber,
	logger zerolog.Logger,
) *RealtimeHandler {
	return &RealtimeHandler{
		projects:   projects,
		queries:    queries,
		subscriber: subscriber,
		logger:     logger,
	}
}

func (handler *RealtimeHandler) Summary(writer http.ResponseWriter, request *http.Request) {
	access, ok := handler.authorizeProject(writer, request)
	if !ok {
		return
	}
	projectID := access.Project.ID
	filters, err := realtimeFiltersFromValues(request.URL.Query(), projectID)
	if err != nil {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Realtime filters are invalid.")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), 10*time.Second)
	defer cancel()
	result, err := handler.queries.Summary(ctx, filters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidRealtimeFilters) {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Realtime filters are invalid.")
			return
		}
		handler.logger.Error().Err(err).Str("project_id", projectID.String()).Msg("realtime summary query failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Realtime summary could not be loaded.")
		return
	}
	result.RevenueCurrency = access.Project.RevenueCurrency
	writeJSON(writer, http.StatusOK, result)
}

func (handler *RealtimeHandler) Feed(writer http.ResponseWriter, request *http.Request) {
	access, ok := handler.authorizeProject(writer, request)
	if !ok {
		return
	}
	projectID := access.Project.ID
	filters, err := realtimeFiltersFromValues(request.URL.Query(), projectID)
	if err != nil {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Realtime feed filters are invalid.")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), 10*time.Second)
	defer cancel()
	result, err := handler.queries.Feed(ctx, filters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidRealtimeFilters) {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Realtime feed filters are invalid.")
			return
		}
		handler.logger.Error().Err(err).Str("project_id", projectID.String()).Msg("realtime feed query failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Realtime feed could not be loaded.")
		return
	}
	writeJSON(writer, http.StatusOK, result)
}

func (handler *RealtimeHandler) Location(writer http.ResponseWriter, request *http.Request) {
	access, ok := handler.authorizeProject(writer, request)
	if !ok {
		return
	}
	projectID := access.Project.ID
	values := request.URL.Query()
	baseFilters, err := realtimeFiltersFromValues(values, projectID)
	if err != nil {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Realtime location filters are invalid.")
		return
	}
	approximate := false
	if raw := strings.TrimSpace(values.Get("approximate")); raw != "" {
		parsed, parseErr := strconv.ParseBool(raw)
		if parseErr != nil {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "approximate must be true or false.")
			return
		}
		approximate = parsed
	}
	locationFilters := query.RealtimeLocationFilters{
		RealtimeFilters: baseFilters,
		TargetCountry:   values.Get("targetCountry"),
		TargetCity:      values.Get("targetCity"),
		Approximate:     approximate,
	}
	ctx, cancel := context.WithTimeout(request.Context(), 10*time.Second)
	defer cancel()
	result, err := handler.queries.LocationDetail(ctx, locationFilters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidRealtimeFilters) {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Realtime location parameters are invalid.")
			return
		}
		handler.logger.Error().Err(err).Str("project_id", projectID.String()).Msg("realtime location query failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Location details could not be loaded.")
		return
	}
	writeJSON(writer, http.StatusOK, result)
}

func (handler *RealtimeHandler) Stream(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	projectID, ok := parsePathUUID(writer, request, "projectId")
	if !ok {
		return
	}
	if _, err := handler.projects.GetForUser(request.Context(), principal.UserID, projectID); err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if handler.subscriber == nil {
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "REALTIME_UNAVAILABLE", "Realtime stream is unavailable.")
		return
	}
	flusher, ok := writer.(http.Flusher)
	if !ok {
		httpx.WriteError(writer, request, http.StatusInternalServerError, "STREAM_UNSUPPORTED", "Streaming is not supported by this response writer.")
		return
	}

	signals, cleanup, err := handler.subscriber.Subscribe(request.Context(), projectID)
	if err != nil {
		handler.logger.Warn().Err(err).Str("project_id", projectID.String()).Msg("realtime stream subscribe failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "REALTIME_UNAVAILABLE", "Realtime stream could not be opened.")
		return
	}
	defer cleanup()

	controller := http.NewResponseController(writer)
	_ = controller.SetWriteDeadline(time.Time{})

	writer.Header().Set("Content-Type", "text/event-stream")
	writer.Header().Set("Cache-Control", "no-cache, no-transform")
	writer.Header().Set("Connection", "keep-alive")
	writer.Header().Set("X-Accel-Buffering", "no")
	writer.WriteHeader(http.StatusOK)
	_, _ = fmt.Fprintf(writer, "event: ready\ndata: {\"connected\":true}\n\n")
	flusher.Flush()

	heartbeat := time.NewTicker(realtimeHeartbeatInterval)
	defer heartbeat.Stop()
	recheck := time.NewTicker(realtimeAccessRecheckInterval)
	defer recheck.Stop()

	for {
		select {
		case <-request.Context().Done():
			return
		case signal, open := <-signals:
			if !open {
				return
			}
			payload, marshalErr := json.Marshal(signal)
			if marshalErr != nil {
				continue
			}
			if _, writeErr := fmt.Fprintf(writer, "event: batch\ndata: %s\n\n", payload); writeErr != nil {
				return
			}
			flusher.Flush()
		case <-heartbeat.C:
			if _, writeErr := fmt.Fprintf(writer, ": keepalive\n\n"); writeErr != nil {
				return
			}
			flusher.Flush()
		case <-recheck.C:
			checkCtx, cancel := context.WithTimeout(request.Context(), 3*time.Second)
			_, accessErr := handler.projects.GetForUser(checkCtx, principal.UserID, projectID)
			cancel()
			if accessErr != nil {
				_, _ = fmt.Fprintf(writer, "event: revoked\ndata: {\"reason\":\"access_revoked\"}\n\n")
				flusher.Flush()
				return
			}
		}
	}
}

func (handler *RealtimeHandler) authorizeProject(writer http.ResponseWriter, request *http.Request) (metadata.ProjectAccess, bool) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return metadata.ProjectAccess{}, false
	}
	projectID, ok := parsePathUUID(writer, request, "projectId")
	if !ok {
		return metadata.ProjectAccess{}, false
	}
	access, err := handler.projects.GetForUser(request.Context(), principal.UserID, projectID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return metadata.ProjectAccess{}, false
	}
	return access, true
}

func realtimeFiltersFromValues(values url.Values, projectID uuid.UUID) (query.RealtimeFilters, error) {
	limit := 0
	if values.Has("limit") {
		parsed, err := strconv.Atoi(strings.TrimSpace(values.Get("limit")))
		if err != nil || parsed <= 0 {
			return query.RealtimeFilters{}, query.ErrInvalidRealtimeFilters
		}
		limit = parsed
	}
	var eventTypes []string
	if raw := strings.TrimSpace(values.Get("eventTypes")); raw != "" {
		for _, part := range strings.Split(raw, ",") {
			if trimmed := strings.TrimSpace(part); trimmed != "" {
				eventTypes = append(eventTypes, trimmed)
			}
		}
	}
	return query.NormalizeRealtimeFilters(query.RealtimeFilters{
		ProjectID:   projectID,
		Environment: values.Get("environment"),
		Country:     values.Get("country"),
		Referrer:    values.Get("referrer"),
		EventTypes:  eventTypes,
		Limit:       limit,
	})
}
