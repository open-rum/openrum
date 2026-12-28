package handlers

import (
	"context"
	"errors"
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
)

type eventQueries interface {
	Get(context.Context, uuid.UUID) (query.EventDetail, error)
}

type sessionQueries interface {
	List(context.Context, query.SessionFilters) (query.SessionPage, error)
	ListSession(context.Context, query.SessionTimelineFilters) (query.SessionTimeline, error)
}

type sessionReplayLookup interface {
	Summary(ctx context.Context, projectID, sessionID uuid.UUID) (*metadata.SessionReplaySummary, error)
	HasReplayBatch(ctx context.Context, projectID uuid.UUID, sessionIDs []uuid.UUID) (map[uuid.UUID]bool, error)
	ListSessionIDs(ctx context.Context, filter metadata.ReplaySessionFilter) (metadata.ReplaySessionIDPage, error)
}

const maxCompoundReplayCandidates = 5000

type SessionHandler struct {
	projects overviewProjects
	events   sessionQueries
	replays  sessionReplayLookup
	logger   zerolog.Logger
}

func NewSessionHandler(projects overviewProjects, events sessionQueries, logger zerolog.Logger) *SessionHandler {
	return &SessionHandler{projects: projects, events: events, logger: logger}
}

func (handler *SessionHandler) UseReplays(replays sessionReplayLookup) {
	handler.replays = replays
}

func (handler *SessionHandler) List(writer http.ResponseWriter, request *http.Request) {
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
	filters, err := parseSessionFilters(request, projectID)
	if err != nil && writeSearchError(writer, request, err) {
		return
	}
	if err != nil {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "A valid UTC range and bounded session filters are required.")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), 10*time.Second)
	defer cancel()
	if filters.Signal == "replay" {
		result, err := handler.listWithReplaySignal(ctx, filters)
		if err != nil {
			if errors.Is(err, query.ErrInvalidSessionFilters) {
				httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Session filters are invalid.")
				return
			}
			handler.logger.Error().Err(err).Str("project_id", projectID.String()).Msg("replay session list query failed")
			httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Sessions are temporarily unavailable.")
			return
		}
		writeJSON(writer, http.StatusOK, result)
		return
	}
	result, err := handler.events.List(ctx, filters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidSessionFilters) {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Session filters are invalid.")
			return
		}
		handler.logger.Error().Err(err).Str("project_id", projectID.String()).Msg("session list query failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Sessions are temporarily unavailable.")
		return
	}
	if handler.replays != nil && len(result.Sessions) > 0 {
		ids := make([]uuid.UUID, len(result.Sessions))
		for i, session := range result.Sessions {
			ids[i] = session.SessionID
		}
		if hasMap, replayErr := handler.replays.HasReplayBatch(ctx, projectID, ids); replayErr == nil {
			for i := range result.Sessions {
				if hasMap[result.Sessions[i].SessionID] {
					result.Sessions[i].HasReplay = true
				}
			}
		}
	}
	writeJSON(writer, http.StatusOK, result)
}

