package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"golang.org/x/oauth2"
)

var (
	workplaceClientIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,256}$`)
	weComAgentIDPattern      = regexp.MustCompile(`^[1-9][0-9]{0,18}$`)
	// These APIs use fixed hosts and never need a redirect. Some WeCom calls put
	// credentials in the query string, and OAuth exchanges send them in the body.
	workplaceHTTPClient = &http.Client{
		Timeout: 10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
)

const weComAPI = "https://qyapi.weixin.qq.com"

func feishuHosts(region string) (accounts, api string) {
	switch region {
	case "feishu":
		return "https://accounts.feishu.cn", "https://open.feishu.cn"
	case "lark":
		return "https://accounts.larksuite.com", "https://open.larksuite.com"
	default:
		return "", ""
	}
}

func validateWorkplaceProvider(p *Provider) error {
	s := &p.Settings
	if s.IssuerURL != "" || s.CACertificate != "" {
		return ErrProviderUnavailable
	}
	switch p.Kind {
	case "feishu":
		s.Region = strings.TrimSpace(s.Region)
		_, api := feishuHosts(s.Region)
		if api == "" || !workplaceClientIDPattern.MatchString(s.ClientID) {
			return ErrProviderUnavailable
		}
		p.IdentityScope = api + "|" + s.ClientID
	case "dingtalk":
		if !workplaceClientIDPattern.MatchString(s.ClientID) {
			return ErrProviderUnavailable
		}
		p.IdentityScope = "https://api.dingtalk.com|" + s.ClientID
	case "wecom":
		s.CorpID = strings.TrimSpace(s.CorpID)
		s.AgentID = strings.TrimSpace(s.AgentID)
		if !workplaceClientIDPattern.MatchString(s.CorpID) || !weComAgentIDPattern.MatchString(s.AgentID) {
			return ErrProviderUnavailable
		}
		p.IdentityScope = weComAPI + "|" + s.CorpID + "|" + s.AgentID
	}
	return nil
}

func workplaceAuthorizationURL(p Provider, redirectURL, state, verifier string, inWeCom bool) (string, error) {
	s := p.Settings
	switch p.Kind {
	case "feishu":
		accounts, _ := feishuHosts(s.Region)
		if accounts == "" {
			return "", ErrProviderUnavailable
		}
		config := oauth2.Config{ClientID: s.ClientID, RedirectURL: redirectURL,
			Endpoint: oauth2.Endpoint{AuthURL: accounts + "/open-apis/authen/v1/authorize"}}
		return config.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier)), nil
	case "dingtalk":
		config := oauth2.Config{ClientID: s.ClientID, RedirectURL: redirectURL,
			Endpoint: oauth2.Endpoint{AuthURL: "https://login.dingtalk.com/oauth2/auth"},
			Scopes:   []string{"openid"}}
		return config.AuthCodeURL(state, oauth2.SetAuthURLParam("prompt", "consent")), nil
	case "wecom":
		params := url.Values{
			"appid": {s.CorpID}, "agentid": {s.AgentID}, "redirect_uri": {redirectURL}, "state": {state},
		}
		if inWeCom {
			params.Set("response_type", "code")
			params.Set("scope", "snsapi_base")
			return "https://open.weixin.qq.com/connect/oauth2/authorize?" + params.Encode() + "#wechat_redirect", nil
		}
		params.Set("login_type", "CorpApp")
		return "https://login.work.weixin.qq.com/wwlogin/sso/login?" + params.Encode(), nil
	default:
		return "", ErrProviderUnavailable
	}
}

func exchangeWorkplaceIdentity(ctx context.Context, p Provider, redirectURL, code, verifier string) (ProviderIdentity, error) {
	switch p.Kind {
	case "feishu":
		return exchangeFeishuIdentity(ctx, p, redirectURL, code, verifier)
	case "dingtalk":
		return exchangeDingTalkIdentity(ctx, p, code)
	case "wecom":
		return exchangeWeComIdentity(ctx, p, code)
	default:
		return ProviderIdentity{}, ErrProviderUnavailable
	}
}

func exchangeFeishuIdentity(ctx context.Context, p Provider, redirectURL, code, verifier string) (ProviderIdentity, error) {
	_, api := feishuHosts(p.Settings.Region)
	if api == "" {
		return ProviderIdentity{}, ErrProviderUnavailable
	}
	var token struct {
		Code        int    `json:"code"`
		AccessToken string `json:"access_token"`
	}
	payload := map[string]string{
		"grant_type": "authorization_code", "client_id": p.Settings.ClientID, "client_secret": p.Secret,
		"code": code, "redirect_uri": redirectURL, "code_verifier": verifier,
	}
	err := workplaceJSON(ctx, api+"/open-apis/authen/v2/oauth/token", payload, nil, &token)
	if err != nil || token.Code != 0 || token.AccessToken == "" {
		return ProviderIdentity{}, ErrProviderUnavailable
	}
	var profile struct {
		Code int `json:"code"`
		Data struct {
			UnionID         string `json:"union_id"`
			OpenID          string `json:"open_id"`
			Email           string `json:"email"`
			EnterpriseEmail string `json:"enterprise_email"`
			Name            string `json:"name"`
			AvatarURL       string `json:"avatar_url"`
		} `json:"data"`
	}
	err = workplaceJSON(ctx, api+"/open-apis/authen/v1/user_info", nil,
		map[string]string{"Authorization": "Bearer " + token.AccessToken}, &profile)
	if err != nil || profile.Code != 0 {
		return ProviderIdentity{}, ErrProviderUnavailable
	}
	u := profile.Data
	var subject string
	if u.UnionID != "" {
		subject = "union:" + u.UnionID
	} else if u.OpenID != "" {
		subject = "open:" + u.OpenID
	}
	return workplaceIdentity(subject, u.EnterpriseEmail, u.Email, u.Name, u.AvatarURL)
}

func exchangeDingTalkIdentity(ctx context.Context, p Provider, code string) (ProviderIdentity, error) {
	const api = "https://api.dingtalk.com/v1.0"
	var token struct {
		AccessToken string `json:"accessToken"`
	}
	payload := map[string]string{
		"grantType": "authorization_code", "clientId": p.Settings.ClientID, "clientSecret": p.Secret, "code": code,
	}
	if err := workplaceJSON(ctx, api+"/oauth2/userAccessToken", payload, nil, &token); err != nil || token.AccessToken == "" {
		return ProviderIdentity{}, ErrProviderUnavailable
	}
	var profile struct {
		UnionID   string `json:"unionId"`
		Email     string `json:"email"`
		Nick      string `json:"nick"`
		AvatarURL string `json:"avatarUrl"`
	}
	err := workplaceJSON(ctx, api+"/contact/users/me", nil,
		map[string]string{"x-acs-dingtalk-access-token": token.AccessToken}, &profile)
	if err != nil {
		return ProviderIdentity{}, err
	}
	return workplaceIdentity(profile.UnionID, "", profile.Email, profile.Nick, profile.AvatarURL)
}

func exchangeWeComIdentity(ctx context.Context, p Provider, code string) (ProviderIdentity, error) {
	var token struct {
		ErrorCode   int    `json:"errcode"`
		AccessToken string `json:"access_token"`
	}
	params := url.Values{"corpid": {p.Settings.CorpID}, "corpsecret": {p.Secret}}
	err := workplaceJSON(ctx, weComAPI+"/cgi-bin/gettoken?"+params.Encode(), nil, nil, &token)
	if err != nil || token.ErrorCode != 0 || token.AccessToken == "" {
		return ProviderIdentity{}, ErrProviderUnavailable
	}
	var identity struct {
		ErrorCode int    `json:"errcode"`
		UserID    string `json:"userid"`
		OpenID    string `json:"openid"`
	}
	params = url.Values{"access_token": {token.AccessToken}, "code": {code}}
	err = workplaceJSON(ctx, weComAPI+"/cgi-bin/auth/getuserinfo?"+params.Encode(), nil, nil, &identity)
	if err != nil || identity.ErrorCode != 0 {
		return ProviderIdentity{}, ErrProviderUnavailable
	}
	params = url.Values{"access_token": {token.AccessToken}}
	if identity.UserID == "" && identity.OpenID != "" {
		// Web authorization can return an OpenID for a visitor. Resolve it to a
		// member of this corporation before allowing it to create or link an account.
		var member struct {
			ErrorCode int    `json:"errcode"`
			UserID    string `json:"userid"`
		}
		err = workplaceJSON(ctx, weComAPI+"/cgi-bin/user/convert_to_userid?"+params.Encode(),
			map[string]string{"openid": identity.OpenID}, nil, &member)
		if err != nil || member.ErrorCode != 0 {
			return ProviderIdentity{}, ErrProviderUnavailable
		}
		identity.UserID = member.UserID
	}
	if identity.UserID == "" {
		return ProviderIdentity{}, ErrProviderUnavailable
	}
	var profile struct {
		ErrorCode int    `json:"errcode"`
		Email     string `json:"email"`
		BizMail   string `json:"biz_mail"`
		Name      string `json:"name"`
		Avatar    string `json:"avatar"`
	}
	params.Set("userid", identity.UserID)
	err = workplaceJSON(ctx, weComAPI+"/cgi-bin/user/get?"+params.Encode(), nil, nil, &profile)
	if err != nil || profile.ErrorCode != 0 {
		return ProviderIdentity{}, ErrProviderUnavailable
	}
	// WeCom UserIDs are case-insensitive within the corporation.
	subject := p.Settings.CorpID + "/" + strings.ToLower(identity.UserID)
	return workplaceIdentity(subject, profile.BizMail, profile.Email, profile.Name, profile.Avatar)
}

func workplaceIdentity(subject, preferredEmail, email, name, avatar string) (ProviderIdentity, error) {
	if strings.TrimSpace(subject) == "" || len(subject) > 512 {
		return ProviderIdentity{}, ErrProviderUnavailable
	}
	if strings.TrimSpace(preferredEmail) != "" {
		email = preferredEmail
	}
	return ProviderIdentity{Subject: subject, Email: email, Name: name, AvatarURL: avatar}, nil
}

func workplaceJSON(ctx context.Context, endpoint string, payload any, headers map[string]string, destination any) error {
	method := http.MethodGet
	var body io.Reader
	if payload != nil {
		data, err := json.Marshal(payload)
		if err != nil {
			return ErrProviderUnavailable
		}
		method, body = http.MethodPost, bytes.NewReader(data)
	}
	request, err := http.NewRequestWithContext(ctx, method, endpoint, body)
	if err != nil {
		return ErrProviderUnavailable
	}
	request.Header.Set("Accept", "application/json")
	if payload != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	response, err := workplaceHTTPClient.Do(request)
	// Keep credentials, request URLs, and upstream bodies out of returned errors.
	if err != nil {
		return ErrProviderUnavailable
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return ErrProviderUnavailable
	}
	const responseLimit = 64 << 10
	data, err := io.ReadAll(io.LimitReader(response.Body, responseLimit+1))
	if err != nil || len(data) > responseLimit || json.Unmarshal(data, destination) != nil {
		return ErrProviderUnavailable
	}
	return nil
}
