package ingestservice

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/clientip"
	"openrum/internal/config"
	"openrum/internal/httpx"
	"openrum/internal/ingest"
	"openrum/internal/metadata"
	"openrum/internal/replay"
)

const replayMaxDecompressionRatio = 100

type ReplaySettingsReader interface {
	Get(ctx context.Context, projectID uuid.UUID) (replay.Settings, error)
}

type ReplayRetentionReader interface {
	GetRetentionPolicy(ctx context.Context, projectID uuid.UUID, definitions []config.SystemSettingDefinition) (metadata.ProjectRetentionPolicy, error)
}

type ReplaySegmentStore interface {
	SegmentExists(ctx context.Context, projectID, sessionID uuid.UUID, seq int) (bool, error)
	CheckSessionQuota(ctx context.Context, projectID, sessionID uuid.UUID, incomingCompressedBytes int) error
	RecordSegment(ctx context.Context, input metadata.RecordReplaySegmentInput) (metadata.RecordReplaySegmentResult, error)
}

type ReplayHandler struct {
	authenticator ingest.Authenticator
	limiter       ingest.RateLimiter
	settings      ReplaySettingsReader
	retention     ReplayRetentionReader
	definitions   []config.SystemSettingDefinition
	segments      ReplaySegmentStore
	objects       replay.ObjectStore
	clientIP      *clientip.Resolver
	storageGate   StoragePressureGate
	logger        zerolog.Logger
	now           func() time.Time
}

type ReplayHandlerOption func(*ReplayHandler)

func WithReplayClientIPResolver(resolver *clientip.Resolver) ReplayHandlerOption {
	return func(handler *ReplayHandler) { handler.clientIP = resolver }
}

func WithReplayStoragePressureGate(gate StoragePressureGate) ReplayHandlerOption {
	return func(handler *ReplayHandler) { handler.storageGate = gate }
}

func NewReplayHandler(
	authenticator ingest.Authenticator,
	limiter ingest.RateLimiter,
	settings ReplaySettingsReader,
	retention ReplayRetentionReader,
	definitions []config.SystemSettingDefinition,
	segments ReplaySegmentStore,
	objects replay.ObjectStore,
	logger zerolog.Logger,
	options ...ReplayHandlerOption,
) *ReplayHandler {
	handler := &ReplayHandler{
		authenticator: authenticator,
		limiter:       limiter,
		settings:      settings,
		retention:     retention,
		definitions:   definitions,
		segments:      segments,
		objects:       objects,
		logger:        logger,
		now:           time.Now,
	}
	for _, option := range options {
		option(handler)
	}
	return handler
}

type replaySegmentRequest struct {
	SessionID       string            `json:"sessionId"`
	Seq             int               `json:"seq"`
	StartedAt       int64             `json:"startedAt"`
	EndedAt         int64             `json:"endedAt"`
	Environment     string            `json:"environment"`
	Release         string            `json:"release"`
	Browser         string            `json:"browser"`
	OS              string            `json:"os"`
	DeviceType      string            `json:"deviceType"`
	InitialRoute    string            `json:"initialRoute"`
	UserID          string            `json:"userId"`
	TriggerKind     string            `json:"triggerKind"`
	PrivacyMode     string            `json:"privacyMode"`
	HasFullSnapshot bool              `json:"hasFullSnapshot"`
	Events          []json.RawMessage `json:"events"`
}

type replayAcceptanceResponse struct {
	Accepted        bool   `json:"accepted"`
	Duplicate       bool   `json:"duplicate,omitempty"`
	Dropped         string `json:"dropped,omitempty"`
	Seq             int    `json:"seq,omitempty"`
	CompressedBytes int    `json:"compressedBytes,omitempty"`
}

