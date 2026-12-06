package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/event"
	"openrum/internal/httpx"
	"openrum/internal/ingest"
	"openrum/internal/metadata"
)

type testEventProjects interface {
	GetForUser(context.Context, uuid.UUID, uuid.UUID) (metadata.ProjectAccess, error)
}

type TestEventPublisher interface {
	Publish(context.Context, ingest.QueuedEnvelope) error
}

// HTTPTestEventPublisher relays synthetic Console test events to the internal
// Ingest endpoint so the API service does not need direct Kafka connectivity.
type HTTPTestEventPublisher struct {
	endpoint string
	client   *http.Client
}

func NewHTTPTestEventPublisher(endpoint string) *HTTPTestEventPublisher {
	return &HTTPTestEventPublisher{
		endpoint: endpoint,
		client:   &http.Client{Timeout: 5 * time.Second},
	}
}

func (publisher *HTTPTestEventPublisher) Publish(ctx context.Context, queued ingest.QueuedEnvelope) error {
	if publisher == nil || publisher.endpoint == "" {
		return errors.New("test event ingest endpoint is not configured")
	}
	payload, err := json.Marshal(queued)
	if err != nil {
		return fmt.Errorf("encode synthetic event: %w", err)
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, publisher.endpoint, bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("build synthetic event request: %w", err)
	}
	request.Header.Set("Content-Type", "application/json")
	if requestID := httpx.RequestIDFromContext(ctx); requestID != "" {
		request.Header.Set(httpx.RequestIDHeader, requestID)
	}
	client := publisher.client
	if client == nil {
		client = &http.Client{Timeout: 5 * time.Second}
	}
	response, err := client.Do(request)
	if err != nil {
		return fmt.Errorf("relay synthetic event to ingest: %w", err)
	}
	defer func() { _ = response.Body.Close() }()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4<<10))
	if response.StatusCode != http.StatusAccepted {
		return fmt.Errorf("ingest rejected synthetic event with status %d", response.StatusCode)
	}
	return nil
}

// UnavailableTestEventPublisher is used when neither INGEST_BASE_URL nor
// KAFKA_BROKERS is configured on the API process.
type UnavailableTestEventPublisher struct{}

func (UnavailableTestEventPublisher) Publish(context.Context, ingest.QueuedEnvelope) error {
	return errors.New("neither INGEST_BASE_URL nor KAFKA_BROKERS is configured")
}

type TestEventHandler struct {
	projects   testEventProjects
	publisher  TestEventPublisher
	connection ingest.ConnectionStatusRecorder
	logger     zerolog.Logger
	now        func() time.Time
}

type testEventResponse struct {
	EventID    string `json:"eventId"`
	Status     string `json:"status"`
	AcceptedAt string `json:"acceptedAt"`
}

func NewTestEventHandler(projects testEventProjects, publisher TestEventPublisher, connection ingest.ConnectionStatusRecorder, logger zerolog.Logger) *TestEventHandler {
	return &TestEventHandler{projects: projects, publisher: publisher, connection: connection, logger: logger, now: time.Now}
}

func (handler *TestEventHandler) Create(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	projectID, ok := parsePathUUID(writer, request, "projectId")
	if !ok {
		return
	}
	access, err := handler.projects.GetForUser(request.Context(), principal.UserID, projectID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if err := auth.Authorize(access.Role, auth.ActionSendTestEvent); err != nil {
		writeControlPlaneError(writer, request, handler.logger, errors.Join(metadata.ErrForbidden, err))
		return
	}
	if access.Project.Status != metadata.ProjectStatusActive {
		httpx.WriteError(writer, request, http.StatusConflict, "PROJECT_DISABLED", "Enable the project before sending a test Event.")
		return
	}

	acceptedAt := handler.now().UTC().Truncate(time.Millisecond)
	envelope, err := event.NewSyntheticEnvelope(access.Project.Environment, acceptedAt)
	if err != nil {
		handler.logger.Error().Err(err).Str("project_id", projectID.String()).Msg("create synthetic Event")
		httpx.WriteError(writer, request, http.StatusInternalServerError, "INTERNAL_ERROR", "An internal error occurred.")
		return
	}
	queued := ingest.QueuedEnvelope{
		QueueSchemaVersion: ingest.QueueSchemaVersion,
		ProjectID:          projectID, OrganizationID: access.Project.OrganizationID,
		ReceivedAt: acceptedAt, Origin: "https://openrum.invalid",
		UserAgent: event.SyntheticSDKName, Synthetic: true, Envelope: envelope,
	}
	if err := handler.publisher.Publish(request.Context(), queued); err != nil {
		if handler.connection != nil {
			_ = handler.connection.MarkRejected(context.WithoutCancel(request.Context()), projectID, acceptedAt, ingest.RejectIngestUnavailable)
		}
		handler.logger.Error().Err(err).Str("project_id", projectID.String()).
			Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("publish synthetic Event")
		writer.Header().Set("Retry-After", "1")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "EVENT_QUEUE_UNAVAILABLE", "The test Event could not be durably accepted. Retry later.")
		return
	}
	if handler.connection != nil {
		_ = handler.connection.MarkEventReceived(context.WithoutCancel(request.Context()), projectID, acceptedAt)
	}
	writeJSON(writer, http.StatusAccepted, testEventResponse{
		EventID: envelope.Events[0].EventID, Status: "accepted", AcceptedAt: acceptedAt.Format(timeFormat),
	})
}
