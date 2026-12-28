package handlers

import (
	"compress/gzip"
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/config"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/replay"
	"openrum/internal/sourcemap"
)

type sessionReplayReader interface {
	Get(ctx context.Context, projectID, sessionID uuid.UUID) (metadata.SessionReplay, error)
	GetSegment(ctx context.Context, projectID, sessionID uuid.UUID, seq int) (metadata.SessionReplaySegment, error)
}

type replayStorageReader interface {
	State() sourcemap.StorageState
	Open(ctx context.Context, key string) (io.ReadCloser, error)
}

type SessionReplayHandler struct {
	projects overviewProjects
	replays  sessionReplayReader
	storage  replayStorageReader
	logger   zerolog.Logger
}

func NewSessionReplayHandler(
	projects overviewProjects,
	replays sessionReplayReader,
	storage replayStorageReader,
	logger zerolog.Logger,
) *SessionReplayHandler {
	return &SessionReplayHandler{projects: projects, replays: replays, storage: storage, logger: logger}
}

type sessionReplayResponse struct {
	metadata.SessionReplay
	StorageState sourcemap.StorageState `json:"storageState"`
}

func (handler *SessionReplayHandler) Get(writer http.ResponseWriter, request *http.Request) {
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
	record, err := handler.replays.Get(request.Context(), projectID, sessionID)
	if err != nil {
		if errors.Is(err, metadata.ErrNotFound) {
			httpx.WriteError(writer, request, http.StatusNotFound, "REPLAY_NOT_FOUND", "No session replay was recorded for this session.")
			return
		}
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	state := sourcemap.StorageNotConfigured
	if handler.storage != nil {
		state = handler.storage.State()
	}
	writeJSON(writer, http.StatusOK, sessionReplayResponse{
		SessionReplay: record,
		StorageState:  state,
	})
}

// Segment streams one replay segment from object storage through the
// authenticated API so operators never need browser CORS rules on their bucket.
func (handler *SessionReplayHandler) Segment(writer http.ResponseWriter, request *http.Request) {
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
	seq, err := strconv.Atoi(request.PathValue("seq"))
	if err != nil || seq < 0 || seq >= replay.MaxSegmentsPerSession {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "A valid segment sequence number is required.")
		return
	}
	if _, err := handler.projects.GetForUser(request.Context(), principal.UserID, projectID); err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if handler.storage == nil || handler.storage.State() != sourcemap.StorageReady {
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "REPLAY_STORAGE_UNAVAILABLE", "Object storage is not configured or temporarily unavailable.")
		return
	}
	segment, err := handler.replays.GetSegment(request.Context(), projectID, sessionID, seq)
	if err != nil {
		if errors.Is(err, metadata.ErrNotFound) {
			httpx.WriteError(writer, request, http.StatusNotFound, "REPLAY_SEGMENT_NOT_FOUND", "Replay segment was not found.")
			return
		}
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	body, err := handler.storage.Open(request.Context(), segment.ObjectKey)
	if err != nil {
		if sourcemap.IsObjectNotFound(err) {
			httpx.WriteError(writer, request, http.StatusNotFound, "REPLAY_SEGMENT_EXPIRED", "Replay segment object is no longer available in storage.")
			return
		}
		handler.logger.Error().Err(err).Str("object_key", segment.ObjectKey).Msg("open replay segment failed")
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "REPLAY_STORAGE_UNAVAILABLE", "Replay segment could not be read from storage.")
		return
	}
	defer func() { _ = body.Close() }()

	writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	writer.Header().Set("Cache-Control", "private, max-age=3600")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.Header().Add("Vary", "Accept-Encoding")

	if strings.Contains(strings.ToLower(request.Header.Get("Accept-Encoding")), "gzip") {
		writer.Header().Set("Content-Encoding", "gzip")
		writer.WriteHeader(http.StatusOK)
		_, _ = io.Copy(writer, body)
		return
	}

	gzReader, err := gzip.NewReader(body)
	if err != nil {
		handler.logger.Error().Err(err).Str("object_key", segment.ObjectKey).Msg("decompress replay segment failed")
		httpx.WriteError(writer, request, http.StatusInternalServerError, "INTERNAL_ERROR", "Replay segment could not be decoded.")
		return
	}
	defer func() { _ = gzReader.Close() }()
	writer.WriteHeader(http.StatusOK)
	_, _ = io.Copy(writer, io.LimitReader(gzReader, replay.MaxRawSegmentBytes+1))
}

type projectReplaySettingsStore interface {
	Get(ctx context.Context, projectID uuid.UUID) (replay.Settings, error)
	Update(ctx context.Context, actorID, projectID uuid.UUID, settings replay.Settings) (replay.Settings, error)
}

