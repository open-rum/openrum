package notify

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

func publicTestResolver() fixtureResolver {
	return fixtureResolver{addresses: []net.IP{net.ParseIP("93.184.216.34")}}
}

func TestParseSlackWebhookURL(t *testing.T) {
	valid := []string{
		"https://hooks.slack.com/services/T123/B456/example-token",
		"https://hooks.slack-gov.com/services/T123/B456/example-token",
	}
	for _, raw := range valid {
		if _, err := ParseSlackWebhookURL(raw); err != nil {
			t.Fatalf("expected valid slack url %q, got %v", raw, err)
		}
	}
	invalid := []string{
		"http://hooks.slack.com/services/T1/B2/C3",
		"https://hooks.example.com/services/T1/B2/C3",
		"https://hooks.slack.com/services/T1/B2",
		"https://hooks.slack.com/services/T1/B2/C3?extra=1",
		"https://hooks.slack.com/services/T1/../C3",
		"https://hooks.slack.com:8443/services/T1/B2/C3",
	}
	for _, raw := range invalid {
		if _, err := ParseSlackWebhookURL(raw); err == nil {
			t.Fatalf("expected invalid slack url %q to be rejected", raw)
		}
	}
}

func TestSlackNotifierSendAndErrors(t *testing.T) {
	var captured map[string]any
	notifier, err := NewSlackNotifier(SlackConfig{
		WebhookURL: "https://hooks.slack.com/services/T1/B2/SECRET",
	}, publicTestResolver())
	if err != nil {
		t.Fatal(err)
	}
	notifier.sleeper = func(context.Context, time.Duration) error { return nil }
	notifier.client = &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			raw, _ := io.ReadAll(req.Body)
			_ = json.Unmarshal(raw, &captured)
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader("ok")),
				Header:     make(http.Header),
			}, nil
		}),
	}
	err = notifier.Send(context.Background(), Notification{
		Kind:       NotificationAlert,
		Title:      "High error rate",
		Message:    "Check <prod> & staging",
		DeepLink:   "https://console.example.com/projects/p1/alerts",
		OccurredAt: time.Date(2026, 12, 19, 6, 0, 0, 0, time.UTC),
		Alert: &AlertContext{
			ProjectName:   "Web <Core>",
			Environment:   "production",
			MetricLabel:   "Error rate",
			WindowMinutes: 5,
			Comparator:    "gte",
			Value:         4.2,
			Threshold:     2,
			Unit:          "percent",
		},
	})
	if err != nil {
		t.Fatalf("expected send success, got %v", err)
	}
	if captured["text"] != "OpenRUM Alert: High error rate" {
		t.Fatalf("unexpected text: %v", captured["text"])
	}

	// Verify provider error mapping.
	notifier.client = &http.Client{
		Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusNotFound,
				Body:       io.NopCloser(strings.NewReader("channel_not_found")),
				Header:     make(http.Header),
			}, nil
		}),
	}
	err = notifier.Send(context.Background(), Notification{Kind: NotificationTest, Title: "Test"})
	if code := ErrorCode(err); code != "slack_channel_not_found" {
		t.Fatalf("expected slack_channel_not_found, got %q (%v)", code, err)
	}
}

func TestParseDingTalkWebhookURL(t *testing.T) {
	parsed, err := ParseDingTalkWebhookURL("https://oapi.dingtalk.com/robot/send?access_token=abc123&extra=dropme")
	if err != nil {
		t.Fatalf("expected valid dingtalk url, got %v", err)
	}
	if parsed.String() != "https://oapi.dingtalk.com/robot/send?access_token=abc123" {
		t.Fatalf("expected normalized url, got %s", parsed.String())
	}

	invalid := []string{
		"http://oapi.dingtalk.com/robot/send?access_token=abc",
		"https://evil.example.com/robot/send?access_token=abc",
		"https://oapi.dingtalk.com/robot/send",
		"https://oapi.dingtalk.com/robot/other?access_token=abc",
		"https://oapi.dingtalk.com:8443/robot/send?access_token=abc",
	}
	for _, raw := range invalid {
		if _, err := ParseDingTalkWebhookURL(raw); err == nil {
			t.Fatalf("expected invalid dingtalk url %q to be rejected", raw)
		}
	}
}

