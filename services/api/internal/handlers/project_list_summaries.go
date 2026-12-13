package handlers

import (
	"context"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/query"
)

type projectListReader interface {
	ProjectList(context.Context, []uuid.UUID) (query.ProjectListSummaries, error)
}

type projectReceivedReader interface {
	LastReceivedForProjects(context.Context, []uuid.UUID) (map[uuid.UUID]*time.Time, error)
}

// ProjectListSummaries uses exactly the projects visible to the caller in the
// selected organization. Project IDs never come from the request.
func ProjectListSummaries(
	organizations *metadata.OrganizationRepository,
	projects *metadata.ProjectRepository,
	reader projectListReader,
	receivedReader projectReceivedReader,
	logger zerolog.Logger,
) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		principal, organizationID, ok := principalAndOrganization(writer, request)
		if !ok {
			return
		}
		ctx := request.Context()
		if _, err := organizations.GetForUser(ctx, principal.UserID, organizationID); err != nil {
			writeControlPlaneError(writer, request, logger, err)
			return
		}
		visible, err := projects.ListForOrganization(ctx, principal.UserID, organizationID)
		if err != nil {
			writeControlPlaneError(writer, request, logger, err)
			return
		}
		ids := make([]uuid.UUID, 0, len(visible))
		for _, project := range visible {
			ids = append(ids, project.ID)
		}
		result, err := reader.ProjectList(ctx, ids)
		if err != nil {
			logger.Error().Err(err).Str("request_id", httpx.RequestIDFromContext(ctx)).Msg("project list summaries query failed")
			httpx.WriteError(writer, request, http.StatusServiceUnavailable, "QUERY_UNAVAILABLE", "Project summaries are temporarily unavailable.")
			return
		}
		received, err := receivedReader.LastReceivedForProjects(ctx, ids)
		if err != nil {
			logger.Warn().Err(err).Str("request_id", httpx.RequestIDFromContext(ctx)).Msg("project list reception state unavailable")
		}
		for id, latest := range received {
			summary, authorized := result.Summaries[id]
			if authorized && (summary.LatestReceivedAt == nil || latest.After(*summary.LatestReceivedAt)) {
				summary.LatestReceivedAt = latest
				result.Summaries[id] = summary
			}
		}
		writeJSON(writer, http.StatusOK, struct {
			query.ProjectListSummaries
			ReceptionAvailable bool `json:"receptionAvailable"`
		}{result, err == nil})
	}
}