func (handler *ReplayHandler) ServeHTTP(response http.ResponseWriter, request *http.Request) {
	if request.Method == http.MethodOptions {
		handler.preflight(response, request)
		return
	}
	if handler.storageGate != nil && handler.storageGate.HardStop() {
		response.Header().Set("Access-Control-Allow-Origin", "*")
		response.Header().Set("Access-Control-Expose-Headers", "X-OpenRUM-Storage-Pressure")
		response.Header().Set("X-OpenRUM-Storage-Pressure", "hard-stop")
		handler.writeJSON(response, http.StatusAccepted, replayAcceptanceResponse{Accepted: false, Dropped: "storage_pressure"})
		return
	}
	clientIP := handler.resolveClientIP(request)
	if !handler.limiter.AllowIP(request.Context(), clientIP) {
		handler.writeRateLimit(response, request, "ip", ingest.DefaultIPRequestsPerSecond)
		return
	}
	key := singleHeader(request.Header, "X-OpenRUM-Key")
	if key == "" {
		httpx.WriteError(response, request, http.StatusUnauthorized, "INVALID_KEY", "The project key is invalid or revoked.")
		return
	}
	access, err := handler.authenticator.Authenticate(request.Context(), key)
	if err != nil {
		if !errors.Is(err, metadata.ErrInvalidProjectKey) {
			handler.logger.Error().Err(err).Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("replay project key validation failed")
		}
		httpx.WriteError(response, request, http.StatusUnauthorized, "INVALID_KEY", "The project key is invalid or revoked.")
		return
	}
	rawOrigin := request.Header.Get("Origin")
	origin, ok := allowedOrigin(rawOrigin, access.Project.AllowedOrigins)
	if !ok {
		httpx.WriteError(response, request, http.StatusForbidden, "ORIGIN_REJECTED", "The request origin is not allowed for this project.")
		return
	}
	setCORSHeaders(response.Header(), origin)

	if handler.objects == nil || !handler.objects.Available() {
		httpx.WriteError(response, request, http.StatusServiceUnavailable, "REPLAY_STORAGE_UNAVAILABLE", "Session Replay object storage is not configured or unavailable.")
		return
	}

	quota := ingest.ProjectQuota{Behavior: access.Project.OverLimitBehavior}
	if access.Project.IngestRateLimit != nil {
		quota.RequestsPerSecond = *access.Project.IngestRateLimit
	}
	if !handler.limiter.AllowProject(request.Context(), access.Project.ID, quota, clientIP) {
		handler.writeRateLimit(response, request, "project", quota.Limit())
		return
	}

	settings, err := handler.settings.Get(request.Context(), access.Project.ID)
	if err != nil {
		handler.logger.Error().Err(err).Str("project_id", access.Project.ID.String()).Msg("read project replay settings failed")
		httpx.WriteError(response, request, http.StatusServiceUnavailable, "REPLAY_UNAVAILABLE", "Replay settings could not be verified.")
		return
	}
	if !settings.Enabled {
		handler.writeJSON(response, http.StatusAccepted, replayAcceptanceResponse{Accepted: false, Dropped: "replay_disabled"})
		return
	}

	rawBody, err := readReplayBody(request)
	if err != nil {
		handler.writeBodyError(response, request, err)
		return
	}

	var payload replaySegmentRequest
	if err := json.Unmarshal(rawBody, &payload); err != nil {
		httpx.WriteError(response, request, http.StatusBadRequest, "INVALID_REPLAY", "The replay segment payload is not valid JSON.")
		return
	}
	sessionID, triggerKind, privacyMode, startedAt, endedAt, err := validateReplayPayload(payload, access.Project, handler.now().UTC())
	if err != nil {
		httpx.WriteError(response, request, http.StatusBadRequest, "INVALID_REPLAY", err.Error())
		return
	}

	exists, err := handler.segments.SegmentExists(request.Context(), access.Project.ID, sessionID, payload.Seq)
	if err != nil {
		handler.logger.Error().Err(err).Msg("check replay segment idempotency failed")
		httpx.WriteError(response, request, http.StatusServiceUnavailable, "REPLAY_UNAVAILABLE", "Replay could not be accepted. Retry later.")
		return
	}
	if exists {
		handler.writeJSON(response, http.StatusAccepted, replayAcceptanceResponse{Accepted: true, Duplicate: true, Seq: payload.Seq})
		return
	}

	eventsJSON, err := json.Marshal(payload.Events)
	if err != nil {
		httpx.WriteError(response, request, http.StatusBadRequest, "INVALID_REPLAY", "Replay events could not be encoded.")
		return
	}
	compressedEvents, err := gzipBytes(eventsJSON)
	if err != nil {
		handler.logger.Error().Err(err).Msg("compress replay segment failed")
		httpx.WriteError(response, request, http.StatusInternalServerError, "INTERNAL_ERROR", "Replay segment could not be compressed.")
		return
	}
	if len(compressedEvents) > replay.MaxCompressedSegmentBytes {
		httpx.WriteError(response, request, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "The compressed replay segment exceeds the allowed size.")
		return
	}

	if err := handler.segments.CheckSessionQuota(request.Context(), access.Project.ID, sessionID, len(compressedEvents)); err != nil {
		if errors.Is(err, metadata.ErrReplayQuotaExceeded) {
			handler.writeJSON(response, http.StatusAccepted, replayAcceptanceResponse{Accepted: false, Dropped: "session_quota_exceeded"})
			return
		}
		handler.logger.Error().Err(err).Msg("check replay session quota failed")
		httpx.WriteError(response, request, http.StatusServiceUnavailable, "REPLAY_UNAVAILABLE", "Replay could not be accepted. Retry later.")
		return
	}

	retentionDays := replay.DefaultRetentionDays
	if handler.retention != nil {
		if policy, policyErr := handler.retention.GetRetentionPolicy(request.Context(), access.Project.ID, handler.definitions); policyErr == nil && policy.ReplayDays > 0 {
			retentionDays = policy.ReplayDays
		}
	}
	now := handler.now().UTC()
	expiresAt := now.Add(time.Duration(retentionDays) * 24 * time.Hour)
	objectKey := replay.ObjectKey(access.Project.ID, sessionID, startedAt, payload.Seq)

	if err := handler.objects.Put(request.Context(), objectKey, replay.SegmentContentType, compressedEvents); err != nil {
		handler.logger.Error().Err(err).Str("object_key", objectKey).Msg("store replay segment in object storage failed")
		response.Header().Set("Retry-After", "1")
		httpx.WriteError(response, request, http.StatusServiceUnavailable, "REPLAY_STORAGE_UNAVAILABLE", "Replay segment could not be stored. Retry later.")
		return
	}

	recordResult, err := handler.segments.RecordSegment(request.Context(), metadata.RecordReplaySegmentInput{
		ProjectID:       access.Project.ID,
		SessionID:       sessionID,
		Seq:             payload.Seq,
		ObjectKey:       objectKey,
		Environment:     boundedText(payload.Environment, 64),
		Release:         boundedText(payload.Release, 128),
		Browser:         boundedText(payload.Browser, 128),
		OS:              boundedText(payload.OS, 128),
		DeviceType:      boundedText(payload.DeviceType, 64),
		InitialRoute:    boundedText(payload.InitialRoute, 512),
		UserID:          boundedText(payload.UserID, 128),
		TriggerKind:     triggerKind,
		PrivacyMode:     privacyMode,
		StartedAt:       startedAt,
		EndedAt:         endedAt,
		EventCount:      len(payload.Events),
		CompressedBytes: len(compressedEvents),
		RawBytes:        len(eventsJSON),
		HasFullSnapshot: payload.HasFullSnapshot,
		ExpiresAt:       expiresAt,
	})
	if err != nil {
		_ = handler.objects.Delete(context.WithoutCancel(request.Context()), objectKey)
		if errors.Is(err, metadata.ErrReplayQuotaExceeded) {
			handler.writeJSON(response, http.StatusAccepted, replayAcceptanceResponse{Accepted: false, Dropped: "session_quota_exceeded"})
			return
		}
		handler.logger.Error().Err(err).Str("object_key", objectKey).Msg("record replay segment metadata failed")
		response.Header().Set("Retry-After", "1")
		httpx.WriteError(response, request, http.StatusServiceUnavailable, "REPLAY_UNAVAILABLE", "Replay segment metadata could not be saved. Retry later.")
		return
	}

	handler.writeJSON(response, http.StatusAccepted, replayAcceptanceResponse{
		Accepted:        true,
		Duplicate:       !recordResult.Inserted,
		Seq:             payload.Seq,
		CompressedBytes: len(compressedEvents),
	})
}

