package config

import (
	"strings"
	"testing"
)

func baseAuthTestEnv() map[string]string {
	return map[string]string{
		"APP_ENV":         "test",
		"PUBLIC_BASE_URL": "http://localhost:8080",
		"POSTGRES_DSN":    "postgres://localhost/openrum",
		"CLICKHOUSE_DSN":  "clickhouse://localhost/openrum",
		"REDIS_ADDR":      "localhost:6379",
	}
}

func TestLoadAuthDefaultsToUnconfigured(t *testing.T) {
	cfg, err := load(ServiceAPI, mapLookup(baseAuthTestEnv()))
	if err != nil {
		t.Fatalf("load() error = %v", err)
	}
	if cfg.Auth.AllowSignup != nil {
		t.Fatalf("AllowSignup = %v, want nil", *cfg.Auth.AllowSignup)
	}
	if len(cfg.Auth.Providers) != 0 {
		t.Fatalf("Providers = %d, want 0", len(cfg.Auth.Providers))
	}
}

func TestLoadAuthAllowSignupAndProviders(t *testing.T) {
	env := baseAuthTestEnv()
	env["OPENRUM_AUTH_ALLOW_SIGNUP"] = "true"
	env["OPENRUM_AUTH_GOOGLE_CLIENT_ID"] = "google-client"
	env["OPENRUM_AUTH_GOOGLE_CLIENT_SECRET"] = "google-secret"
	env["OPENRUM_AUTH_GOOGLE_LABEL"] = "Company Google"
	env["OPENRUM_AUTH_GITHUB_CLIENT_ID"] = "github-client"
	env["OPENRUM_AUTH_GITHUB_CLIENT_SECRET"] = "github-secret"
	env["OPENRUM_AUTH_LDAP_URL"] = "ldaps://ldap.example.test:636"
	env["OPENRUM_AUTH_LDAP_BASE_DN"] = "dc=example,dc=test"
	env["OPENRUM_AUTH_LDAP_BIND_DN"] = "cn=reader,dc=example,dc=test"
	env["OPENRUM_AUTH_LDAP_BIND_PASSWORD"] = "ldap-secret"
	env["OPENRUM_AUTH_OIDC_ID"] = "okta"
	env["OPENRUM_AUTH_OIDC_LABEL"] = "Okta SSO"
	env["OPENRUM_AUTH_OIDC_ISSUER_URL"] = "https://okta.example.test"
	env["OPENRUM_AUTH_OIDC_CLIENT_ID"] = "okta-client"
	env["OPENRUM_AUTH_OIDC_CLIENT_SECRET"] = "okta-secret"
	env["OPENRUM_AUTH_OIDC_PROVIDERS"] = `[{"id":"keycloak","label":"Keycloak","issuerUrl":"https://kc.example.test/realms/main","clientId":"kc-client","clientSecret":"kc-secret"}]`
	env["OPENRUM_AUTH_FEISHU_APP_ID"] = "cli_feishu_123"
	env["OPENRUM_AUTH_FEISHU_APP_SECRET"] = "feishu-secret"
	env["OPENRUM_AUTH_FEISHU_REGION"] = "lark"
	env["OPENRUM_AUTH_DINGTALK_CLIENT_ID"] = "ding_client_123"
	env["OPENRUM_AUTH_DINGTALK_CLIENT_SECRET"] = "ding-secret"
	env["OPENRUM_AUTH_DINGTALK_LABEL"] = "Company DingTalk"
	env["OPENRUM_AUTH_WECOM_CORP_ID"] = "ww_corp_123"
	env["OPENRUM_AUTH_WECOM_AGENT_ID"] = "1000002"
	env["OPENRUM_AUTH_WECOM_CORP_SECRET"] = "wecom-secret"

	cfg, err := load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatalf("load() error = %v", err)
	}
	if cfg.Auth.AllowSignup == nil || !*cfg.Auth.AllowSignup {
		t.Fatalf("AllowSignup = %v, want true", cfg.Auth.AllowSignup)
	}
	if len(cfg.Auth.Providers) != 8 {
		t.Fatalf("got %d providers, want 8", len(cfg.Auth.Providers))
	}
	byID := map[string]AuthProviderConfig{}
	for _, p := range cfg.Auth.Providers {
		byID[p.ID] = p
	}
	if byID["google"].Label != "Company Google" || byID["google"].Secret != "google-secret" {
		t.Errorf("unexpected google provider: %+v", byID["google"])
	}
	if byID["github"].Label != "GitHub" {
		t.Errorf("unexpected github provider: %+v", byID["github"])
	}
	if byID["ldap"].UserFilter != "(uid={username})" || byID["ldap"].IDAttribute != "entryUUID" {
		t.Errorf("unexpected ldap defaults: %+v", byID["ldap"])
	}
	if byID["okta"].Kind != "oidc" || byID["keycloak"].Kind != "oidc" {
		t.Errorf("unexpected oidc providers: okta=%+v keycloak=%+v", byID["okta"], byID["keycloak"])
	}
	if byID["feishu"].Kind != "feishu" || byID["feishu"].Region != "lark" || byID["feishu"].Label != "Lark" || byID["feishu"].ClientID != "cli_feishu_123" || byID["feishu"].Secret != "feishu-secret" {
		t.Errorf("unexpected feishu provider: %+v", byID["feishu"])
	}
	if byID["dingtalk"].Kind != "dingtalk" || byID["dingtalk"].Label != "Company DingTalk" || byID["dingtalk"].ClientID != "ding_client_123" || byID["dingtalk"].Secret != "ding-secret" {
		t.Errorf("unexpected dingtalk provider: %+v", byID["dingtalk"])
	}
	if byID["wecom"].Kind != "wecom" || byID["wecom"].Label != "WeCom" || byID["wecom"].CorpID != "ww_corp_123" || byID["wecom"].AgentID != "1000002" || byID["wecom"].Secret != "wecom-secret" {
		t.Errorf("unexpected wecom provider: %+v", byID["wecom"])
	}
}

