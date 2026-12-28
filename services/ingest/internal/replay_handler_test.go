package ingestservice

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/config"
	"openrum/internal/ingest"
	"openrum/internal/metadata"
	"openrum/internal/replay"
)

type fakeReplayAuth struct {
	access metadata.ProjectKeyAccess
	err    error
}

func (f fakeReplayAuth) Authenticate(context.Context, string) (metadata.ProjectKeyAccess, error) {
	return f.access, f.err
}

type fakeReplayLimiter struct {
	allowIP      bool
	allowProject bool
}

func (f fakeReplayLimiter) AllowIP(context.Context, string) bool { return f.allowIP }
func (f fakeReplayLimiter) AllowProject(context.Context, uuid.UUID, ingest.ProjectQuota, string) bool {
	return f.allowProject
}

type fakeReplaySettings struct {
	settings replay.Settings
	err      error
}

func (f fakeReplaySettings) Get(context.Context, uuid.UUID) (replay.Settings, error) {
	return f.settings, f.err
}

type fakeReplayRetention struct {
	policy metadata.ProjectRetentionPolicy
}

func (f fakeReplayRetention) GetRetentionPolicy(context.Context, uuid.UUID, []config.SystemSettingDefinition) (metadata.ProjectRetentionPolicy, error) {
	return f.policy, nil
}

type fakeReplaySegments struct {
	exists     bool
	quotaErr   error
	recordErr  error
	recorded   []metadata.RecordReplaySegmentInput
	insertOnce bool
}

func (f *fakeReplaySegments) SegmentExists(context.Context, uuid.UUID, uuid.UUID, int) (bool, error) {
	return f.exists, nil
}

func (f *fakeReplaySegments) CheckSessionQuota(context.Context, uuid.UUID, uuid.UUID, int) error {
	return f.quotaErr
}

func (f *fakeReplaySegments) RecordSegment(_ context.Context, input metadata.RecordReplaySegmentInput) (metadata.RecordReplaySegmentResult, error) {
	if f.recordErr != nil {
		return metadata.RecordReplaySegmentResult{}, f.recordErr
	}
	f.recorded = append(f.recorded, input)
	return metadata.RecordReplaySegmentResult{Inserted: !f.insertOnce}, nil
}

type fakeReplayObjectStore struct {
	available bool
	putErr    error
	stored    map[string][]byte
	deleted   []string
}

func (f *fakeReplayObjectStore) Available() bool { return f.available }
func (f *fakeReplayObjectStore) Put(_ context.Context, key, _ string, body []byte) error {
	if f.putErr != nil {
		return f.putErr
	}
	if f.stored == nil {
		f.stored = map[string][]byte{}
	}
	f.stored[key] = append([]byte(nil), body...)
	return nil
}
func (f *fakeReplayObjectStore) Open(context.Context, string) (io.ReadCloser, error) {
	return nil, io.EOF
}
func (f *fakeReplayObjectStore) Delete(_ context.Context, key string) error {
	f.deleted = append(f.deleted, key)
	return nil
}
func (f *fakeReplayObjectStore) DeleteAllowed() bool { return true }

type fakeHardStop struct{ stopped bool }

func (f fakeHardStop) HardStop() bool { return f.stopped }