func (handler *ReplayHandler) preflight(response http.ResponseWriter, request *http.Request) {
	origin, ok := canonicalOrigin(request.Header.Get("Origin"))
	if !ok {
		httpx.WriteError(response, request, http.StatusForbidden, "ORIGIN_REJECTED", "A valid HTTP Origin is required.")
		return
	}
	setCORSHeaders(response.Header(), origin)
	response.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	response.Header().Set("Access-Control-Allow-Headers", "Content-Type, Content-Encoding, X-OpenRUM-Key")
	response.Header().Set("Access-Control-Max-Age", "7200")
	response.WriteHeader(http.StatusNoContent)
}

func (handler *ReplayHandler) resolveClientIP(request *http.Request) string {
	if handler.clientIP != nil && handler.clientIP.Enabled() {
		return handler.clientIP.Resolve(request.RemoteAddr, request.Header)
	}
	return remoteIP(request.RemoteAddr)
}

func (handler *ReplayHandler) writeRateLimit(response http.ResponseWriter, request *http.Request, scope string, limit int64) {
	response.Header().Set("Retry-After", "1")
	response.Header().Set("X-OpenRUM-RateLimit-Scope", scope)
	response.Header().Set("X-OpenRUM-RateLimit-Limit", intToString(limit))
	httpx.WriteError(response, request, http.StatusTooManyRequests, "RATE_LIMITED", "The ingest rate limit was exceeded. Retry later.")
}

