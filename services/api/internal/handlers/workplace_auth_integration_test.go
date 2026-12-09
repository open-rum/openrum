//go:build integration

package handlers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	openrumcrypto "openrum/internal/crypto"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/migrate"
	"openrum/migrations"
)

type workplaceRegistrationPolicy bool

func (policy workplaceRegistrationPolicy) Open(context.Context) (bool, error) {
	return bool(policy), nil
}

type workplaceCallbackTransport func(*http.Request) (*http.Response, error)

func (send workplaceCallbackTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return send(r)
}

func TestWorkplaceOAuthCallbackAndConfiguration(t *testing.T) {
	db := openControlPlaneTestDatabase(t)
	redisAddress := os.Getenv("TEST_REDIS_ADDR")
	if redisAddress == "" {
		t.Skip("TEST_REDIS_ADDR is not set")
	}
	client := redis.NewClient(&redis.Options{Addr: redisAddress, DB: 15})
	t.Cleanup(func() { _ = client.Close() })
	ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
	defer cancel()
	if err := client.Ping(ctx).Err(); err != nil {
		t.Fatal(err)
	}
	if err := migrate.PostgresUp(ctx, db, migrations.Files); err != nil {
		t.Fatal(err)
	}
	owner := uuid.New()
	if _, err := db.ExecContext(ctx, "INSERT INTO users(id,email,display_name,password_hash) VALUES($1,$2,'Owner','hash')",
		owner, owner.String()+"@example.test"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.ExecContext(context.Background(), "DELETE FROM users WHERE id=$1", owner) })
	if _, err := db.ExecContext(ctx, "INSERT INTO instance_members(user_id,role) VALUES($1,'instance_owner')", owner); err != nil {
		t.Fatal(err)
	}
	sessions := auth.NewSessionManager(db)
	ownerSession, err := sessions.Rotate(ctx, owner, "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, "UPDATE sessions SET elevated_at=now() WHERE user_id=$1", owner); err != nil {
		t.Fatal(err)
	}
	key := openrumcrypto.Key{ID: "test", Material: bytes.Repeat([]byte{0x42}, 32)}
	keyring, err := openrumcrypto.NewKeyring(key.ID, key)
	if err != nil {
		t.Fatal(err)
	}
	const origin = "https://openrum.test"
	const secret = "workplace-config-secret"
	baseURL, _ := url.Parse(origin)
	store := auth.NewExternalStore(db, keyring)
	handler := NewExternalAuthHandler(store, sessions, client, nil, metadata.NewInstanceMemberRepository(db), baseURL, true, zerolog.Nop())
	router := http.NewServeMux()
	withOwner := httpx.RequireSession(sessions)
	router.Handle("GET /api/v1/admin/authentication", withOwner(http.HandlerFunc(handler.AdminGet)))
	router.Handle("PUT /api/v1/admin/authentication/providers/{providerId}", withOwner(http.HandlerFunc(handler.AdminPut)))
	router.Handle("POST /api/v1/admin/authentication/providers/{providerId}/test", withOwner(http.HandlerFunc(handler.AdminTest)))
	router.HandleFunc("POST /api/v1/auth/providers/{providerId}/start", handler.StartLogin)
	router.HandleFunc("GET /api/v1/auth/providers/{providerId}/callback", handler.Callback)
	ownerCookie := &http.Cookie{Name: auth.SessionCookieName, Value: ownerSession.Token}

	for i, tc := range []struct {
		kind, host, codeParam string
		settings              auth.ProviderSettings
	}{
		{"feishu", "open.larksuite.com", "code", auth.ProviderSettings{ClientID: "cli_123", Region: "lark"}},
		{"dingtalk", "api.dingtalk.com", "authCode", auth.ProviderSettings{ClientID: "ding_123"}},
		{"wecom", "qyapi.weixin.qq.com", "code", auth.ProviderSettings{CorpID: "wx123", AgentID: "1000003"}},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			open := i != 0
			handler.EnableRegistration(workplaceRegistrationPolicy(open))
			id := "test-" + tc.kind + "-" + uuid.NewString()[:8]
			email := id + "@example.test"
			ip := fmt.Sprintf("198.51.100.%d", i+100)
			t.Cleanup(func() {
				cleanup := context.Background()
				_, _ = db.ExecContext(cleanup, "DELETE FROM users WHERE email=$1", email)
				_, _ = db.ExecContext(cleanup, "DELETE FROM auth_providers WHERE id=$1", id)
				_, _ = db.ExecContext(cleanup, "DELETE FROM instance_secrets WHERE name=$1", "auth-provider:"+id)
				_ = client.Del(cleanup, fmt.Sprintf("openrum:oauth:start:%x", sha256.Sum256([]byte(ip)))).Err()
			})
			var calls atomic.Int32
			var noEmail atomic.Bool
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				if r.Host != tc.host {
					t.Errorf("unexpected upstream %s", r.Host)
				}
				address := email
				if noEmail.Load() {
					address = ""
				}
				switch r.URL.Path {
				case "/open-apis/authen/v2/oauth/token":
					_, _ = fmt.Fprint(w, `{"code":0,"access_token":"token"}`)
				case "/open-apis/authen/v1/user_info":
					_, _ = fmt.Fprintf(w, `{"code":0,"data":{"union_id":"stable","name":"Employee","email":%q}}`, address)
				case "/v1.0/oauth2/userAccessToken":
					var payload map[string]string
					if json.NewDecoder(r.Body).Decode(&payload) != nil || payload["code"] != "one-time-code" {
						t.Error("DingTalk callback did not exchange authCode")
					}
					_, _ = fmt.Fprint(w, `{"accessToken":"token"}`)
				case "/v1.0/contact/users/me":
					_, _ = fmt.Fprintf(w, `{"unionId":"stable","nick":"Employee","email":%q}`, address)
				case "/cgi-bin/gettoken":
					_, _ = fmt.Fprint(w, `{"errcode":0,"access_token":"token"}`)
				case "/cgi-bin/auth/getuserinfo":
					_, _ = fmt.Fprint(w, `{"errcode":0,"userid":"stable"}`)
				case "/cgi-bin/user/get":
					_, _ = fmt.Fprintf(w, `{"errcode":0,"name":"Employee","biz_mail":%q}`, address)
				default:
					http.NotFound(w, r)
				}
			}))
			t.Cleanup(upstream.Close)
			address, _ := url.Parse(upstream.URL)
			transport := http.DefaultTransport
			http.DefaultTransport = workplaceCallbackTransport(func(r *http.Request) (*http.Response, error) {
				if r.URL.Host != tc.host {
					return nil, fmt.Errorf("unexpected OAuth host %s", r.URL.Host)
				}
				local := r.Clone(r.Context())
				local.URL.Scheme, local.URL.Host = address.Scheme, address.Host
				return transport.RoundTrip(local)
			})
			t.Cleanup(func() { http.DefaultTransport = transport })

			request := func(method, path string, body []byte, cookies ...*http.Cookie) *httptest.ResponseRecorder {
				t.Helper()
				r := httptest.NewRequestWithContext(ctx, method, path, bytes.NewReader(body))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Origin", origin)
				r.Header.Set("User-Agent", "test wxwork/4.1")
				r.RemoteAddr = ip + ":49152"
				for _, cookie := range cookies {
					r.AddCookie(cookie)
				}
				w := httptest.NewRecorder()
				router.ServeHTTP(w, r)
				return w
			}
			adminPath := "/api/v1/admin/authentication/providers/" + id
			loginPath := "/api/v1/auth/providers/" + id
			save := func(settings auth.ProviderSettings, enabled bool, suppliedSecret string) *httptest.ResponseRecorder {
				t.Helper()
				payload, err := json.Marshal(map[string]any{
					"kind": tc.kind, "label": tc.kind, "settings": settings, "enabled": enabled, "secret": suppliedSecret,
				})
				if err != nil {
					t.Fatal(err)
				}
				return request(http.MethodPut, adminPath, payload, ownerCookie)
			}
			w := save(auth.ProviderSettings{}, true, secret)
			assertStatus(t, w, http.StatusBadRequest)
			if !strings.Contains(w.Body.String(), "VALIDATION_ERROR") || strings.Contains(w.Body.String(), secret) {
				t.Fatal("invalid configuration returned an unexpected error")
			}
			assertStatus(t, save(tc.settings, false, secret), http.StatusNoContent)
			var encrypted []byte
			if err := db.QueryRowContext(ctx, "SELECT encrypted_value FROM instance_secrets WHERE name=$1", "auth-provider:"+id).Scan(&encrypted); err != nil ||
				bytes.Contains(encrypted, []byte(secret)) || len(encrypted) <= len(secret) {
				t.Fatalf("secret was not encrypted: %v", err)
			}
			w = request(http.MethodGet, "/api/v1/admin/authentication", nil, ownerCookie)
			assertStatus(t, w, http.StatusOK)
			var configuration struct {
				PublicBaseURL string          `json:"publicBaseUrl"`
				Providers     []auth.Provider `json:"providers"`
			}
			decodeResponse(t, w, &configuration)
			if strings.Contains(w.Body.String(), secret) || configuration.PublicBaseURL != origin {
				t.Fatal("admin response exposed the secret or reported the wrong public URL")
			}
			configured := false
			for _, p := range configuration.Providers {
				if p.ID == id {
					configured = p.Configured && !p.Enabled && p.Settings == tc.settings
				}
			}
			if !configured {
				t.Fatal("saved provider missing from admin configuration")
			}
			assertStatus(t, request(http.MethodPost, loginPath+"/start", []byte(`{}`)), http.StatusNotFound)

			start := func(w *httptest.ResponseRecorder) (string, *http.Cookie) {
				t.Helper()
				assertStatus(t, w, http.StatusOK)
				var result struct{ AuthorizationURL string }
				decodeResponse(t, w, &result)
				u, err := url.Parse(result.AuthorizationURL)
				cookies := w.Result().Cookies()
				if err != nil || len(cookies) != 1 || !cookies[0].HttpOnly || !cookies[0].Secure ||
					u.Query().Get("redirect_uri") != origin+loginPath+"/callback" {
					t.Fatalf("invalid OAuth start, status=%d", w.Code)
				}
				if tc.kind == "wecom" && (u.Host != "open.weixin.qq.com" || u.Query().Get("scope") != "snsapi_base") {
					t.Fatalf("WeCom browser was sent to %s", u)
				}
				state := u.Query().Get("state")
				if len(state) != 64 {
					t.Fatalf("unexpected state length %d", len(state))
				}
				return state, cookies[0]
			}
			callback := func(state string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
				values := url.Values{"state": {state}, tc.codeParam: {"one-time-code"}}
				return request(http.MethodGet, loginPath+"/callback?"+values.Encode(), nil, cookies...)
			}
			state, binding := start(request(http.MethodPost, adminPath+"/test", nil, ownerCookie))
			w = callback(state, binding, ownerCookie)
			assertStatus(t, w, http.StatusSeeOther)
			if w.Header().Get("Location") != "/settings/instance/authentication?test=success" {
				t.Fatalf("test callback redirected to %s", w.Header().Get("Location"))
			}
			var count int
			if err := db.QueryRowContext(ctx, "SELECT count(*) FROM auth_identities WHERE provider_id=$1", id).Scan(&count); err != nil || count != 0 {
				t.Fatalf("connection test saved an identity: count=%d err=%v", count, err)
			}
			changed := tc.settings
			if tc.kind == "wecom" {
				changed.AgentID = "1000005"
			} else if tc.kind == "feishu" {
				changed.Region = "feishu"
			} else {
				changed.ClientID = "different-app"
			}
			assertStatus(t, save(changed, false, ""), http.StatusConflict)
			assertStatus(t, save(tc.settings, true, ""), http.StatusNoContent)

			startLogin := func(target string) (string, *http.Cookie) {
				return start(request(http.MethodPost, loginPath+"/start", []byte(`{"returnTo":"`+target+`"}`)))
			}
			state, binding = startLogin("/projects/example")
			before := calls.Load()
			w = callback(strings.Repeat("0", 64), binding)
			if w.Header().Get("Location") != "/login?error=expired" || calls.Load() != before {
				t.Fatal("mismatched OAuth state reached the upstream provider")
			}
			noEmail.Store(true)
			w = callback(state, binding)
			if w.Header().Get("Location") != "/register/complete" {
				t.Fatalf("missing email redirected to %s", w.Header().Get("Location"))
			}
			for _, cookie := range w.Result().Cookies() {
				if cookie.Name == profileCookieName {
					t.Cleanup(func() { _ = client.Del(context.Background(), "openrum:oauth:profile:"+cookie.Value).Err() })
				}
			}
			w = callback(state, binding)
			if w.Header().Get("Location") != "/login?error=expired" {
				t.Fatal("OAuth state was replayable")
			}
			verifyLogin := func(target string) uuid.UUID {
				t.Helper()
				state, binding := startLogin(target)
				w := callback(state, binding)
				assertStatus(t, w, http.StatusSeeOther)
				want, wantStatus := target, "approved"
				if !open {
					wantStatus = "pending"
					if target == "/projects/example" {
						want = "/awaiting-access?returnTo=%2Fprojects%2Fexample"
					}
				}
				if w.Header().Get("Location") != want {
					t.Fatalf("login redirected to %s, want %s", w.Header().Get("Location"), want)
				}
				for _, cookie := range w.Result().Cookies() {
					if cookie.Name == auth.SessionCookieName {
						user, err := sessions.Authenticate(ctx, cookie.Value)
						if err != nil || user.Email != email || user.AccessStatus != wantStatus {
							t.Fatalf("invalid session: user=%+v err=%v", user, err)
						}
						return user.UserID
					}
				}
				t.Fatal("login did not set a session cookie")
				return uuid.Nil
			}
			noEmail.Store(false)
			firstUser := verifyLogin("/invite/ori_fixture")
			noEmail.Store(true)
			if returningUser := verifyLogin("/projects/example"); returningUser != firstUser {
				t.Fatal("a returning provider identity did not reuse its account")
			}
			if err := db.QueryRowContext(ctx, "SELECT count(*) FROM auth_identities WHERE provider_id=$1 AND user_id=$2", id, firstUser).Scan(&count); err != nil || count != 1 {
				t.Fatalf("expected one saved identity: count=%d err=%v", count, err)
			}
		})
	}
}
