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

	cfg, err := load(ServiceAPI, mapLookup(env))
	if err != nil {
		t.Fatalf("load() error = %v", err)
	}
	if cfg.Auth.AllowSignup == nil || !*cfg.Auth.AllowSignup {
		t.Fatalf("AllowSignup = %v, want true", cfg.Auth.AllowSignup)
	}
	if len(cfg.Auth.Providers) != 5 {
		t.Fatalf("got %d providers, want 5", len(cfg.Auth.Providers))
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