func (handler *ReplayHandler) writeBodyError(response http.ResponseWriter, request *http.Request, err error) {
	switch {
	case errors.Is(err, ingest.ErrPayloadTooLarge):
		httpx.WriteError(response, request, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "The replay segment exceeds the allowed size or compression ratio.")
	case errors.Is(err, ingest.ErrUnsupportedEncoding):
		httpx.WriteError(response, request, http.StatusUnsupportedMediaType, "UNSUPPORTED_ENCODING", "Only identity and gzip content encoding are supported.")
	case errors.Is(err, ingest.ErrUnsupportedMedia):
		httpx.WriteError(response, request, http.StatusUnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.")
	case errors.Is(err, ingest.ErrInvalidCompression):
		httpx.WriteError(response, request, http.StatusBadRequest, "INVALID_COMPRESSION", "The gzip request body is invalid.")
	default:
		httpx.WriteError(response, request, http.StatusBadRequest, "INVALID_BODY", "The request body could not be read.")
	}
}

func (handler *ReplayHandler) writeJSON(response http.ResponseWriter, status int, value any) {
	response.Header().Set("Content-Type", "application/json; charset=utf-8")
	response.WriteHeader(status)
	_ = json.NewEncoder(response).Encode(value)
}

func readReplayBody(request *http.Request) ([]byte, error) {
	contentType := strings.TrimSpace(request.Header.Get("Content-Type"))
	if contentType != "" {
		mediaType, _, err := mime.ParseMediaType(contentType)
		if err != nil || mediaType != "application/json" {
			return nil, ingest.ErrUnsupportedMedia
		}
	}
	encoding := strings.ToLower(strings.TrimSpace(request.Header.Get("Content-Encoding")))
	if encoding != "" && encoding != "identity" && encoding != "gzip" {
		return nil, ingest.ErrUnsupportedEncoding
	}
	if request.Body == nil {
		return nil, errors.New("request body is empty")
	}
	defer func() { _ = request.Body.Close() }()

	if encoding == "gzip" {
		compressed, err := readBounded(request.Body, replay.MaxCompressedSegmentBytes)
		if err != nil {
			return nil, err
		}
		reader, err := gzip.NewReader(bytes.NewReader(compressed))
		if err != nil {
			return nil, ingest.ErrInvalidCompression
		}
		defer func() { _ = reader.Close() }()
		raw, err := readBounded(reader, replay.MaxRawSegmentBytes)
		if err != nil {
			if errors.Is(err, ingest.ErrPayloadTooLarge) {
				return nil, err
			}
			return nil, ingest.ErrInvalidCompression
		}
		if len(compressed) > 0 && len(raw) > len(compressed)*replayMaxDecompressionRatio {
			return nil, ingest.ErrPayloadTooLarge
		}
		return raw, nil
	}
	return readBounded(request.Body, replay.MaxRawSegmentBytes)
}

func readBounded(reader io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, ingest.ErrPayloadTooLarge
	}
	return data, nil
}