func TestReplayHandlerAcceptsGzipSegmentAndStoresCompressedEvents(t *testing.T) {
	projectID := uuid.New()
	sessionID := uuid.New()
	now := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)

	objects := &fakeReplayObjectStore{available: true}
	segments := &fakeReplaySegments{}
	handler := NewReplayHandler(
		fakeReplayAuth{access: metadata.ProjectKeyAccess{
			Project: metadata.Project{
				ID:             projectID,
				AllowedOrigins: []string{"https://app.example.com"},
				Environment:    "production",
				Environments:   []string{"production"},
			},
		}},
		fakeReplayLimiter{allowIP: true, allowProject: true},
		fakeReplaySettings{settings: replay.Settings{Enabled: true}.Normalize()},
		fakeReplayRetention{policy: metadata.ProjectRetentionPolicy{RawDays: 14, AggregateDays: 90, ReplayDays: 7}},
		nil,
		segments,
		objects,
		zerolog.Nop(),
	)
	handler.now = func() time.Time { return now }

	raw, _ := json.Marshal(replaySegmentRequest{
		SessionID:       sessionID.String(),
		Seq:             0,
		StartedAt:       now.Add(-30 * time.Second).UnixMilli(),
		EndedAt:         now.UnixMilli(),
		Environment:     "production",
		Release:         "1.0.0",
		TriggerKind:     "error",
		PrivacyMode:     "balanced",
		HasFullSnapshot: true,
		Events:          []json.RawMessage{json.RawMessage(`{"type":2,"timestamp":1}`)},
	})
	var gzBuf bytes.Buffer
	gz := gzip.NewWriter(&gzBuf)
	_, _ = gz.Write(raw)
	_ = gz.Close()

	req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/ingest/v1/replay", &gzBuf)
	req.Header.Set("Origin", "https://app.example.com")
	req.Header.Set("X-OpenRUM-Key", "pk_test")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Content-Encoding", "gzip")

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusAccepted {
		t.Fatalf("status = %d, want 202, body=%s", rec.Code, rec.Body.String())
	}
	if len(segments.recorded) != 1 {
		t.Fatalf("recorded segments = %d, want 1", len(segments.recorded))
	}
	if len(objects.stored) != 1 {
		t.Fatalf("stored objects = %d, want 1", len(objects.stored))
	}
	wantExpires := now.Add(7 * 24 * time.Hour)
	if !segments.recorded[0].ExpiresAt.Equal(wantExpires) {
		t.Fatalf("expiresAt = %v, want %v", segments.recorded[0].ExpiresAt, wantExpires)
	}
}

func TestReplayHandlerGuards(t *testing.T) {
	projectID := uuid.New()
	baseAccess := metadata.ProjectKeyAccess{
		Project: metadata.Project{
			ID:             projectID,
			AllowedOrigins: []string{"https://app.example.com"},
			Environment:    "production",
			Environments:   []string{"production"},
		},
	}

	t.Run("hard stop returns empty 202 without touching storage", func(t *testing.T) {
		handler := NewReplayHandler(
			fakeReplayAuth{access: baseAccess},
			fakeReplayLimiter{allowIP: true, allowProject: true},
			fakeReplaySettings{settings: replay.Settings{Enabled: true}.Normalize()},
			nil, nil, &fakeReplaySegments{}, &fakeReplayObjectStore{available: true}, zerolog.Nop(),
			WithReplayStoragePressureGate(fakeHardStop{stopped: true}),
		)
		req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/ingest/v1/replay", bytes.NewReader([]byte(`{}`)))
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusAccepted || rec.Header().Get("X-OpenRUM-Storage-Pressure") != "hard-stop" {
			t.Fatalf("code=%d header=%q", rec.Code, rec.Header().Get("X-OpenRUM-Storage-Pressure"))
		}
	})

	t.Run("unavailable object storage returns 503", func(t *testing.T) {
		handler := NewReplayHandler(
			fakeReplayAuth{access: baseAccess},
			fakeReplayLimiter{allowIP: true, allowProject: true},
			fakeReplaySettings{settings: replay.Settings{Enabled: true}.Normalize()},
			nil, nil, &fakeReplaySegments{}, &fakeReplayObjectStore{available: false}, zerolog.Nop(),
		)
		req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/ingest/v1/replay", bytes.NewReader([]byte(`{}`)))
		req.Header.Set("Origin", "https://app.example.com")
		req.Header.Set("X-OpenRUM-Key", "pk_test")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("code=%d, want 503", rec.Code)
		}
	})

	t.Run("disabled replay returns 202 dropped", func(t *testing.T) {
		handler := NewReplayHandler(
			fakeReplayAuth{access: baseAccess},
			fakeReplayLimiter{allowIP: true, allowProject: true},
			fakeReplaySettings{settings: replay.DefaultSettings()},
			nil, nil, &fakeReplaySegments{}, &fakeReplayObjectStore{available: true}, zerolog.Nop(),
		)
		req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/ingest/v1/replay", bytes.NewReader([]byte(`{}`)))
		req.Header.Set("Origin", "https://app.example.com")
		req.Header.Set("X-OpenRUM-Key", "pk_test")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusAccepted {
			t.Fatalf("code=%d, want 202", rec.Code)
		}
		var body replayAcceptanceResponse
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		if body.Accepted || body.Dropped != "replay_disabled" {
			t.Fatalf("body=%+v", body)
		}
	})
}