func TestLoadAuthFeishuDefaultsToChinaRegion(t *testing.T) {
	env := baseAuthTestEnv()
	env["OPENRUM_AUTH_FEISHU_APP_ID"] = "cli_china_app"
	env["OPENRUM_AUTH_FEISHU_APP_SECRET"] = "china-secret"
	cfg, err := load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatalf("load() error = %v", err)
	}
	if len(cfg.Auth.Providers) != 1 {
		t.Fatalf("got %d providers, want 1", len(cfg.Auth.Providers))
	}
	p := cfg.Auth.Providers[0]
	if p.ID != "feishu" || p.Kind != "feishu" || p.Region != "feishu" || p.Label != "Feishu" {
		t.Fatalf("unexpected default feishu provider: %+v", p)
	}
}

func TestLoadAuthValidationFailures(t *testing.T) {
	cases := []struct {
		name    string
		mutate  func(map[string]string)
		wantErr string
	}{
		{
			name:    "invalid allow signup",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_ALLOW_SIGNUP"] = "maybe" },
			wantErr: "OPENRUM_AUTH_ALLOW_SIGNUP",
		},
		{
			name:    "google secret without client id",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_GOOGLE_CLIENT_SECRET"] = "sec" },
			wantErr: "OPENRUM_AUTH_GOOGLE_CLIENT_ID",
		},
		{
			name:    "google client id without secret",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_GOOGLE_CLIENT_ID"] = "cid" },
			wantErr: "OPENRUM_AUTH_GOOGLE_CLIENT_SECRET",
		},
		{
			name:    "github secret without client id",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_GITHUB_CLIENT_SECRET"] = "sec" },
			wantErr: "OPENRUM_AUTH_GITHUB_CLIENT_ID",
		},
		{
			name:    "ldap missing required fields",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_LDAP_URL"] = "ldaps://ldap.example.test:636" },
			wantErr: "OPENRUM_AUTH_LDAP_BASE_DN",
		},
		{
			name:    "ldap base dn without url",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_LDAP_BASE_DN"] = "dc=example,dc=test" },
			wantErr: "OPENRUM_AUTH_LDAP_URL",
		},
		{
			name: "oidc http issuer rejected",
			mutate: func(e map[string]string) {
				e["OPENRUM_AUTH_OIDC_ISSUER_URL"] = "http://insecure.example.test"
				e["OPENRUM_AUTH_OIDC_CLIENT_ID"] = "cid"
				e["OPENRUM_AUTH_OIDC_CLIENT_SECRET"] = "sec"
			},
			wantErr: "OPENRUM_AUTH_OIDC_*",
		},
		{
			name: "duplicate oidc provider id",
			mutate: func(e map[string]string) {
				e["OPENRUM_AUTH_OIDC_ID"] = "sso"
				e["OPENRUM_AUTH_OIDC_ISSUER_URL"] = "https://a.example.test"
				e["OPENRUM_AUTH_OIDC_CLIENT_ID"] = "cid"
				e["OPENRUM_AUTH_OIDC_CLIENT_SECRET"] = "sec"
				e["OPENRUM_AUTH_OIDC_PROVIDERS"] = `[{"id":"sso","label":"SSO","issuerUrl":"https://b.example.test","clientId":"cid2","clientSecret":"sec2"}]`
			},
			wantErr: "duplicate deployment auth provider id",
		},
		{
			name:    "feishu app id without secret",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_FEISHU_APP_ID"] = "cli_123" },
			wantErr: "OPENRUM_AUTH_FEISHU_APP_SECRET",
		},
		{
			name:    "feishu secret without app id",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_FEISHU_APP_SECRET"] = "sec" },
			wantErr: "OPENRUM_AUTH_FEISHU_APP_ID",
		},
		{
			name: "feishu invalid region",
			mutate: func(e map[string]string) {
				e["OPENRUM_AUTH_FEISHU_APP_ID"] = "cli_123"
				e["OPENRUM_AUTH_FEISHU_APP_SECRET"] = "sec"
				e["OPENRUM_AUTH_FEISHU_REGION"] = "eu"
			},
			wantErr: "OPENRUM_AUTH_FEISHU_*",
		},
		{
			name:    "dingtalk client id without secret",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_DINGTALK_CLIENT_ID"] = "ding_123" },
			wantErr: "OPENRUM_AUTH_DINGTALK_CLIENT_SECRET",
		},
		{
			name:    "dingtalk secret without client id",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_DINGTALK_CLIENT_SECRET"] = "sec" },
			wantErr: "OPENRUM_AUTH_DINGTALK_CLIENT_ID",
		},
		{
			name:    "wecom corp id missing agent id and secret",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_WECOM_CORP_ID"] = "ww_123" },
			wantErr: "OPENRUM_AUTH_WECOM_AGENT_ID",
		},
		{
			name:    "wecom agent id without corp id",
			mutate:  func(e map[string]string) { e["OPENRUM_AUTH_WECOM_AGENT_ID"] = "1000002" },
			wantErr: "OPENRUM_AUTH_WECOM_CORP_ID",
		},
		{
			name: "wecom non-numeric agent id rejected",
			mutate: func(e map[string]string) {
				e["OPENRUM_AUTH_WECOM_CORP_ID"] = "ww_123"
				e["OPENRUM_AUTH_WECOM_AGENT_ID"] = "abc"
				e["OPENRUM_AUTH_WECOM_CORP_SECRET"] = "sec"
			},
			wantErr: "OPENRUM_AUTH_WECOM_*",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := baseAuthTestEnv()
			tc.mutate(env)
			_, err := load(ServiceAPI, mapLookup(env))
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("load() err = %v, want substring %q", err, tc.wantErr)
			}
		})
	}
}
