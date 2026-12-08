package config

import (
	"crypto/x509"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/go-ldap/ldap/v3"
)

// AuthConfig holds optional deployment-managed authentication settings.
// Any setting configured here overrides Console-managed settings and locks
// that item read-only in the Console.
type AuthConfig struct {
	AllowSignup *bool
	Providers   []AuthProviderConfig
}

type AuthProviderConfig struct {
	ID             string
	Kind           string
	Label          string
	ClientID       string
	IssuerURL      string
	Region         string
	CorpID         string
	AgentID        string
	LDAPURL        string
	BaseDN         string
	BindDN         string
	UserFilter     string
	IDAttribute    string
	EmailAttribute string
	NameAttribute  string
	CACertificate  string
	Secret         string
}

type oidcProviderEnv struct {
	ID           string `json:"id"`
	Label        string `json:"label"`
	IssuerURL    string `json:"issuerUrl"`
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
}

var (
	authProviderIDPattern        = regexp.MustCompile(`^[a-z][a-z0-9-]{0,39}$`)
	authLDAPAttrPattern          = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9-]*$`)
	authWorkplaceClientIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,256}$`)
	authWeComAgentIDPattern      = regexp.MustCompile(`^[1-9][0-9]{0,18}$`)
)

func loadAuth(values func(string) string) (AuthConfig, error) {
	var result AuthConfig

	if raw := values("OPENRUM_AUTH_ALLOW_SIGNUP"); raw != "" {
		allowed, err := strconv.ParseBool(raw)
		if err != nil {
			return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_ALLOW_SIGNUP must be true or false")
		}
		result.AllowSignup = &allowed
	}

	seen := make(map[string]struct{})
	addProvider := func(provider AuthProviderConfig, envHint string) error {
		if err := validateAuthProviderConfig(&provider); err != nil {
			return fmt.Errorf("%s configuration is invalid: %w", envHint, err)
		}
		if _, dup := seen[provider.ID]; dup {
			return fmt.Errorf("duplicate deployment auth provider id %q", provider.ID)
		}
		seen[provider.ID] = struct{}{}
		result.Providers = append(result.Providers, provider)
		return nil
	}

	// Google
	if clientID := values("OPENRUM_AUTH_GOOGLE_CLIENT_ID"); clientID != "" {
		secret := values("OPENRUM_AUTH_GOOGLE_CLIENT_SECRET")
		if secret == "" {
			return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_GOOGLE_CLIENT_SECRET is required when OPENRUM_AUTH_GOOGLE_CLIENT_ID is set")
		}
		label := firstValue(values("OPENRUM_AUTH_GOOGLE_LABEL"), "Google")
		if err := addProvider(AuthProviderConfig{
			ID:       "google",
			Kind:     "google",
			Label:    label,
			ClientID: clientID,
			Secret:   secret,
		}, "OPENRUM_AUTH_GOOGLE_*"); err != nil {
			return AuthConfig{}, err
		}
	} else {
		for _, key := range []string{"OPENRUM_AUTH_GOOGLE_CLIENT_SECRET", "OPENRUM_AUTH_GOOGLE_LABEL"} {
			if values(key) != "" {
				return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_GOOGLE_CLIENT_ID is required when %s is set", key)
			}
		}
	}

	// GitHub
	if clientID := values("OPENRUM_AUTH_GITHUB_CLIENT_ID"); clientID != "" {
		secret := values("OPENRUM_AUTH_GITHUB_CLIENT_SECRET")
		if secret == "" {
			return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_GITHUB_CLIENT_SECRET is required when OPENRUM_AUTH_GITHUB_CLIENT_ID is set")
		}
		label := firstValue(values("OPENRUM_AUTH_GITHUB_LABEL"), "GitHub")
		if err := addProvider(AuthProviderConfig{
			ID:       "github",
			Kind:     "github",
			Label:    label,
			ClientID: clientID,
			Secret:   secret,
		}, "OPENRUM_AUTH_GITHUB_*"); err != nil {
			return AuthConfig{}, err
		}
	} else {
		for _, key := range []string{"OPENRUM_AUTH_GITHUB_CLIENT_SECRET", "OPENRUM_AUTH_GITHUB_LABEL"} {
			if values(key) != "" {
				return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_GITHUB_CLIENT_ID is required when %s is set", key)
			}
		}
	}

	// LDAP
	if ldapURL := values("OPENRUM_AUTH_LDAP_URL"); ldapURL != "" {
		baseDN := values("OPENRUM_AUTH_LDAP_BASE_DN")
		bindDN := values("OPENRUM_AUTH_LDAP_BIND_DN")
		bindPassword := values("OPENRUM_AUTH_LDAP_BIND_PASSWORD")
		if baseDN == "" || bindDN == "" || bindPassword == "" {
			return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_LDAP_BASE_DN, OPENRUM_AUTH_LDAP_BIND_DN, and OPENRUM_AUTH_LDAP_BIND_PASSWORD are required when OPENRUM_AUTH_LDAP_URL is set")
		}
		if err := addProvider(AuthProviderConfig{
			ID:             "ldap",
			Kind:           "ldap",
			Label:          firstValue(values("OPENRUM_AUTH_LDAP_LABEL"), "LDAP"),
			LDAPURL:        ldapURL,
			BaseDN:         baseDN,
			BindDN:         bindDN,
			UserFilter:     firstValue(values("OPENRUM_AUTH_LDAP_USER_FILTER"), "(uid={username})"),
			IDAttribute:    firstValue(values("OPENRUM_AUTH_LDAP_ID_ATTRIBUTE"), "entryUUID"),
			EmailAttribute: firstValue(values("OPENRUM_AUTH_LDAP_EMAIL_ATTRIBUTE"), "mail"),
			NameAttribute:  firstValue(values("OPENRUM_AUTH_LDAP_NAME_ATTRIBUTE"), "displayName"),
			CACertificate:  values("OPENRUM_AUTH_LDAP_CA_CERT"),
			Secret:         bindPassword,
		}, "OPENRUM_AUTH_LDAP_*"); err != nil {
			return AuthConfig{}, err
		}
	} else {
		for _, key := range []string{
			"OPENRUM_AUTH_LDAP_BASE_DN",
			"OPENRUM_AUTH_LDAP_BIND_DN",
			"OPENRUM_AUTH_LDAP_BIND_PASSWORD",
			"OPENRUM_AUTH_LDAP_LABEL",
			"OPENRUM_AUTH_LDAP_USER_FILTER",
			"OPENRUM_AUTH_LDAP_ID_ATTRIBUTE",
			"OPENRUM_AUTH_LDAP_EMAIL_ATTRIBUTE",
			"OPENRUM_AUTH_LDAP_NAME_ATTRIBUTE",
			"OPENRUM_AUTH_LDAP_CA_CERT",
		} {
			if values(key) != "" {
				return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_LDAP_URL is required when %s is set", key)
			}
		}
	}

	// Single OIDC provider (flat env vars)
	if issuerURL := values("OPENRUM_AUTH_OIDC_ISSUER_URL"); issuerURL != "" {
		clientID := values("OPENRUM_AUTH_OIDC_CLIENT_ID")
		clientSecret := values("OPENRUM_AUTH_OIDC_CLIENT_SECRET")
		if clientID == "" || clientSecret == "" {
			return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_OIDC_CLIENT_ID and OPENRUM_AUTH_OIDC_CLIENT_SECRET are required when OPENRUM_AUTH_OIDC_ISSUER_URL is set")
		}
		if err := addProvider(AuthProviderConfig{
			ID:        firstValue(values("OPENRUM_AUTH_OIDC_ID"), "oidc"),
			Kind:      "oidc",
			Label:     firstValue(values("OPENRUM_AUTH_OIDC_LABEL"), "OIDC"),
			IssuerURL: issuerURL,
			ClientID:  clientID,
			Secret:    clientSecret,
		}, "OPENRUM_AUTH_OIDC_*"); err != nil {
			return AuthConfig{}, err
		}
	} else {
		for _, key := range []string{
			"OPENRUM_AUTH_OIDC_ID",
			"OPENRUM_AUTH_OIDC_LABEL",
			"OPENRUM_AUTH_OIDC_CLIENT_ID",
			"OPENRUM_AUTH_OIDC_CLIENT_SECRET",
		} {
			if values(key) != "" {
				return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_OIDC_ISSUER_URL is required when %s is set", key)
			}
		}
	}

	// Multiple OIDC providers (JSON array)
	if rawJSON := values("OPENRUM_AUTH_OIDC_PROVIDERS"); rawJSON != "" {
		var entries []oidcProviderEnv
		if err := json.Unmarshal([]byte(rawJSON), &entries); err != nil {
			return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_OIDC_PROVIDERS must be a valid JSON array: %w", err)
		}
		for index, entry := range entries {
			id := strings.TrimSpace(entry.ID)
			label := strings.TrimSpace(entry.Label)
			if label == "" {
				label = id
			}
			if err := addProvider(AuthProviderConfig{
				ID:        id,
				Kind:      "oidc",
				Label:     label,
				IssuerURL: strings.TrimSpace(entry.IssuerURL),
				ClientID:  strings.TrimSpace(entry.ClientID),
				Secret:    strings.TrimSpace(entry.ClientSecret),
			}, fmt.Sprintf("OPENRUM_AUTH_OIDC_PROVIDERS[%d]", index)); err != nil {
				return AuthConfig{}, err
			}
		}
	}

	// Feishu / Lark
	if appID := values("OPENRUM_AUTH_FEISHU_APP_ID"); appID != "" {
		secret := values("OPENRUM_AUTH_FEISHU_APP_SECRET")
		if secret == "" {
			return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_FEISHU_APP_SECRET is required when OPENRUM_AUTH_FEISHU_APP_ID is set")
		}
		region := firstValue(values("OPENRUM_AUTH_FEISHU_REGION"), "feishu")
		defaultLabel := "Feishu"
		if strings.TrimSpace(region) == "lark" {
			defaultLabel = "Lark"
		}
		label := firstValue(values("OPENRUM_AUTH_FEISHU_LABEL"), defaultLabel)
		if err := addProvider(AuthProviderConfig{
			ID:       "feishu",
			Kind:     "feishu",
			Label:    label,
			Region:   region,
			ClientID: appID,
			Secret:   secret,
		}, "OPENRUM_AUTH_FEISHU_*"); err != nil {
			return AuthConfig{}, err
		}
	} else {
		for _, key := range []string{
			"OPENRUM_AUTH_FEISHU_APP_SECRET",
			"OPENRUM_AUTH_FEISHU_REGION",
			"OPENRUM_AUTH_FEISHU_LABEL",
		} {
			if values(key) != "" {
				return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_FEISHU_APP_ID is required when %s is set", key)
			}
		}
	}

	// DingTalk
	if clientID := values("OPENRUM_AUTH_DINGTALK_CLIENT_ID"); clientID != "" {
		secret := values("OPENRUM_AUTH_DINGTALK_CLIENT_SECRET")
		if secret == "" {
			return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_DINGTALK_CLIENT_SECRET is required when OPENRUM_AUTH_DINGTALK_CLIENT_ID is set")
		}
		label := firstValue(values("OPENRUM_AUTH_DINGTALK_LABEL"), "DingTalk")
		if err := addProvider(AuthProviderConfig{
			ID:       "dingtalk",
			Kind:     "dingtalk",
			Label:    label,
			ClientID: clientID,
			Secret:   secret,
		}, "OPENRUM_AUTH_DINGTALK_*"); err != nil {
			return AuthConfig{}, err
		}
	} else {
		for _, key := range []string{
			"OPENRUM_AUTH_DINGTALK_CLIENT_SECRET",
			"OPENRUM_AUTH_DINGTALK_LABEL",
		} {
			if values(key) != "" {
				return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_DINGTALK_CLIENT_ID is required when %s is set", key)
			}
		}
	}

	// WeCom
	if corpID := values("OPENRUM_AUTH_WECOM_CORP_ID"); corpID != "" {
		agentID := values("OPENRUM_AUTH_WECOM_AGENT_ID")
		secret := values("OPENRUM_AUTH_WECOM_CORP_SECRET")
		if agentID == "" || secret == "" {
			return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_WECOM_AGENT_ID and OPENRUM_AUTH_WECOM_CORP_SECRET are required when OPENRUM_AUTH_WECOM_CORP_ID is set")
		}
		label := firstValue(values("OPENRUM_AUTH_WECOM_LABEL"), "WeCom")
		if err := addProvider(AuthProviderConfig{
			ID:      "wecom",
			Kind:    "wecom",
			Label:   label,
			CorpID:  corpID,
			AgentID: agentID,
			Secret:  secret,
		}, "OPENRUM_AUTH_WECOM_*"); err != nil {
			return AuthConfig{}, err
		}
	} else {
		for _, key := range []string{
			"OPENRUM_AUTH_WECOM_AGENT_ID",
			"OPENRUM_AUTH_WECOM_CORP_SECRET",
			"OPENRUM_AUTH_WECOM_LABEL",
		} {
			if values(key) != "" {
				return AuthConfig{}, fmt.Errorf("OPENRUM_AUTH_WECOM_CORP_ID is required when %s is set", key)
			}
		}
	}

	return result, nil
}