func (handler *SessionHandler) listWithReplaySignal(ctx context.Context, requested query.SessionFilters) (query.SessionPage, error) {
	filters, err := query.NormalizeSessionFilters(requested)
	if err != nil {
		return query.SessionPage{}, err
	}
	emptyFacets := query.SessionFacets{
		Environments: []query.SessionFacet{}, Releases: []query.SessionFacet{},
		Browsers: []query.SessionFacet{}, DeviceTypes: []query.SessionFacet{}, Countries: []query.SessionFacet{},
	}
	if handler.replays == nil {
		return query.SessionPage{Sessions: []query.SessionSummary{}, Page: filters.Page, Limit: filters.Limit, Facets: emptyFacets}, nil
	}

	hasClickHouseOnlyFilters := filters.Route != "" || filters.Country != "" || filters.Query != "" ||
		filters.MinimumEvents > 0 || filters.MinimumDuration > 0 || filters.Sort != "latest"

	if !hasClickHouseOnlyFilters {
		page, err := handler.replays.ListSessionIDs(ctx, metadata.ReplaySessionFilter{
			ProjectID:   filters.ProjectID,
			From:        filters.From,
			To:          filters.To,
			Environment: filters.Environment,
			Release:     filters.Release,
			Browser:     filters.Browser,
			DeviceType:  filters.DeviceType,
			Search:      filters.Search,
			Limit:       filters.Limit,
			Offset:      (filters.Page - 1) * filters.Limit,
		})
		if err != nil {
			return query.SessionPage{}, err
		}
		if len(page.SessionIDs) == 0 {
			return query.SessionPage{Sessions: []query.SessionSummary{}, Page: filters.Page, Limit: filters.Limit, Facets: emptyFacets}, nil
		}
		chFilters := filters
		chFilters.SessionIDs = page.SessionIDs
		chFilters.Page = 1
		chFilters.Limit = len(page.SessionIDs)
		result, err := handler.events.List(ctx, chFilters)
		if err != nil {
			return query.SessionPage{}, err
		}
		result.Page = filters.Page
		result.Limit = filters.Limit
		result.HasMore = page.HasMore
		for i := range result.Sessions {
			result.Sessions[i].HasReplay = true
		}
		return result, nil
	}

	candidates, err := handler.replays.ListSessionIDs(ctx, metadata.ReplaySessionFilter{
		ProjectID:   filters.ProjectID,
		From:        filters.From,
		To:          filters.To,
		Environment: filters.Environment,
		Release:     filters.Release,
		Browser:     filters.Browser,
		DeviceType:  filters.DeviceType,
		Limit:       maxCompoundReplayCandidates,
		Offset:      0,
	})
	if err != nil {
		return query.SessionPage{}, err
	}
	if len(candidates.SessionIDs) == 0 {
		return query.SessionPage{Sessions: []query.SessionSummary{}, Page: filters.Page, Limit: filters.Limit, Facets: emptyFacets}, nil
	}
	chFilters := filters
	chFilters.SessionIDs = candidates.SessionIDs
	result, err := handler.events.List(ctx, chFilters)
	if err != nil {
		return query.SessionPage{}, err
	}
	result.ReplayFilterTruncated = candidates.HasMore
	for i := range result.Sessions {
		result.Sessions[i].HasReplay = true
	}
	return result, nil
}

func (handler *SessionHandler) Get(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	projectID, ok := parsePathUUID(writer, request, "projectId")
	if !ok {
		return
	}
	sessionID, ok := parsePathUUID(writer, request, "sessionId")
	if !ok {
		return
	}
	if _, err := handler.projects.GetForUser(request.Context(), principal.UserID, projectID); err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	from, err := time.Parse(time.RFC3339Nano, request.URL.Query().Get("from"))
	if err != nil {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "A valid session timeline range is required.")
		return
	}
	to, err := time.Parse(time.RFC3339Nano, request.URL.Query().Get("to"))
	if err != nil || !from.Before(to) || to.Sub(from) > 24*time.Hour {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "A valid session timeline range is required.")
		return
	}
	limit := 100
	if value := request.URL.Query().Get("limit"); value != "" {
		limit, err = strconv.Atoi(value)
		if err != nil {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "The session timeline limit is invalid.")
			return
		}
	}
	kinds := make([]string, 0)
	for _, value := range request.URL.Query()["type"] {
		for _, kind := range strings.Split(value, ",") {
			if kind = strings.TrimSpace(kind); kind != "" {
				kinds = append(kinds, kind)
			}
		}
	}
	ctx, cancel := context.WithTimeout(request.Context(), 10*time.Second)
	defer cancel()
	result, err := handler.events.ListSession(ctx, query.SessionTimelineFilters{
		ProjectID: projectID, SessionID: sessionID, From: from, To: to,
		Cursor: request.URL.Query().Get("cursor"), Kinds: kinds, Limit: limit,
	})
	if err != nil {
		if errors.Is(err, query.ErrInvalidSessionTimeline) {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "The session timeline range is invalid.")
			return
		}
		if errors.Is(err, query.ErrSessionNotFound) {
			httpx.WriteError(writer, request, http.StatusNotFound, "SESSION_NOT_FOUND", "Session was not found or its data has expired.")
			return
		}
		handler.logger.Error().Err(err).Str("project_id", projectID.String()).Str("session_id", sessionID.String()).Msg("session timeline query failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Session activity is temporarily unavailable.")
		return
	}
	if handler.replays != nil {
		if summary, replayErr := handler.replays.Summary(ctx, projectID, sessionID); replayErr == nil && summary != nil {
			result.Availability.Replay = true
			result.Session.HasReplay = true
			result.Replay = &query.SessionReplaySummary{
				StartedAt:    summary.StartedAt,
				EndedAt:      summary.EndedAt,
				SegmentCount: summary.SegmentCount,
				EventCount:   summary.EventCount,
				TotalBytes:   summary.TotalBytes,
				TriggerKind:  string(summary.TriggerKind),
				PrivacyMode:  string(summary.PrivacyMode),
			}
		}
	}
	writeJSON(writer, http.StatusOK, result)
}

