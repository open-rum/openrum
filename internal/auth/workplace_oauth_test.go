package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"testing"
)

func TestWorkplaceAuthorizationURLs(t *testing.T) {
	const callback = "https://rum.example.test/api/v1/auth/providers/company/callback"
	for _, tc := range []struct {
		name, kind, region, endpoint string
		inWeCom                      bool
		want                         url.Values
		fragment                     string
	}{
		{"Feishu", "feishu", "feishu", "https://accounts.feishu.cn/open-apis/authen/v1/authorize", false,
			url.Values{"client_id": {"client-123"}, "response_type": {"code"}, "code_challenge": {PKCEChallenge("verifier")}, "code_challenge_method": {"S256"}}, ""},
		{"Lark", "feishu", "lark", "https://accounts.larksuite.com/open-apis/authen/v1/authorize", false,
			url.Values{"client_id": {"client-123"}, "response_type": {"code"}, "code_challenge": {PKCEChallenge("verifier")}, "code_challenge_method": {"S256"}}, ""},
		{"DingTalk", "dingtalk", "", "https://login.dingtalk.com/oauth2/auth", false,
			url.Values{"client_id": {"client-123"}, "response_type": {"code"}, "scope": {"openid"}, "prompt": {"consent"}}, ""},
		{"WeCom QR", "wecom", "", "https://login.work.weixin.qq.com/wwlogin/sso/login", false,
			url.Values{"appid": {"wx123"}, "agentid": {"1000003"}, "login_type": {"CorpApp"}}, ""},
		{"WeCom browser", "wecom", "", "https://open.weixin.qq.com/connect/oauth2/authorize", true,
			url.Values{"appid": {"wx123"}, "agentid": {"1000003"}, "response_type": {"code"}, "scope": {"snsapi_base"}}, "wechat_redirect"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := Provider{ID: "company", Kind: tc.kind, Label: tc.name, Secret: "secret", Settings: ProviderSettings{
				Region: tc.region, ClientID: " client-123 ", CorpID: " wx123 ", AgentID: " 1000003 ",
			}}
			if err := ValidateProvider(&p); err != nil {
				t.Fatal(err)
			}
			raw, err := OAuthAuthorizationURL(t.Context(), p, callback, "state", "nonce", "verifier", tc.inWeCom)
			if err != nil {
				t.Fatal(err)
			}
			u, err := url.Parse(raw)
			if err != nil {
				t.Fatal(err)
			}
			tc.want.Set("state", "state")
			tc.want.Set("redirect_uri", callback)
			if u.Scheme+"://"+u.Host+u.Path != tc.endpoint || u.Fragment != tc.fragment || !reflect.DeepEqual(u.Query(), tc.want) {
				t.Fatalf("authorization URL = %s, want %s with %v and fragment %q", raw, tc.endpoint, tc.want, tc.fragment)
			}
		})
	}
}

func TestWorkplaceProviderValidation(t *testing.T) {
	for _, tc := range []struct {
		kind     string
		settings ProviderSettings
	}{
		{"feishu", ProviderSettings{ClientID: "cli_123"}},
		{"feishu", ProviderSettings{ClientID: "cli_123", Region: "https://other.example.test"}},
		{"dingtalk", ProviderSettings{}},
		{"dingtalk", ProviderSettings{ClientID: "id", IssuerURL: "https://other.example.test"}},
		{"wecom", ProviderSettings{CorpID: "wx123"}},
		{"wecom", ProviderSettings{CorpID: "wx123", AgentID: "0"}},
		{"wecom", ProviderSettings{CorpID: "wx123", AgentID: "1&corpsecret=bogus"}},
		{"wecom", ProviderSettings{AgentID: "1000002"}},
	} {
		p := Provider{ID: "company", Kind: tc.kind, Label: "Company", Settings: tc.settings}
		if err := ValidateProvider(&p); !errors.Is(err, ErrProviderUnavailable) {
			t.Errorf("accepted invalid settings for %s: %+v", tc.kind, tc.settings)
		}
	}
}

type workplaceTestTransport func(*http.Request) (*http.Response, error)

