package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/capture"
	"openrum/internal/filter"
	"openrum/internal/metadata"
)

type fakeSDKConfigKeys struct {
	access metadata.ProjectKeyAccess
	err    error
}

func (fake fakeSDKConfigKeys) Validate(context.Context, string) (metadata.ProjectKeyAccess, error) {
	return fake.access, fake.err
}

type fakeSDKConfigReader struct{ value metadata.ProjectSDKConfig }

func (fake fakeSDKConfigReader) Get(context.Context, uuid.UUID, time.Time) (metadata.ProjectSDKConfig, error) {
	return fake.value, nil
}

type fixedEmergencySampling struct {
	rate      float64
	expiresAt time.Time
	active    bool
}

func (provider fixedEmergencySampling) EmergencySampling(time.Time) (float64, time.Time, bool) {
	return provider.rate, provider.expiresAt, provider.active
}

func TestSDKConfigAppliesTemporaryEmergencyCap(t *testing.T) {
	now := time.Date(2026, 9, 3, 8, 0, 0, 0, time.UTC)
	projectID := uuid.New()
	capRate, emergencyExpiry := 0.05, now.Add(time.Hour)
	handler := NewSDKConfigHandler(
		fakeSDKConfigKeys{access: metadata.ProjectKeyAccess{Project: metadata.Project{ID: projectID}}},
		fakeSDKConfigReader{value: metadata.ProjectSDKConfig{
			ProjectID: projectID, Version: 7, EffectiveAt: now.Add(-time.Minute),
			EventSampleRate: 0.5, APISampleRate: 0.2, ErrorSampleRate: 1,
			EmergencySampleRate: &capRate, EmergencyExpiresAt: &emergencyExpiry,
		}}, zerolog.Nop())
	handler.now = func() time.Time { return now }
	request := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/sdk/config", nil)
	request.Header.Set("X-OpenRUM-Key", "orr_pk_valid")
	response := httptest.NewRecorder()
	handler.Get(response, request)
	var payload sdkConfigResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusOK || payload.Version != 7 || !payload.Emergency || payload.EventSampleRate != 0.5 || payload.APISampleRate != 0.2 || payload.ErrorSampleRate != 1 || payload.EmergencySampleRate == nil || *payload.EmergencySampleRate != capRate {
		t.Fatalf("status=%d payload=%+v", response.Code, payload)
	}
	if response.Header().Get("Cache-Control") != "private, max-age=300" || response.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("headers=%v", response.Header())
	}
}

func TestSDKConfigAppliesStoragePressureCapWithoutReplacingStricterProjectCap(t *testing.T) {
	now := time.Date(2026, 9, 15, 8, 0, 0, 0, time.UTC)
	projectID := uuid.New()
	projectCap, projectExpiry := 0.05, now.Add(time.Hour)
	reader := fakeSDKConfigReader{value: metadata.ProjectSDKConfig{
		ProjectID: projectID, Version: 9, EffectiveAt: now,
		EventSampleRate: 1, APISampleRate: 0.2, ErrorSampleRate: 1,
		EmergencySampleRate: &projectCap, EmergencyExpiresAt: &projectExpiry,
	}}
	handler := NewSDKConfigHandler(
		fakeSDKConfigKeys{access: metadata.ProjectKeyAccess{Project: metadata.Project{ID: projectID}}},
		reader, zerolog.Nop(),
		fixedEmergencySampling{rate: 0.1, expiresAt: now.Add(2 * time.Minute), active: true},
	)
	handler.now = func() time.Time { return now }
	response := httptest.NewRecorder()
	request := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/sdk/config", nil)
	request.Header.Set("X-OpenRUM-Key", "orr_pk_valid")
	handler.Get(response, request)
	var payload sdkConfigResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.Emergency || payload.EmergencySampleRate == nil || *payload.EmergencySampleRate != 0.05 || payload.EmergencyReason != "project_override" {
		t.Fatalf("payload=%+v", payload)
	}

	reader.value.EmergencySampleRate, reader.value.EmergencyExpiresAt = nil, nil
	handler = NewSDKConfigHandler(
		fakeSDKConfigKeys{access: metadata.ProjectKeyAccess{Project: metadata.Project{ID: projectID}}},
		reader, zerolog.Nop(),
		fixedEmergencySampling{rate: 0.1, expiresAt: now.Add(2 * time.Minute), active: true},
	)
	handler.now = func() time.Time { return now }
	response = httptest.NewRecorder()
	handler.Get(response, request)
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.Emergency || payload.EmergencySampleRate == nil || *payload.EmergencySampleRate != 0.1 || payload.EmergencyReason != "storage_pressure" {
		t.Fatalf("payload=%+v", payload)
	}
}