func parseSessionFilters(request *http.Request, projectID uuid.UUID) (query.SessionFilters, error) {
	return SessionFiltersFromValues(request.URL.Query(), projectID)
}

// SessionFiltersFromValues reads the session list filters from Console query parameters.
func SessionFiltersFromValues(values url.Values, projectID uuid.UUID) (query.SessionFilters, error) {
	from, err := time.Parse(time.RFC3339Nano, values.Get("from"))
	if err != nil {
		return query.SessionFilters{}, err
	}
	to, err := time.Parse(time.RFC3339Nano, values.Get("to"))
	if err != nil {
		return query.SessionFilters{}, err
	}
	parseInteger := func(name string, fallback int) (int, error) {
		if values.Get(name) == "" {
			return fallback, nil
		}
		return strconv.Atoi(values.Get(name))
	}
	limit, err := parseInteger("limit", 50)
	if err != nil {
		return query.SessionFilters{}, err
	}
	page, err := parseInteger("page", 1)
	if err != nil {
		return query.SessionFilters{}, err
	}
	minimumEvents, err := parseInteger("minimumEvents", 0)
	if err != nil {
		return query.SessionFilters{}, err
	}
	minimumDuration, err := parseInteger("minimumDuration", 0)
	if err != nil {
		return query.SessionFilters{}, err
	}
	return query.NormalizeSessionFilters(query.SessionFilters{
		ProjectID: projectID, From: from, To: to, Environment: values.Get("environment"), Release: values.Get("release"),
		Browser: values.Get("browser"), DeviceType: values.Get("deviceType"), Country: values.Get("country"),
		Route: values.Get("route"), Search: values.Get("search"), Query: values.Get("q"), Signal: values.Get("signal"), Sort: values.Get("sort"),
		MinimumEvents: minimumEvents, MinimumDuration: minimumDuration, Limit: limit, Page: page,
	})
}

type eventReplayLookup interface {
	Summary(ctx context.Context, projectID, sessionID uuid.UUID) (*metadata.SessionReplaySummary, error)
}

type EventHandler struct {
	projects overviewProjects
	events   eventQueries
	replays  eventReplayLookup
	logger   zerolog.Logger
}

func NewEventHandler(projects overviewProjects, events eventQueries, logger zerolog.Logger) *EventHandler {
	return &EventHandler{projects: projects, events: events, logger: logger}
}

func (handler *EventHandler) UseReplays(replays eventReplayLookup) {
	handler.replays = replays
}

func (handler *EventHandler) Get(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	eventID, ok := parsePathUUID(writer, request, "eventId")
	if !ok {
		return
	}
	event, err := handler.events.Get(request.Context(), eventID)
	if errors.Is(err, query.ErrEventNotFound) {
		httpx.WriteError(writer, request, http.StatusNotFound, "NOT_FOUND", "Event was not found.")
		return
	}
	if err != nil {
		handler.logger.Error().Err(err).Str("event_id", eventID.String()).Msg("event query failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Event data is temporarily unavailable.")
		return
	}
	if _, err := handler.projects.GetForUser(request.Context(), principal.UserID, event.ProjectID); err != nil {
		if errors.Is(err, metadata.ErrForbidden) || errors.Is(err, metadata.ErrNotFound) {
			httpx.WriteError(writer, request, http.StatusNotFound, "NOT_FOUND", "Event was not found.")
			return
		}
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if handler.replays != nil && event.SessionID != uuid.Nil {
		if summary, replayErr := handler.replays.Summary(request.Context(), event.ProjectID, event.SessionID); replayErr == nil && summary != nil {
			event.HasReplay = true
		}
	}
	writeJSON(writer, http.StatusOK, event)
}