func (send workplaceTestTransport) RoundTrip(r *http.Request) (*http.Response, error) { return send(r) }

func mockWorkplaceAPI(t *testing.T, handler http.HandlerFunc) {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	address, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	client := *workplaceHTTPClient
	client.Transport = workplaceTestTransport(func(request *http.Request) (*http.Response, error) {
		local := request.Clone(request.Context())
		local.URL.Scheme, local.URL.Host = address.Scheme, address.Host
		return http.DefaultTransport.RoundTrip(local)
	})
	original := workplaceHTTPClient
	workplaceHTTPClient = &client
	t.Cleanup(func() { workplaceHTTPClient = original })
}

func TestWorkplaceOAuthExchange(t *testing.T) {
	const callback = "https://rum.example.test/callback"
	for _, tc := range []struct {
		name, kind, region, host, subject, email                      string
		tokenPath, tokenResponse, infoPath, infoResponse, tokenHeader string
		tokenFields                                                   map[string]string
	}{
		{"Feishu", "feishu", "feishu", "open.feishu.cn", "union:u1", "work@example.test",
			"/open-apis/authen/v2/oauth/token", `{"code":0,"access_token":"user-token"}`,
			"/open-apis/authen/v1/user_info", `{"code":0,"data":{"union_id":"u1","open_id":"o1","enterprise_email":"work@example.test","email":"personal@example.test","name":"Employee","avatar_url":"https://img.example.test/avatar"}}`,
			"Authorization", map[string]string{"client_id": "client", "client_secret": "private", "grant_type": "authorization_code", "code": "one+code", "redirect_uri": callback, "code_verifier": "verifier"}},
		{"Lark no email", "feishu", "lark", "open.larksuite.com", "open:o1", "",
			"/open-apis/authen/v2/oauth/token", `{"code":0,"access_token":"user-token"}`,
			"/open-apis/authen/v1/user_info", `{"code":0,"data":{"open_id":"o1","name":"Employee","avatar_url":"https://img.example.test/avatar"}}`,
			"Authorization", map[string]string{"client_id": "client", "client_secret": "private", "grant_type": "authorization_code", "code": "one+code", "redirect_uri": callback, "code_verifier": "verifier"}},
		{"DingTalk no email", "dingtalk", "", "api.dingtalk.com", "ding-union", "",
			"/v1.0/oauth2/userAccessToken", `{"accessToken":"user-token","expireIn":7200}`,
			"/v1.0/contact/users/me", `{"unionId":"ding-union","nick":"Employee","avatarUrl":"https://img.example.test/avatar"}`,
			"x-acs-dingtalk-access-token", map[string]string{"clientId": "client", "clientSecret": "private", "grantType": "authorization_code", "code": "one+code"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mockWorkplaceAPI(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Host != tc.host {
					t.Errorf("unexpected upstream %s", r.Host)
				}
				switch r.URL.Path {
				case tc.tokenPath:
					var got map[string]string
					if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" ||
						json.NewDecoder(r.Body).Decode(&got) != nil || !reflect.DeepEqual(got, tc.tokenFields) {
						t.Errorf("invalid token request: method=%s payload=%v", r.Method, got)
					}
					_, _ = fmt.Fprint(w, tc.tokenResponse)
				case tc.infoPath:
					want := "user-token"
					if tc.tokenHeader == "Authorization" {
						want = "Bearer " + want
					}
					if r.Method != http.MethodGet || r.Header.Get(tc.tokenHeader) != want {
						t.Errorf("invalid profile request: method=%s headers=%v", r.Method, r.Header)
					}
					_, _ = fmt.Fprint(w, tc.infoResponse)
				default:
					http.NotFound(w, r)
				}
			})
			p := Provider{Kind: tc.kind, Secret: "private", Settings: ProviderSettings{Region: tc.region, ClientID: "client"}}
			identity, err := ExchangeOAuthIdentity(t.Context(), p, callback, "one+code", "nonce", "verifier")
			want := ProviderIdentity{Subject: tc.subject, Email: tc.email, Name: "Employee", AvatarURL: "https://img.example.test/avatar"}
			if err != nil || identity != want {
				t.Fatalf("identity=%+v, err=%v, want %+v", identity, err, want)
			}
		})
	}
}