func TestDingTalkNotifierSendSignAndErrors(t *testing.T) {
	var seenURL *url.URL
	var captured map[string]any
	notifier, err := NewDingTalkNotifier(DingTalkConfig{
		WebhookURL: "https://oapi.dingtalk.com/robot/send?access_token=tok123",
		Secret:     "SECsecretkey",
	}, publicTestResolver())
	if err != nil {
		t.Fatal(err)
	}
	fixed := time.Date(2026, 12, 19, 6, 0, 0, 0, time.UTC)
	notifier.now = func() time.Time { return fixed }
	notifier.sleeper = func(context.Context, time.Duration) error { return nil }
	notifier.client = &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			seenURL = req.URL
			raw, _ := io.ReadAll(req.Body)
			_ = json.Unmarshal(raw, &captured)
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"errcode":0,"errmsg":"ok"}`)),
				Header:     make(http.Header),
			}, nil
		}),
	}
	err = notifier.Send(context.Background(), Notification{
		Kind:       NotificationTest,
		Title:      "Test",
		Message:    "Hello",
		DeepLink:   "https://console.example.com/projects/p1/alerts",
		OccurredAt: fixed,
	})
	if err != nil {
		t.Fatalf("expected dingtalk send success, got %v", err)
	}
	if seenURL.Query().Get("sign") != DingTalkSignature("SECsecretkey", fixed.UnixMilli()) {
		t.Fatalf("unexpected signature in query: %s", seenURL.RawQuery)
	}
	if captured["msgtype"] != "actionCard" {
		t.Fatalf("expected actionCard msgtype, got %v", captured["msgtype"])
	}

	// Security error classification.
	notifier.client = &http.Client{
		Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"errcode":310000,"errmsg":"keywords not in content"}`)),
				Header:     make(http.Header),
			}, nil
		}),
	}
	err = notifier.Send(context.Background(), Notification{Kind: NotificationTest, Title: "Test"})
	if code := ErrorCode(err); code != "dingtalk_keyword_mismatch" {
		t.Fatalf("expected dingtalk_keyword_mismatch, got %q (%v)", code, err)
	}
}

func TestNormalizeDingTalkAndSlackKinds(t *testing.T) {
	ctx := context.Background()
	resolver := publicTestResolver()
	dtSpec, ok := LookupKind("dingtalk")
	if !ok {
		t.Fatal("expected dingtalk kind to be registered")
	}
	created, err := dtSpec.Normalize(ctx, map[string]string{
		"webhookUrl": "https://oapi.dingtalk.com/robot/send?access_token=abc",
		"secret":     "SEC123",
	}, nil, resolver)
	if err != nil {
		t.Fatalf("normalize dingtalk create failed: %v", err)
	}
	if created["secret"] != "SEC123" {
		t.Fatalf("expected secret stored, got %v", created)
	}
	kept, err := dtSpec.Normalize(ctx, map[string]string{}, created, resolver)
	if err != nil || kept["secret"] != "SEC123" || kept["webhookUrl"] != created["webhookUrl"] {
		t.Fatalf("expected blank update to keep secrets, got %v (%v)", kept, err)
	}
	cleared, err := dtSpec.Normalize(ctx, map[string]string{"clearSecret": "true"}, created, resolver)
	if err != nil || cleared["secret"] != "" {
		t.Fatalf("expected clearSecret to remove secret, got %v (%v)", cleared, err)
	}

	slackSpec, ok := LookupKind("slack")
	if !ok {
		t.Fatal("expected slack kind to be registered")
	}
	slackCreated, err := slackSpec.Normalize(ctx, map[string]string{
		"webhookUrl": "https://hooks.slack.com/services/T1/B2/C3",
	}, nil, resolver)
	if err != nil || slackCreated["webhookUrl"] != "https://hooks.slack.com/services/T1/B2/C3" {
		t.Fatalf("normalize slack create failed: %v (%v)", slackCreated, err)
	}
}