type projectReplayRetentionReader interface {
	GetRetentionPolicy(ctx context.Context, projectID uuid.UUID, definitions []config.SystemSettingDefinition) (metadata.ProjectRetentionPolicy, error)
}

type ProjectReplaySettingsHandler struct {
	projects    overviewProjects
	settings    projectReplaySettingsStore
	retention   projectReplayRetentionReader
	definitions []config.SystemSettingDefinition
	storage     replayStorageState
	logger      zerolog.Logger
}

func NewProjectReplaySettingsHandler(
	projects overviewProjects,
	settings projectReplaySettingsStore,
	retention projectReplayRetentionReader,
	definitions []config.SystemSettingDefinition,
	storage replayStorageState,
	logger zerolog.Logger,
) *ProjectReplaySettingsHandler {
	return &ProjectReplaySettingsHandler{
		projects:    projects,
		settings:    settings,
		retention:   retention,
		definitions: definitions,
		storage:     storage,
		logger:      logger,
	}
}

type projectReplaySettingsDTO struct {
	Settings      replay.Settings        `json:"settings"`
	StorageState  sourcemap.StorageState `json:"storageState"`
	StorageReady  bool                   `json:"storageReady"`
	RetentionDays int                    `json:"retentionDays"`
	Limits        replayLimitsDTO        `json:"limits"`
}

type replayLimitsDTO struct {
	MinPreErrorBufferSeconds     int `json:"minPreErrorBufferSeconds"`
	MaxPreErrorBufferSeconds     int `json:"maxPreErrorBufferSeconds"`
	MinPostErrorCaptureSeconds   int `json:"minPostErrorCaptureSeconds"`
	MaxPostErrorCaptureSeconds   int `json:"maxPostErrorCaptureSeconds"`
	MinMaxSessionDurationSeconds int `json:"minMaxSessionDurationSeconds"`
	MaxMaxSessionDurationSeconds int `json:"maxMaxSessionDurationSeconds"`
	MaxSelectorsPerList          int `json:"maxSelectorsPerList"`
}

func (handler *ProjectReplaySettingsHandler) Get(writer http.ResponseWriter, request *http.Request) {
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
	settings, err := handler.settings.Get(request.Context(), projectID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writeJSON(writer, http.StatusOK, handler.buildDTO(request.Context(), projectID, settings))
}

func (handler *ProjectReplaySettingsHandler) Put(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	projectID, ok := parsePathUUID(writer, request, "projectId")
	if !ok {
		return
	}
	var payload replay.Settings
	if !decodeJSONBody(writer, request, &payload) {
		return
	}
	normalized := payload.Normalize()
	if err := normalized.Validate(); err != nil {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	access, err := handler.projects.GetForUser(request.Context(), principal.UserID, projectID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if err := auth.Authorize(access.Role, auth.ActionManageKeys); err != nil {
		writeControlPlaneError(writer, request, handler.logger, errors.Join(metadata.ErrForbidden, err))
		return
	}
	stored, err := handler.settings.Update(request.Context(), principal.UserID, projectID, normalized)
	if err != nil {
		if errors.Is(err, replay.ErrInvalidSettings) {
			httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writeJSON(writer, http.StatusOK, handler.buildDTO(request.Context(), projectID, stored))
}

func (handler *ProjectReplaySettingsHandler) buildDTO(ctx context.Context, projectID uuid.UUID, settings replay.Settings) projectReplaySettingsDTO {
	state := sourcemap.StorageNotConfigured
	if handler.storage != nil {
		state = handler.storage.State()
	}
	retentionDays := replay.DefaultRetentionDays
	if handler.retention != nil {
		if policy, err := handler.retention.GetRetentionPolicy(ctx, projectID, handler.definitions); err == nil && policy.ReplayDays > 0 {
			retentionDays = policy.ReplayDays
		}
	}
	return projectReplaySettingsDTO{
		Settings:      replay.NormalizeStored(settings),
		StorageState:  state,
		StorageReady:  state == sourcemap.StorageReady,
		RetentionDays: retentionDays,
		Limits: replayLimitsDTO{
			MinPreErrorBufferSeconds:     replay.MinPreErrorBufferSeconds,
			MaxPreErrorBufferSeconds:     replay.MaxPreErrorBufferSeconds,
			MinPostErrorCaptureSeconds:   replay.MinPostErrorCaptureSeconds,
			MaxPostErrorCaptureSeconds:   replay.MaxPostErrorCaptureSeconds,
			MinMaxSessionDurationSeconds: replay.MinMaxSessionDurationSeconds,
			MaxMaxSessionDurationSeconds: replay.MaxMaxSessionDurationSeconds,
			MaxSelectorsPerList:          replay.MaxSelectorsPerList,
		},
	}
}