func TestWeComIdentityExchange(t *testing.T) {
	for _, tc := range []struct {
		name, info, converted, profile, email string
		wantError                             bool
	}{
		{"direct member", `{"errcode":0,"userid":"ALICE"}`, "", `{"errcode":0,"biz_mail":"corp@example.test","email":"personal@example.test","name":"Alice","avatar":"https://img.example.test/avatar"}`, "corp@example.test", false},
		{"member with OpenID and no email", `{"errcode":0,"openid":"open-id"}`, `{"errcode":0,"userid":"ALICE"}`, `{"errcode":0,"name":"Alice","avatar":"https://img.example.test/avatar"}`, "", false},
		{"visitor", `{"errcode":0,"openid":"open-id"}`, `{"errcode":40003}`, "", "", true},
		{"expired code", `{"errcode":40029}`, "", "", "", true},
		{"profile failure", `{"errcode":0,"userid":"ALICE"}`, "", `{"errcode":48002}`, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mockWorkplaceAPI(t, func(w http.ResponseWriter, r *http.Request) {
				q := r.URL.Query()
				if r.Host != "qyapi.weixin.qq.com" {
					t.Errorf("unexpected upstream %s", r.Host)
				}
				if r.URL.Path != "/cgi-bin/gettoken" && q.Get("access_token") != "corp+token" {
					t.Errorf("missing corporate access token")
				}
				switch r.URL.Path {
				case "/cgi-bin/gettoken":
					if q.Get("corpid") != "wx123" || q.Get("corpsecret") != "secret&query" {
						t.Error("invalid corp token request")
					}
					_, _ = fmt.Fprint(w, `{"errcode":0,"access_token":"corp+token"}`)
				case "/cgi-bin/auth/getuserinfo":
					if q.Get("code") != "one+code" {
						t.Error("missing authorization code")
					}
					_, _ = fmt.Fprint(w, tc.info)
				case "/cgi-bin/user/convert_to_userid":
					var payload map[string]string
					if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&payload) != nil || payload["openid"] != "open-id" {
						t.Error("invalid member lookup")
					}
					_, _ = fmt.Fprint(w, tc.converted)
				case "/cgi-bin/user/get":
					if q.Get("userid") != "ALICE" || tc.profile == "" {
						t.Error("unexpected profile lookup")
					}
					_, _ = fmt.Fprint(w, tc.profile)
				default:
					http.NotFound(w, r)
				}
			})
			p := Provider{Kind: "wecom", Secret: "secret&query", Settings: ProviderSettings{CorpID: "wx123"}}
			identity, err := ExchangeOAuthIdentity(t.Context(), p, "", "one+code", "", "")
			if tc.wantError {
				if !errors.Is(err, ErrProviderUnavailable) {
					t.Fatalf("expected provider error, got %+v %v", identity, err)
				}
				return
			}
			want := ProviderIdentity{Subject: "wx123/alice", Email: tc.email, Name: "Alice", AvatarURL: "https://img.example.test/avatar"}
			if err != nil || identity != want {
				t.Fatalf("identity=%+v err=%v want=%+v", identity, err, want)
			}
		})
	}
}

func TestWorkplaceOAuthRejectsUpstreamErrorsAndRedirects(t *testing.T) {
	for _, kind := range []string{"feishu", "dingtalk", "wecom"} {
		t.Run(kind, func(t *testing.T) {
			mockWorkplaceAPI(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/unexpected" {
					t.Error("followed an upstream redirect")
				}
				w.Header().Set("Location", "/unexpected")
				w.WriteHeader(http.StatusTemporaryRedirect)
				_, _ = fmt.Fprint(w, "private")
			})
			p := Provider{Kind: kind, Secret: "private", Settings: ProviderSettings{Region: "feishu", ClientID: "client", CorpID: "wx123"}}
			_, err := ExchangeOAuthIdentity(context.Background(), p, "", "one-code", "", "")
			if !errors.Is(err, ErrProviderUnavailable) || strings.Contains(err.Error(), "private") {
				t.Fatalf("unexpected exchange error: %v", err)
			}
		})
	}
}
