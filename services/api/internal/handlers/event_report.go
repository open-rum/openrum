package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/ClickHouse/ch-go/proto"
	"github.com/ClickHouse/clickhouse-go/v2"

	"openrum/internal/httpx"
	"openrum/internal/query"
)

type reportQueries interface {
	ReportCatalog(context.Context, query.BehaviorFilters) (any, error)
	EventReport(context.Context, query.BehaviorFilters, query.EventReportOptions) (query.EventReport, error)
}

func (handler *AnalyticsHandler) Report(w http.ResponseWriter, r *http.Request) {
	principal, ok := httpx.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, 401, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	id, ok := parsePathUUID(w, r, "projectId")
	if !ok {
		return
	}
	if _, err := handler.projects.GetForUser(r.Context(), principal.UserID, id); err != nil {
		writeControlPlaneError(w, r, handler.logger, err)
		return
	}
	f, err := parseBehaviorFilters(r, id)
	if err != nil || f.Query != "" {
		httpx.WriteError(w, r, 400, "VALIDATION_ERROR", "Invalid event or time range.")
		return
	}
	repo, ok := handler.queries.(reportQueries)
	if !ok {
		httpx.WriteError(w, r, 503, "QUERY_UNAVAILABLE", "Reports are unavailable.")
		return
	}
	catalog := r.Method == http.MethodGet
	var opts query.EventReportOptions
	if !catalog {
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&opts) != nil {
			httpx.WriteError(w, r, 400, "VALIDATION_ERROR", "Invalid report fields.")
			return
		}
	}
	// Encode normalized inputs, including the project and exact time bounds.
	// JSON sorts filter keys while retaining the order of output columns.
	key, err := json.Marshal([]any{catalog, f, opts})
	if err != nil {
		httpx.WriteError(w, r, 400, "VALIDATION_ERROR", "Invalid report fields.")
		return
	}
	data, err := handler.reports.do(r.Context(), string(key), id, opts.UsesRawEvents(), func(ctx context.Context) (any, error) {
		if catalog {
			return repo.ReportCatalog(ctx, f)
		}
		return repo.EventReport(ctx, f, opts)
	})
	var exception *clickhouse.Exception
	var code proto.Error
	if errors.As(err, &exception) {
		code = proto.Error(exception.Code)
	}
	switch {
	case r.Context().Err() == context.Canceled:
		return
	case errors.Is(err, errReportBusy) || code == proto.ErrTooManySimultaneousQueries:
		w.Header().Set("Retry-After", "2")
		httpx.WriteError(w, r, http.StatusTooManyRequests, "QUERY_BUSY", "Too many concurrent reports. Try again shortly.")
	case err == nil:
		writeJSON(w, 200, data)
	case errors.Is(err, query.ErrInvalidBehaviorFilters):
		httpx.WriteError(w, r, 400, "VALIDATION_ERROR", "Invalid report fields.")
	case errors.Is(err, query.ErrBehaviorQueryTooExpensive), errors.Is(err, query.ErrBehaviorCardinalityExceeded), errors.Is(err, context.DeadlineExceeded),
		code == proto.ErrTooManyRows, code == proto.ErrTooManyBytes, code == proto.ErrTooManyRowsOrBytes,
		code == proto.ErrMemoryLimitExceeded, code == proto.ErrTimeoutExceeded:
		httpx.WriteError(w, r, 422, "QUERY_TOO_EXPENSIVE", "Shorten the time range or select fewer groups.")
	default:
		handler.logger.Error().Err(err).Str("project_id", id.String()).Msg("event report failed")
		httpx.WriteError(w, r, 503, "QUERY_UNAVAILABLE", "Report unavailable.")
	}
}
