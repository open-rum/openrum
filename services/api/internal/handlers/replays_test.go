package handlers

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

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/replay"
	"openrum/internal/sourcemap"
)

type fakeReplayProjects struct {
	access metadata.ProjectAccess
	err    error
}

func (f fakeReplayProjects) GetForUser(context.Context, uuid.UUID, uuid.UUID) (metadata.ProjectAccess, error) {
	return f.access, f.err
}

type fakeSessionReplayRepo struct {
	record  metadata.SessionReplay
	segment metadata.SessionReplaySegment
	err     error
}

func (f fakeSessionReplayRepo) Get(context.Context, uuid.UUID, uuid.UUID) (metadata.SessionReplay, error) {
	return f.record, f.err
}

func (f fakeSessionReplayRepo) GetSegment(context.Context, uuid.UUID, uuid.UUID, int) (metadata.SessionReplaySegment, error) {
	return f.segment, f.err
}

type fakeReplayStorage struct {
	state sourcemap.StorageState
	data  map[string][]byte
}

func (f fakeReplayStorage) State() sourcemap.StorageState { return f.state }
func (f fakeReplayStorage) Open(_ context.Context, key string) (io.ReadCloser, error) {
	body, ok := f.data[key]
	if !ok {
		return nil, io.EOF
	}
	return io.NopCloser(bytes.NewReader(body)), nil
}

type fakeProjectReplaySettingsStore struct {
	stored  replay.Settings
	updated replay.Settings
}

func (f *fakeProjectReplaySettingsStore) Get(context.Context, uuid.UUID) (replay.Settings, error) {
	return f.stored, nil
}

func (f *fakeProjectReplaySettingsStore) Update(_ context.Context, _, _ uuid.UUID, settings replay.Settings) (replay.Settings, error) {
	f.updated = settings
	f.stored = settings
	return settings, nil
}

func serveAuthenticated(userID uuid.UUID, handler http.HandlerFunc, req *http.Request) *httptest.ResponseRecorder {
	authenticated := httpx.RequireSession(connectionFixtureAuthenticator{principal: auth.Principal{UserID: userID}})
	req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	rec := httptest.NewRecorder()
	authenticated(handler).ServeHTTP(rec, req)
	return rec
}

func TestSessionReplayHandlerSegmentStreamingAndDecompression(t *testing.T) {
	userID := uuid.New()
	projectID := uuid.New()
	sessionID := uuid.New()
	key := "replays/test/000000.json.gz"

	var gzBuf bytes.Buffer
	gz := gzip.NewWriter(&gzBuf)
	_, _ = gz.Write([]byte(`[{"type":2,"timestamp":1000}]`))
	_ = gz.Close()

	handler := NewSessionReplayHandler(
		fakeReplayProjects{access: metadata.ProjectAccess{Role: metadata.RoleMember}},
		fakeSessionReplayRepo{
			segment: metadata.SessionReplaySegment{
				ProjectID: projectID, SessionID: sessionID, Seq: 0, ObjectKey: key,
				StartedAt: time.Now().UTC(), EndedAt: time.Now().UTC(),
			},
		},
		fakeReplayStorage{state: sourcemap.StorageReady, data: map[string][]byte{key: gzBuf.Bytes()}},
		zerolog.Nop(),
	)

	// Gzip-capable browser receives compressed passthrough.
	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/projects/"+projectID.String()+"/sessions/"+sessionID.String()+"/replay/segments/0", nil)
	req.SetPathValue("projectId", projectID.String())
	req.SetPathValue("sessionId", sessionID.String())
	req.SetPathValue("seq", "0")
	req.Header.Set("Accept-Encoding", "gzip, deflate")
	rec := serveAuthenticated(userID, handler.Segment, req)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("gzip passthrough failed: code=%d encoding=%q", rec.Code, rec.Header().Get("Content-Encoding"))
	}

	// Non-gzip client receives decompressed JSON.
	reqPlain := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/projects/"+projectID.String()+"/sessions/"+sessionID.String()+"/replay/segments/0", nil)
	reqPlain.SetPathValue("projectId", projectID.String())
	reqPlain.SetPathValue("sessionId", sessionID.String())
	reqPlain.SetPathValue("seq", "0")
	recPlain := serveAuthenticated(userID, handler.Segment, reqPlain)
	if recPlain.Code != http.StatusOK || recPlain.Header().Get("Content-Encoding") != "" {
		t.Fatalf("plain fallback failed: code=%d encoding=%q", recPlain.Code, recPlain.Header().Get("Content-Encoding"))
	}
	if recPlain.Body.String() != `[{"type":2,"timestamp":1000}]` {
		t.Fatalf("plain body = %q", recPlain.Body.String())
	}
}

func TestProjectReplaySettingsHandlerEnforcesRoleAndValidation(t *testing.T) {
	userID := uuid.New()
	projectID := uuid.New()
	store := &fakeProjectReplaySettingsStore{stored: replay.DefaultSettings()}

	// Member cannot mutate settings.
	memberHandler := NewProjectReplaySettingsHandler(
		fakeReplayProjects{access: metadata.ProjectAccess{Role: metadata.RoleMember}},
		store, nil, nil, fakeReplayStorage{state: sourcemap.StorageReady}, zerolog.Nop(),
	)
	body, _ := json.Marshal(replay.Settings{Enabled: true, PrivacyMode: replay.PrivacyModeStrict})
	req := httptest.NewRequestWithContext(context.Background(), http.MethodPut, "/api/v1/projects/"+projectID.String()+"/replay-settings", bytes.NewReader(body))
	req.SetPathValue("projectId", projectID.String())
	rec := serveAuthenticated(userID, memberHandler.Put, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("member PUT code = %d, want 403", rec.Code)
	}

	// Admin can update settings.
	adminHandler := NewProjectReplaySettingsHandler(
		fakeReplayProjects{access: metadata.ProjectAccess{Role: metadata.RoleAdmin}},
		store, nil, nil, fakeReplayStorage{state: sourcemap.StorageReady}, zerolog.Nop(),
	)
	reqAdmin := httptest.NewRequestWithContext(context.Background(), http.MethodPut, "/api/v1/projects/"+projectID.String()+"/replay-settings", bytes.NewReader(body))
	reqAdmin.SetPathValue("projectId", projectID.String())
	recAdmin := serveAuthenticated(userID, adminHandler.Put, reqAdmin)
	if recAdmin.Code != http.StatusOK {
		t.Fatalf("admin PUT code = %d, want 200, body=%s", recAdmin.Code, recAdmin.Body.String())
	}
	if !store.updated.Enabled || store.updated.PrivacyMode != replay.PrivacyModeStrict {
		t.Fatalf("stored settings = %+v", store.updated)
	}
}
