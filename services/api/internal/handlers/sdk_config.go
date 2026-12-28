package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/capture"
	"openrum/internal/filter"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/replay"
	"openrum/internal/sourcemap"
)

const sdkConfigRefreshSeconds = 300

type sdkConfigKeys interface {
	Validate(context.Context, string) (metadata.ProjectKeyAccess, error)
}

type sdkConfigReader interface {
	Get(context.Context, uuid.UUID, time.Time) (metadata.ProjectSDKConfig, error)
}

type emergencySamplingProvider interface {
	EmergencySampling(time.Time) (float64, time.Time, bool)
}

type replayStorageState interface {
	State() sourcemap.StorageState
}

type SDKConfigHandler struct {
	keys          sdkConfigKeys
	config        sdkConfigReader
	logger        zerolog.Logger
	now           func() time.Time
	emergency     emergencySamplingProvider
	replayStorage replayStorageState
}

type sdkConfigResponse struct {
	Version             int64   `json:"version"`
	EffectiveAt         string  `json:"effectiveAt"`
	ExpiresAt           string  `json:"expiresAt"`
	RefreshAfterSeconds int     `json:"refreshAfterSeconds"`
	EventSampleRate     float64 `json:"eventSampleRate"`
	APISampleRate       float64 `json:"apiSampleRate"`
	ErrorSampleRate     float64 `json:"errorSampleRate"`
	// ResourceSampleRate is the share of successful static resource loads to
	// report. Older SDKs ignore it; newer SDKs keep their default when it is absent.
	ResourceSampleRate  float64         `json:"resourceSampleRate"`
	Emergency           bool            `json:"emergency"`
	EmergencySampleRate *float64        `json:"emergencySampleRate,omitempty"`
	EmergencyExpiresAt  *string         `json:"emergencyExpiresAt,omitempty"`
	EmergencyReason     string          `json:"emergencyReason,omitempty"`
	Filters             filter.Settings `json:"filters"`
	// APICapture lists the endpoints whose headers a browser may read. Always
	// present, and empty by default, so an SDK never has to guess whether the
	// server predates the feature.
	APICapture capture.Settings `json:"apiCapture"`
	// EventFields lists the optional envelope fields this ingest accepts. The
	// schema rejects unknown fields, so an SDK sends one only when it is listed
	// here, and a newer SDK stays compatible with an older server.
	EventFields []string `json:"eventFields"`
	// Present only when the project overrides the SDK's error limits, so an
	// unconfigured project leaves every SDK on its init option or default.
	ErrorDedupeWindowMs *int32              `json:"errorDedupeWindowMs,omitempty"`
	MaxErrorsPerMinute  *int32              `json:"maxErrorsPerMinute,omitempty"`
	Replay              replay.ClientConfig `json:"replay"`
}

// sdkEventFields are the optional envelope additions made after the first
// release: folded error repeat counts, the session sampling mark, the
// "resource" event type for static resource loads, structured native device/app
// context, screen_change navigation, and mobile_vital performance metrics.
var sdkEventFields = []string{"repeat_count", "session_sampled", "resource", "device_context", "screen_change", "mobile_vital"}

func NewSDKConfigHandler(keys sdkConfigKeys, config sdkConfigReader, logger zerolog.Logger, emergency ...emergencySamplingProvider) *SDKConfigHandler {
	handler := &SDKConfigHandler{keys: keys, config: config, logger: logger, now: time.Now}
	if len(emergency) > 0 {
		handler.emergency = emergency[0]
	}
	return handler
}

func (handler *SDKConfigHandler) UseReplayStorage(storage replayStorageState) {
	handler.replayStorage = storage
}

func (handler *SDKConfigHandler) Get(writer http.ResponseWriter, request *http.Request) {
	setSDKConfigCORS(writer)
	key := request.Header.Get("X-OpenRUM-Key")
	access, err := handler.keys.Validate(request.Context(), key)
	if err != nil {
		if errors.Is(err, metadata.ErrInvalidProjectKey) || errors.Is(err, metadata.ErrProjectKeyRevoked) {
			httpx.WriteError(writer, request, http.StatusUnauthorized, "INVALID_KEY", "The project key is invalid.")
			return
		}
		handler.internalError(writer, request, err)
		return
	}
	now := handler.now().UTC()
	config, err := handler.config.Get(request.Context(), access.Project.ID, now)
	if err != nil {
		handler.internalError(writer, request, err)
		return
	}
	response := sdkConfigResponse{
		Version:             config.Version,
		EffectiveAt:         config.EffectiveAt.UTC().Format(time.RFC3339Nano),
		ExpiresAt:           now.Add(15 * time.Minute).Format(time.RFC3339Nano),
		RefreshAfterSeconds: sdkConfigRefreshSeconds,
		EventSampleRate:     config.EventSampleRate,
		APISampleRate:       config.APISampleRate,
		ErrorSampleRate:     config.ErrorSampleRate,
		ResourceSampleRate:  config.ResourceSampleRate,
		APICapture:          config.APICapture,
		Filters:             config.Filters,
		EventFields:         sdkEventFields,
		ErrorDedupeWindowMs: config.ErrorDedupeWindowMs,
		MaxErrorsPerMinute:  config.MaxErrorsPerMinute,
	}
	if config.EmergencySampleRate != nil && config.EmergencyExpiresAt != nil {
		response.Emergency = true
		capRate := math.Min(1, math.Max(0, *config.EmergencySampleRate))
		response.EmergencySampleRate = &capRate
		expires := config.EmergencyExpiresAt.UTC().Format(time.RFC3339Nano)
		response.EmergencyExpiresAt = &expires
		response.EmergencyReason = "project_override"
	}
	if handler.emergency != nil {
		if rate, expiresAt, active := handler.emergency.EmergencySampling(now); active {
			capRate := math.Min(1, math.Max(0, rate))
			if response.EmergencySampleRate == nil || capRate < *response.EmergencySampleRate {
				response.EmergencySampleRate = &capRate
				expires := expiresAt.UTC().Format(time.RFC3339Nano)
				response.EmergencyExpiresAt = &expires
				response.EmergencyReason = "storage_pressure"
			}
			response.Emergency = true
		}
	}
	replayStorageReady := handler.replayStorage != nil && handler.replayStorage.State() == sourcemap.StorageReady
	if hardStopper, ok := handler.emergency.(interface{ HardStop() bool }); ok && hardStopper.HardStop() {
		replayStorageReady = false
	}
	response.Replay = config.Replay.ClientProjection(replayStorageReady, response.EmergencySampleRate)
	writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	writer.Header().Set("Cache-Control", "private, max-age=300")
	writer.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(writer).Encode(response)
}

func (handler *SDKConfigHandler) Options(writer http.ResponseWriter, _ *http.Request) {
	setSDKConfigCORS(writer)
	writer.Header().Set("Access-Control-Max-Age", "7200")
	writer.WriteHeader(http.StatusNoContent)
}

func (handler *SDKConfigHandler) internalError(writer http.ResponseWriter, request *http.Request, err error) {
	handler.logger.Error().Err(err).Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("SDK config request failed")
	httpx.WriteError(writer, request, http.StatusServiceUnavailable, "CONFIG_UNAVAILABLE", "SDK configuration is temporarily unavailable.")
}

func setSDKConfigCORS(writer http.ResponseWriter) {
	writer.Header().Set("Access-Control-Allow-Origin", "*")
	writer.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
	writer.Header().Set("Access-Control-Allow-Headers", "X-OpenRUM-Key")
	writer.Header().Set("Vary", "Origin, X-OpenRUM-Key")
}