func validateAuthProviderConfig(p *AuthProviderConfig) error {
	p.ID = strings.TrimSpace(p.ID)
	p.Label = strings.TrimSpace(p.Label)
	p.ClientID = strings.TrimSpace(p.ClientID)
	p.IssuerURL = strings.TrimSpace(p.IssuerURL)
	p.Region = strings.TrimSpace(p.Region)
	p.CorpID = strings.TrimSpace(p.CorpID)
	p.AgentID = strings.TrimSpace(p.AgentID)
	p.LDAPURL = strings.TrimSpace(p.LDAPURL)
	p.BaseDN = strings.TrimSpace(p.BaseDN)
	p.BindDN = strings.TrimSpace(p.BindDN)
	p.UserFilter = strings.TrimSpace(p.UserFilter)
	p.IDAttribute = strings.TrimSpace(p.IDAttribute)
	p.EmailAttribute = strings.TrimSpace(p.EmailAttribute)
	p.NameAttribute = strings.TrimSpace(p.NameAttribute)
	p.Secret = strings.TrimSpace(p.Secret)

	if !authProviderIDPattern.MatchString(p.ID) {
		return fmt.Errorf("provider id %q must match ^[a-z][a-z0-9-]{0,39}$", p.ID)
	}
	if p.Label == "" || len(p.Label) > 80 {
		return fmt.Errorf("label must be between 1 and 80 characters")
	}
	if p.Secret == "" {
		return fmt.Errorf("secret is required")
	}

	switch p.Kind {
	case "google":
		if p.ClientID == "" {
			return fmt.Errorf("clientId is required")
		}
		p.IssuerURL = "https://accounts.google.com"
	case "github":
		if p.ClientID == "" {
			return fmt.Errorf("clientId is required")
		}
		p.IssuerURL = ""
	case "oidc":
		if p.ClientID == "" {
			return fmt.Errorf("clientId is required")
		}
		parsed, err := url.Parse(p.IssuerURL)
		if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil || parsed.Fragment != "" || parsed.RawQuery != "" || parsed.Opaque != "" {
			return fmt.Errorf("issuerUrl must be an absolute https URL")
		}
	case "ldap":
		parsed, err := url.Parse(p.LDAPURL)
		if err != nil || parsed.Host == "" || (parsed.Scheme != "ldap" && parsed.Scheme != "ldaps") || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" || parsed.Path != "" {
			return fmt.Errorf("ldapUrl must be an ldap:// or ldaps:// host URL without path")
		}
		if p.BaseDN == "" || p.BindDN == "" || p.IDAttribute == "" || p.EmailAttribute == "" || p.UserFilter == "" || !strings.Contains(p.UserFilter, "{username}") {
			return fmt.Errorf("baseDn, bindDn, idAttribute, emailAttribute, and userFilter containing {username} are required")
		}
		if _, err := ldap.ParseDN(p.BaseDN); err != nil {
			return fmt.Errorf("baseDn is invalid: %w", err)
		}
		if _, err := ldap.ParseDN(p.BindDN); err != nil {
			return fmt.Errorf("bindDn is invalid: %w", err)
		}
		if !authLDAPAttrPattern.MatchString(p.IDAttribute) || !authLDAPAttrPattern.MatchString(p.EmailAttribute) ||
			(p.NameAttribute != "" && !authLDAPAttrPattern.MatchString(p.NameAttribute)) {
			return fmt.Errorf("LDAP attribute name is invalid")
		}
		if _, err := ldap.CompileFilter(strings.ReplaceAll(p.UserFilter, "{username}", ldap.EscapeFilter("test-user"))); err != nil {
			return fmt.Errorf("userFilter is invalid: %w", err)
		}
	case "feishu":
		if p.Region != "feishu" && p.Region != "lark" {
			return fmt.Errorf("region must be feishu or lark")
		}
		if !authWorkplaceClientIDPattern.MatchString(p.ClientID) {
			return fmt.Errorf("appId is invalid")
		}
	case "dingtalk":
		if !authWorkplaceClientIDPattern.MatchString(p.ClientID) {
			return fmt.Errorf("clientId is invalid")
		}
	case "wecom":
		if !authWorkplaceClientIDPattern.MatchString(p.CorpID) {
			return fmt.Errorf("corpId is invalid")
		}
		if !authWeComAgentIDPattern.MatchString(p.AgentID) {
			return fmt.Errorf("agentId is invalid")
		}
	default:
		return fmt.Errorf("unsupported provider kind %q", p.Kind)
	}

	if p.CACertificate != "" {
		pool := x509.NewCertPool()
		if !pool.AppendCertsFromPEM([]byte(p.CACertificate)) {
			return fmt.Errorf("caCertificate must be valid PEM")
		}
	}
	return nil
}
