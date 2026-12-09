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

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/versioncheck"
)

func TestSystemVersionHidesUpdateFieldsFromMembers(t *testing.T) {
	adminID, memberID := uuid.New(), uuid.New()
	members := &fakeInstanceMembers{roles: map[uuid.UUID]metadata.InstanceRole{
		adminID: metadata.InstanceRoleAdmin,
	}}
	checker := versioncheck.New(false, "v0.1.2", nil).WithDocsURL("https://docs.example.com/docs").WithDeployment("compose")
	handler := NewSystemVersionHandler(members, checker)
	router := httpx.NewRouter(zerolog.Nop())
	router.HandleFunc("GET /api/v1/system/version/current", handler.Current)
	router.Handle("GET /api/v1/system/version", httpx.RequireSession(adminAuthenticator{principals: map[string]auth.Principal{
		"admin":  {UserID: adminID},
		"member": {UserID: memberID},
	}})(http.HandlerFunc(handler.Get)))

	publicRequest := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/system/version/current", nil)
	publicRecorder := httptest.NewRecorder()
	router.ServeHTTP(publicRecorder, publicRequest)
	var publicBody map[string]any
	if publicRecorder.Code != http.StatusOK || json.Unmarshal(publicRecorder.Body.Bytes(), &publicBody) != nil ||
		len(publicBody) != 2 || publicBody["currentVersion"] != "v0.1.2" || publicBody["deployment"] != "compose" {
		t.Fatalf("public version = %d %s", publicRecorder.Code, publicRecorder.Body.String())
	}

	memberRequest := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/system/version", nil)
	memberRequest.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "member"})
	memberRecorder := httptest.NewRecorder()
	router.ServeHTTP(memberRecorder, memberRequest)
	if memberRecorder.Code != http.StatusOK {
		t.Fatalf("member status=%d", memberRecorder.Code)
	}
	var memberBody map[string]any
	if err := json.Unmarshal(memberRecorder.Body.Bytes(), &memberBody); err != nil {
		t.Fatal(err)
	}
	if memberBody["currentVersion"] != "v0.1.2" || memberBody["checkEnabled"] != false || memberBody["docsUrl"] != "https://docs.example.com/docs" {
		t.Fatalf("member body=%v", memberBody)
	}
	for _, key := range []string{"latestVersion", "updateAvailable", "releaseUrl", "checkStatus", "deployment"} {
		if _, exists := memberBody[key]; exists {
			t.Fatalf("member response leaked %s: %v", key, memberBody)
		}
	}

	adminRequest := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/system/version", nil)
	adminRequest.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "admin"})
	adminRecorder := httptest.NewRecorder()
	router.ServeHTTP(adminRecorder, adminRequest)
	if adminRecorder.Code != http.StatusOK {
		t.Fatalf("admin status=%d", adminRecorder.Code)
	}
	var adminBody map[string]any
	if err := json.Unmarshal(adminRecorder.Body.Bytes(), &adminBody); err != nil {
		t.Fatal(err)
	}
	if adminBody["checkStatus"] != "disabled" || adminBody["updateAvailable"] != false ||
		adminBody["docsUrl"] != "https://docs.example.com/docs" || adminBody["deployment"] != "compose" {
		t.Fatalf("admin body=%v", adminBody)
	}
}

func TestAdminOverviewIncludesUpdatePayload(t *testing.T) {
	adminID := uuid.New()
	members := &fakeInstanceMembers{roles: map[uuid.UUID]metadata.InstanceRole{
		adminID: metadata.InstanceRoleOwner,
	}}
	published := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC).Format(time.RFC3339)
	source := fixedAdminOverviewSource{response: adminOverviewResponse{
		Version: "v0.1.2", Environment: "test", DeploymentMode: "standalone",
		StartedAt: time.Now().UTC().Format(timeFormat),
		Update: &adminUpdateResponse{
			LatestVersion: "v0.1.3", UpdateAvailable: true,
			ReleaseURL:   "https://github.com/open-rum/openrum/releases/tag/v0.1.3",
			PublishedAt:  &published,
			CheckStatus:  "ok",
			CheckEnabled: true,
		},
	}}
	router := httpx.NewRouter(zerolog.Nop())
	handler := NewAdminOverviewHandler(members, source, zerolog.Nop())
	router.Handle("GET /api/v1/admin/overview", httpx.RequireSession(adminAuthenticator{principals: map[string]auth.Principal{
		"admin": {UserID: adminID},
	}})(http.HandlerFunc(handler.Get)))

	request := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/admin/overview", nil)
	request.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "admin"})
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body.String())
	}
	var body adminOverviewResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Update == nil || !body.Update.UpdateAvailable || body.Update.LatestVersion != "v0.1.3" {
		t.Fatalf("update=%+v", body.Update)
	}
}

func TestSystemVersionCurrentOmitsUnknownDeployment(t *testing.T) {
	handler := NewSystemVersionHandler(&fakeInstanceMembers{}, versioncheck.New(false, "v0.3.2", nil).WithDeployment("swarm"))
	recorder := httptest.NewRecorder()
	handler.Current(recorder, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/system/version/current", nil))
	var body map[string]any
	if recorder.Code != http.StatusOK || json.Unmarshal(recorder.Body.Bytes(), &body) != nil {
		t.Fatalf("current version = %d %s", recorder.Code, recorder.Body.String())
	}
	if _, exists := body["deployment"]; exists || body["currentVersion"] != "v0.3.2" {
		t.Fatalf("body=%v", body)
	}
}