func TestSDKConfigRejectsInvalidKeyAndSupportsPreflight(t *testing.T) {
	handler := NewSDKConfigHandler(fakeSDKConfigKeys{err: metadata.ErrInvalidProjectKey}, fakeSDKConfigReader{}, zerolog.Nop())
	response := httptest.NewRecorder()
	handler.Get(response, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/sdk/config", nil))
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	response = httptest.NewRecorder()
	handler.Options(response, httptest.NewRequestWithContext(context.Background(), http.MethodOptions, "/api/v1/sdk/config", nil))
	if response.Code != http.StatusNoContent || response.Header().Get("Access-Control-Allow-Headers") != "X-OpenRUM-Key" {
		t.Fatalf("status=%d headers=%v", response.Code, response.Header())
	}
}

func TestSDKConfigServesCaptureRulesAndDefaultsToNone(t *testing.T) {
	now := time.Date(2026, 10, 13, 8, 0, 0, 0, time.UTC)
	projectID := uuid.New()
	get := func(value metadata.ProjectSDKConfig) map[string]any {
		handler := NewSDKConfigHandler(
			fakeSDKConfigKeys{access: metadata.ProjectKeyAccess{Project: metadata.Project{ID: projectID}}},
			fakeSDKConfigReader{value: value}, zerolog.Nop())
		handler.now = func() time.Time { return now }
		request := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/sdk/config", nil)
		request.Header.Set("X-OpenRUM-Key", "orr_pk_valid")
		response := httptest.NewRecorder()
		handler.Get(response, request)
		var payload map[string]any
		if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil || response.Code != http.StatusOK {
			t.Fatalf("status=%d err=%v", response.Code, err)
		}
		return payload
	}
	base := metadata.ProjectSDKConfig{ProjectID: projectID, Version: 3, EffectiveAt: now, EventSampleRate: 1, APISampleRate: 1, ErrorSampleRate: 1}

	// Always listed: a newer SDK sends these optional fields only to an ingest that names them.
	if fields, _ := get(base)["eventFields"].([]any); len(fields) != 6 ||
		fields[0] != "repeat_count" || fields[1] != "session_sampled" || fields[2] != "resource" ||
		fields[3] != "device_context" || fields[4] != "screen_change" || fields[5] != "mobile_vital" {
		t.Fatalf("eventFields = %#v", get(base)["eventFields"])
	}
	withResources := base
	withResources.ResourceSampleRate = 0.25
	if rate, _ := get(withResources)["resourceSampleRate"].(float64); rate != 0.25 {
		t.Fatalf("resourceSampleRate = %#v", get(withResources)["resourceSampleRate"])
	}

	// A project that kept the SDK's own error limits leaves them out entirely.
	if _, present := get(base)["maxErrorsPerMinute"]; present {
		t.Fatal("an unconfigured project must not send error limits")
	}
	window, perMinute := int32(0), int32(120)
	limited := base
	limited.ErrorDedupeWindowMs, limited.MaxErrorsPerMinute = &window, &perMinute
	if payload := get(limited); payload["errorDedupeWindowMs"] != float64(0) || payload["maxErrorsPerMinute"] != float64(120) {
		t.Fatalf("limits = %v %v", payload["errorDedupeWindowMs"], payload["maxErrorsPerMinute"])
	}

	none, ok := get(base)["apiCapture"].(map[string]any)
	if !ok || len(none) != 0 {
		t.Fatalf("a project that never opted in must serve an empty apiCapture object, got %#v", get(base)["apiCapture"])
	}

	base.APICapture = capture.Settings{Rules: []capture.Rule{{
		ID: "orders", Method: "GET", Pattern: "https://api.example.com/orders/*", ResponseHeaders: []string{"etag"},
	}}}
	rules, _ := get(base)["apiCapture"].(map[string]any)["rules"].([]any)
	if len(rules) != 1 || rules[0].(map[string]any)["pattern"] != "https://api.example.com/orders/*" {
		t.Fatalf("rules = %#v", rules)
	}
}

func TestSDKConfigFiltersOnlyExposeClientEnforcedRules(t *testing.T) {
	settings := filter.Settings{
		Builtin: map[filter.Reason]filter.Mode{
			filter.ReasonExtension: filter.ModeEnforced, filter.ReasonLocalhost: filter.ModeDryRun, filter.ReasonBot: filter.ModeEnforced,
		},
		Rules: []filter.Rule{
			{ID: "one", Kind: filter.KindRelease, Mode: filter.ModeEnforced, Pattern: "preview-*", Note: "internal"},
			{ID: "two", Kind: filter.KindPageURL, Mode: filter.ModeEnforced, Pattern: "private"},
			{ID: "three", Kind: filter.KindErrorMessage, Mode: filter.ModeDryRun, Pattern: "private"},
		},
	}
	handler := NewSDKConfigHandler(fakeSDKConfigKeys{}, fakeSDKConfigReader{value: metadata.ProjectSDKConfig{Filters: settings.ClientEnforced()}}, zerolog.Nop())
	response := httptest.NewRecorder()
	handler.Get(response, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/sdk/config", nil))
	var payload struct {
		Filters filter.Settings `json:"filters"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	got := payload.Filters
	if len(got.Builtin) != 1 || got.ModeOf(filter.ReasonExtension) != filter.ModeEnforced || len(got.Rules) != 1 || got.Rules[0].Pattern != "preview-*" || got.Rules[0].Note != "" {
		t.Fatalf("unexpected public filters: %+v", got)
	}
	if response.Header().Get("Vary") != "Origin, X-OpenRUM-Key" {
		t.Fatal("config must vary by project key")
	}
}
