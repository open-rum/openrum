package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/mailer"
	"openrum/internal/metadata"
)

func TestSafeServerReturnToRejectsExternalAndAuthLoops(t *testing.T) {
	for _, scenario := range []struct{ input, want string }{
		{"/projects/one?from=2026-09-01#events", "/projects/one?from=2026-09-01#events"},
		{"https://evil.example/path", "/"},
		{"//evil.example/path", "/"},
		{"/\\evil.example/path", "/"},
		{"/%2F%2Fevil.example/path", "/"},
		{"/login?returnTo=/projects", "/"},
		{"/awaiting-access", "/"},
	} {
		if got := safeServerReturnTo(scenario.input); got != scenario.want {
			t.Errorf("returnTo %q: got %q, want %q", scenario.input, got, scenario.want)
		}
	}
}

func TestExternalAuthMethodsIncludesDeploymentProvidersWithoutKeyring(t *testing.T) {
	provider := auth.Provider{
		ID:       "google",
		Kind:     "google",
		Label:    "Google Workspace",
		Settings: auth.ProviderSettings{ClientID: "cid"},
		Secret:   "sec",
	}
	if err := auth.ValidateProvider(&provider); err != nil {
		t.Fatal(err)
	}
	store := auth.NewExternalStoreWithDeployment(nil, nil, []auth.Provider{provider})
	baseURL, _ := url.Parse("https://rum.example.test")
	handler := NewExternalAuthHandler(store, nil, nil, nil, nil, baseURL, true, zerolog.Nop())

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/auth/methods", nil)
	rec := httptest.NewRecorder()
	handler.Methods(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	var payload struct {
		Local     bool `json:"local"`
		Providers []struct {
			ID    string `json:"id"`
			Kind  string `json:"kind"`
			Label string `json:"label"`
		} `json:"providers"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.Local || len(payload.Providers) != 1 || payload.Providers[0].ID != "google" || payload.Providers[0].Label != "Google Workspace" {
		t.Fatalf("unexpected methods payload: %+v", payload)
	}
}

func TestExternalAuthMethodsIncludesDeploymentWorkplaceProvidersWithoutSecretLeak(t *testing.T) {
	providers := []auth.Provider{
		{
			ID:       "feishu",
			Kind:     "feishu",
			Label:    "Feishu",
			Settings: auth.ProviderSettings{Region: "feishu", ClientID: "cli_123"},
			Secret:   "feishu-super-secret",
		},
		{
			ID:       "dingtalk",
			Kind:     "dingtalk",
			Label:    "DingTalk",
			Settings: auth.ProviderSettings{ClientID: "ding_123"},
			Secret:   "dingtalk-super-secret",
		},
		{
			ID:       "wecom",
			Kind:     "wecom",
			Label:    "WeCom",
			Settings: auth.ProviderSettings{CorpID: "ww_123", AgentID: "1000002"},
			Secret:   "wecom-super-secret",
		},
	}
	for i := range providers {
		if err := auth.ValidateProvider(&providers[i]); err != nil {
			t.Fatal(err)
		}
	}
	store := auth.NewExternalStoreWithDeployment(nil, nil, providers)
	baseURL, _ := url.Parse("https://rum.example.test")
	handler := NewExternalAuthHandler(store, nil, nil, nil, nil, baseURL, true, zerolog.Nop())

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/auth/methods", nil)
	rec := httptest.NewRecorder()
	handler.Methods(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	for _, leaked := range []string{"feishu-super-secret", "dingtalk-super-secret", "wecom-super-secret"} {
		if strings.Contains(body, leaked) {
			t.Fatalf("Methods response leaked secret %q", leaked)
		}
	}
	var payload struct {
		Local     bool `json:"local"`
		Providers []struct {
			ID    string `json:"id"`
			Kind  string `json:"kind"`
			Label string `json:"label"`
		} `json:"providers"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.Local || len(payload.Providers) != 3 {
		t.Fatalf("unexpected methods payload: %+v", payload)
	}

	// Verify the AdminGet provider list JSON never leaks secrets and marks all three locked.
	adminProviders, err := store.ListProviders(context.Background(), false)
	if err != nil {
		t.Fatalf("ListProviders(false) error = %v", err)
	}
	adminJSON, err := json.Marshal(adminProviders)
	if err != nil {
		t.Fatal(err)
	}
	for _, leaked := range []string{"feishu-super-secret", "dingtalk-super-secret", "wecom-super-secret"} {
		if strings.Contains(string(adminJSON), leaked) {
			t.Fatalf("admin provider JSON leaked secret %q", leaked)
		}
	}
	for _, p := range adminProviders {
		if p.Source != auth.ProviderSourceDeployment || !p.Locked || !p.Configured {
			t.Errorf("provider %s not locked configured deployment: %+v", p.ID, p)
		}
	}
}

type fakeRegistrationStore struct {
	policy metadata.RegistrationPolicy
	setErr error
}

func (f *fakeRegistrationStore) Policy(context.Context) (metadata.RegistrationPolicy, error) {
	return f.policy, nil
}
func (f *fakeRegistrationStore) SetOpen(context.Context, uuid.UUID, bool) error { return f.setErr }
func (f *fakeRegistrationStore) Register(context.Context, metadata.EmailRegistration) (metadata.RegistrationOutcome, error) {
	return metadata.RegistrationNoMail, nil
}
func (f *fakeRegistrationStore) Resend(context.Context, string, []byte) (metadata.RegistrationOutcome, error) {
	return metadata.RegistrationNoMail, nil
}
func (f *fakeRegistrationStore) Verify(context.Context, string) (uuid.UUID, error) {
	return uuid.Nil, nil
}

type fakeRegistrationMailer struct{ configured bool }

func (f fakeRegistrationMailer) Configured(context.Context) (bool, error)   { return f.configured, nil }
func (f fakeRegistrationMailer) Send(context.Context, mailer.Message) error { return nil }

func TestRegistrationHandlerDeploymentOverrideLocksPolicy(t *testing.T) {
	ownerID := uuid.New()
	store := &fakeRegistrationStore{policy: metadata.RegistrationPolicy{Open: false}}
	baseURL, _ := url.Parse("http://openrum.test")
	members := &fakeInstanceMembers{roles: map[uuid.UUID]metadata.InstanceRole{ownerID: metadata.InstanceRoleOwner}}
	handler := NewRegistrationHandler(store, nil, fakeRegistrationMailer{configured: true}, members, nil, baseURL, false, zerolog.Nop())

	open := true
	handler.SetDeploymentOpen(&open)

	router := httpx.NewRouter(zerolog.Nop())
	requireSession := httpx.RequireSession(adminAuthenticator{principals: map[string]auth.Principal{
		"session": {UserID: ownerID, Email: "owner@example.test", AccessStatus: "approved"},
	}})
	router.HandleFunc("GET /api/v1/auth/registration", handler.Status)
	router.Handle("GET /api/v1/admin/registration", requireSession(http.HandlerFunc(handler.AdminGet)))

	// Public status reflects deployment override
	statusRec := httptest.NewRecorder()
	router.ServeHTTP(statusRec, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/auth/registration", nil))
	if statusRec.Code != http.StatusOK {
		t.Fatalf("status = %d", statusRec.Code)
	}
	var pub struct {
		Open  bool `json:"open"`
		Email bool `json:"email"`
	}
	if err := json.Unmarshal(statusRec.Body.Bytes(), &pub); err != nil {
		t.Fatal(err)
	}
	if !pub.Open || !pub.Email {
		t.Fatalf("unexpected public registration status: %+v", pub)
	}

	// AdminGet reports source=deployment, locked=true
	adminRec := performAdminRequest(router, "session", http.MethodGet, "/api/v1/admin/registration", "", false)
	if adminRec.Code != http.StatusOK {
		t.Fatalf("AdminGet status = %d: %s", adminRec.Code, adminRec.Body.String())
	}
	var adminResp struct {
		Open   bool   `json:"open"`
		Source string `json:"source"`
		Locked bool   `json:"locked"`
	}
	if err := json.Unmarshal(adminRec.Body.Bytes(), &adminResp); err != nil {
		t.Fatal(err)
	}
	if !adminResp.Open || adminResp.Source != "deployment" || !adminResp.Locked {
		t.Fatalf("unexpected AdminGet response: %+v", adminResp)
	}

	// Open() helper used by ExternalAuthHandler returns true
	if isOpen, err := handler.Open(context.Background()); err != nil || !isOpen {
		t.Fatalf("Open() = %v, %v; want true, nil", isOpen, err)
	}
}
