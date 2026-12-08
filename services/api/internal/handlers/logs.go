package handlers

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"openrum/internal/httpx"
	"openrum/internal/query"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
)

type logQueries interface {
	List(context.Context, query.LogFilters) (query.LogPage, error)
}
type LogHandler struct {
	projects overviewProjects
	queries  logQueries
	logger   zerolog.Logger
}

func NewLogHandler(projects overviewProjects, queries logQueries, logger zerolog.Logger) *LogHandler {
	return &LogHandler{projects: projects, queries: queries, logger: logger}
}

func (handler *LogHandler) List(writer http.ResponseWriter, request *http.Request) {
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
	filters, err := LogFiltersFromValues(request.URL.Query(), projectID)
	if err != nil && writeSearchError(writer, request, err) {
		return
	}
	if err != nil {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Use a range up to 30 days and a valid search.")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), 10*time.Second)
	defer cancel()
	result, err := handler.queries.List(ctx, filters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidLogFilters) {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Log filters are invalid.")
			return
		}
		handler.logger.Error().Err(err).Str("project_id", projectID.String()).Msg("log query failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Logs could not be loaded. Narrow the time range or filters and retry.")
		return
	}
	writeJSON(writer, http.StatusOK, result)
}

// LogFiltersFromValues reads the log filters from Console query parameters. A search error
// is returned in preference to the others so callers can point at the search.
func LogFiltersFromValues(values url.Values, projectID uuid.UUID) (query.LogFilters, error) {
	from, fromErr := time.Parse(time.RFC3339Nano, values.Get("from"))
	to, toErr := time.Parse(time.RFC3339Nano, values.Get("to"))
	limit := 50
	var limitErr error
	if values.Has("limit") {
		limit, limitErr = strconv.Atoi(values.Get("limit"))
		if limit == 0 {
			limitErr = query.ErrInvalidLogFilters
		}
	}
	maxPoints := 0
	var pointsErr error
	if values.Has("maxPoints") {
		maxPoints, pointsErr = strconv.Atoi(values.Get("maxPoints"))
		if maxPoints == 0 {
			pointsErr = query.ErrInvalidLogFilters
		}
	}
	filters, err := query.NormalizeLogFilters(query.LogFilters{ProjectID: projectID, From: from, To: to, Limit: limit,
		MaxPoints: maxPoints,
		Anchor:    values.Get("anchor"), AnchorAt: values.Get("anchorAt"), Direction: values.Get("direction"),
		Environment: values.Get("environment"), Release: values.Get("release"), Route: values.Get("route"), Browser: values.Get("browser"),
		DeviceType: values.Get("deviceType"), Country: values.Get("country"), Level: values.Get("level"), Query: values.Get("q"), Cursor: values.Get("cursor")})
	if err != nil {
		return query.LogFilters{}, err
	}
	if parseErr := errors.Join(fromErr, toErr, limitErr, pointsErr); parseErr != nil {
		return query.LogFilters{}, parseErr
	}
	return filters, nil
}
