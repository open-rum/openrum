package handlers

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/httpx"
	"openrum/internal/query"
)

type resourceQueries interface {
	Overview(context.Context, query.ResourceFilters) (query.ResourceOverview, error)
	List(context.Context, query.ResourceFilters) (query.ResourceList, error)
	Samples(context.Context, query.ResourceFilters) (query.ResourceSamples, error)
}

// ResourceHandler serves the static resource (script, stylesheet, image, font,
// other) pages. fetch and XHR requests are API Requests and live in APIHandler.
type ResourceHandler struct {
	projects overviewProjects
	queries  resourceQueries
	logger   zerolog.Logger
}

func NewResourceHandler(projects overviewProjects, queries resourceQueries, logger zerolog.Logger) *ResourceHandler {
	return &ResourceHandler{projects: projects, queries: queries, logger: logger}
}

func (handler *ResourceHandler) Overview(writer http.ResponseWriter, request *http.Request) {
	if request.URL.Query().Get("view") == "comparison" {
		type comparison struct {
			Summary query.ResourceStats `json:"summary"`
		}
		serveResourceQuery(handler, writer, request, func(ctx context.Context, filters query.ResourceFilters) (comparison, error) {
			filters.SummaryOnly = true
			result, err := handler.queries.Overview(ctx, filters)
			return comparison{Summary: result.Summary.ResourceStats}, err
		})
		return
	}
	serveResourceQuery(handler, writer, request, handler.queries.Overview)
}

func (handler *ResourceHandler) List(writer http.ResponseWriter, request *http.Request) {
	serveResourceQuery(handler, writer, request, handler.queries.List)
}

func (handler *ResourceHandler) Samples(writer http.ResponseWriter, request *http.Request) {
	serveResourceQuery(handler, writer, request, handler.queries.Samples)
}

func serveResourceQuery[Result any](handler *ResourceHandler, writer http.ResponseWriter, request *http.Request,
	run func(context.Context, query.ResourceFilters) (Result, error)) {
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
	filters, err := ResourceFiltersFromValues(request.URL.Query(), projectID)
	if err != nil {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "A valid UTC range up to 30 days and bounded resource filters are required.")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), 10*time.Second)
	defer cancel()
	result, err := run(ctx, filters)
	if err != nil {
		if errors.Is(err, query.ErrInvalidResourceFilters) {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Resource filters are invalid.")
			return
		}
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			httpx.WriteError(writer, request, http.StatusUnprocessableEntity, "QUERY_TOO_EXPENSIVE", "The resource query exceeded its time budget.")
			return
		}
		handler.logger.Error().Err(err).Str("project_id", projectID.String()).Msg("resource monitoring query failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Resource monitoring data is temporarily unavailable.")
		return
	}
	writeJSON(writer, http.StatusOK, result)
}

// ResourceFiltersFromValues reads the resource monitoring filters from Console query parameters.
func ResourceFiltersFromValues(values url.Values, projectID uuid.UUID) (query.ResourceFilters, error) {
	from, err := time.Parse(time.RFC3339Nano, values.Get("from"))
	if err != nil {
		return query.ResourceFilters{}, err
	}
	to, err := time.Parse(time.RFC3339Nano, values.Get("to"))
	if err != nil {
		return query.ResourceFilters{}, err
	}
	limit, offset := 0, 0
	if raw := values.Get("limit"); raw != "" {
		if limit, err = strconv.Atoi(raw); err != nil {
			return query.ResourceFilters{}, err
		}
	}
	if raw := values.Get("offset"); raw != "" {
		if offset, err = strconv.Atoi(raw); err != nil {
			return query.ResourceFilters{}, err
		}
	}
	return query.NormalizeResourceFilters(query.ResourceFilters{
		ProjectID: projectID, From: from, To: to, Environment: values.Get("environment"),
		Type: values.Get("resourceType"), Search: values.Get("search"), OnlyFailed: values.Get("onlyFailed") == "true",
		Sort: values.Get("sort"), Limit: limit, Offset: offset, URL: values.Get("url"), Sample: values.Get("sample"),
		Country: values.Get("country"),
	})
}