func validateReplayPayload(
	payload replaySegmentRequest,
	project metadata.Project,
	now time.Time,
) (uuid.UUID, replay.TriggerKind, replay.PrivacyMode, time.Time, time.Time, error) {
	sessionID, err := uuid.Parse(strings.TrimSpace(payload.SessionID))
	if err != nil || sessionID == uuid.Nil {
		return uuid.Nil, "", "", time.Time{}, time.Time{}, errors.New("sessionId must be a valid UUID")
	}
	if payload.Seq < 0 || payload.Seq >= replay.MaxSegmentsPerSession {
		return uuid.Nil, "", "", time.Time{}, time.Time{}, errors.New("seq is out of supported range")
	}
	if len(payload.Events) == 0 {
		return uuid.Nil, "", "", time.Time{}, time.Time{}, errors.New("events must be a non-empty array")
	}
	if payload.StartedAt <= 0 || payload.EndedAt <= 0 || payload.EndedAt < payload.StartedAt {
		return uuid.Nil, "", "", time.Time{}, time.Time{}, errors.New("startedAt and endedAt must be valid millisecond timestamps")
	}
	startedAt := time.UnixMilli(payload.StartedAt).UTC()
	endedAt := time.UnixMilli(payload.EndedAt).UTC()
	if endedAt.After(now.Add(15*time.Minute)) || startedAt.Before(now.Add(-48*time.Hour)) {
		return uuid.Nil, "", "", time.Time{}, time.Time{}, errors.New("segment timestamps are outside the accepted clock window")
	}
	env := strings.TrimSpace(payload.Environment)
	if env != "" && !project.AcceptsEnvironment(env) {
		return uuid.Nil, "", "", time.Time{}, time.Time{}, errors.New("environment is not registered for the project")
	}
	triggerKind, ok := replay.ValidTriggerKind(payload.TriggerKind)
	if !ok {
		return uuid.Nil, "", "", time.Time{}, time.Time{}, errors.New("triggerKind must be error or manual")
	}
	privacyMode := replay.PrivacyMode(strings.ToLower(strings.TrimSpace(payload.PrivacyMode)))
	if privacyMode == "" {
		privacyMode = replay.PrivacyModeBalanced
	}
	if privacyMode != replay.PrivacyModeBalanced && privacyMode != replay.PrivacyModeStrict {
		return uuid.Nil, "", "", time.Time{}, time.Time{}, errors.New("privacyMode must be balanced or strict")
	}
	return sessionID, triggerKind, privacyMode, startedAt, endedAt, nil
}

func gzipBytes(raw []byte) ([]byte, error) {
	var buf bytes.Buffer
	writer := gzip.NewWriter(&buf)
	if _, err := writer.Write(raw); err != nil {
		_ = writer.Close()
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func boundedText(raw string, max int) string {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) > max {
		return trimmed[:max]
	}
	return trimmed
}

func intToString(v int64) string {
	var buf [24]byte
	i := len(buf)
	neg := v < 0
	if neg {
		v = -v
	}
	if v == 0 {
		return "0"
	}
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}
