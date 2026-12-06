package ingestservice

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/event"
	"openrum/internal/httpx"
	"openrum/internal/ingest"
)

type syntheticEventPublisher interface {
	Publish(context.Context, ingest.QueuedEnvelope) error
}

// InternalTestEventHandler accepts synthetic Console test events relayed from
// the API service over the internal network so the API does not need direct
// Kafka connectivity. It is mounted outside `/ingest/*`, which keeps it
// unreachable through the public reverse proxies and Ingress rules.
type InternalTestEventHandler struct {
	publisher syntheticEventPublisher
	logger    zerolog.Logger
}

func NewInternalTestEventHandler(publisher syntheticEventPublisher, logger zerolog.Logger) *InternalTestEventHandler {
	return &InternalTestEventHandler{publisher: publisher, logger: logger}
}

func (handler *InternalTestEventHandler) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodPost {
		httpx.WriteError(writer, request, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "Only POST is allowed.")
		return
	}
	var queued ingest.QueuedEnvelope
	decoder := json.NewDecoder(io.LimitReader(request.Body, 256<<10))
	if err := decoder.Decode(&queued); err != nil {
		httpx.WriteError(writer, request, http.StatusBadRequest, "INVALID_BODY", "The synthetic event payload is not valid JSON.")
		return
	}
	if !isValidSyntheticTestEnvelope(queued) {
		httpx.WriteError(writer, request, http.StatusBadRequest, "INVALID_SYNTHETIC_EVENT", "The payload is not a valid synthetic test event.")
		return
	}
	if queued.ReceivedAt.IsZero() {
		queued.ReceivedAt = time.Now().UTC().Truncate(time.Millisecond)
	}
	// Always stamp server-trusted synthetic markers so relayed envelopes can
	// never pollute non-synthetic production rollups.
	queued.QueueSchemaVersion = ingest.QueueSchemaVersion
	queued.Synthetic = true
	queued.Origin = "https://openrum.invalid"
	queued.UserAgent = event.SyntheticSDKName

	if err := handler.publisher.Publish(request.Context(), queued); err != nil {
		handler.logger.Error().Err(err).Str("project_id", queued.ProjectID.String()).
			Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("publish relayed synthetic Event")
		writer.Header().Set("Retry-After", "1")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "EVENT_QUEUE_UNAVAILABLE", "The test Event could not be durably accepted. Retry later.")
		return
	}
	writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	writer.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(writer).Encode(map[string]string{"status": "accepted"})
}

func isValidSyntheticTestEnvelope(queued ingest.QueuedEnvelope) bool {
	if queued.ProjectID == uuid.Nil || queued.OrganizationID == uuid.Nil {
		return false
	}
	if queued.Envelope.SDK.Name != event.SyntheticSDKName || queued.Envelope.Context.Page.Route != event.SyntheticRoute {
		return false
	}
	if len(queued.Envelope.Events) != 1 || queued.Envelope.Events[0].EventID == "" {
		return false
	}
	return true
}
