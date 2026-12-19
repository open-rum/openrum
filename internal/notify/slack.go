package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Slack incoming webhooks live under /services/<workspace>/<channel>/<token>.
// Restricting the host keeps a Slack channel from becoming a general-purpose
// outbound HTTP client.
var slackHosts = map[string]bool{
	"hooks.slack.com":     true,
	"hooks.slack-gov.com": true,
}

const slackHookPath = "/services/"

type SlackConfig struct {
	WebhookURL string
}

type SlackNotifier struct {
	config   SlackConfig
	client   *http.Client
	resolver IPResolver
	sleeper  Sleeper
}

// ParseSlackWebhookURL accepts only a Slack Incoming Webhook address.
func ParseSlackWebhookURL(raw string) (*url.URL, error) {
	target, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || target.Scheme != "https" || target.User != nil || target.Fragment != "" || target.RawQuery != "" {
		return nil, ErrUnsafeWebhookURL
	}
	host := strings.ToLower(target.Hostname())
	if !slackHosts[host] || target.Port() != "" || !strings.HasPrefix(target.Path, slackHookPath) {
		return nil, ErrUnsafeWebhookURL
	}
	segments := strings.Split(strings.TrimPrefix(target.Path, slackHookPath), "/")
	if len(segments) != 3 || len(target.Path) > 256 {
		return nil, ErrUnsafeWebhookURL
	}
	for _, segment := range segments {
		if segment == "" || segment == "." || segment == ".." {
			return nil, ErrUnsafeWebhookURL
		}
	}
	return target, nil
}

func NewSlackNotifier(config SlackConfig, resolver IPResolver) (*SlackNotifier, error) {
	if resolver == nil {
		resolver = netResolver{}
	}
	if _, err := ParseSlackWebhookURL(config.WebhookURL); err != nil {
		return nil, err
	}
	return &SlackNotifier{
		config:   config,
		client:   NewSafeWebhookClient(resolver),
		resolver: resolver,
	}, nil
}

func (notifier *SlackNotifier) Send(ctx context.Context, notification Notification) error {
	return retry(ctx, notifier.sleeper, func() (bool, error) {
		target, err := ParseSlackWebhookURL(notifier.config.WebhookURL)
		if err != nil {
			return false, err
		}
		if err := ValidateWebhookURL(ctx, target, notifier.resolver); err != nil {
			return false, err
		}
		body, err := json.Marshal(slackMessage(notification))
		if err != nil {
			return false, err
		}
		request, err := http.NewRequestWithContext(ctx, http.MethodPost, target.String(), bytes.NewReader(body))
		if err != nil {
			return false, err
		}
		request.Header.Set("Content-Type", "application/json; charset=utf-8")
		request.Header.Set("User-Agent", "OpenRUM-Notifier/1.0")
		response, err := notifier.client.Do(request)
		if err != nil {
			if errors.Is(err, ErrUnsafeWebhookURL) {
				return false, err
			}
			return true, &DeliveryError{Code: "network", Err: err}
		}
		defer func() { _ = response.Body.Close() }()
		raw, _ := io.ReadAll(io.LimitReader(response.Body, 4096))
		text := strings.TrimSpace(string(raw))
		if response.StatusCode == http.StatusTooManyRequests {
			return true, &DeliveryError{Code: "slack_rate_limited", Err: fmt.Errorf("slack returned HTTP 429")}
		}
		if response.StatusCode >= 500 {
			return true, &DeliveryError{Code: fmt.Sprintf("http_%d", response.StatusCode), Err: fmt.Errorf("slack returned HTTP %d", response.StatusCode)}
		}
		if response.StatusCode >= 200 && response.StatusCode < 300 {
			if text == "" || strings.EqualFold(text, "ok") {
				return false, nil
			}
			return false, &DeliveryError{Code: "slack_bad_response", Err: errors.New("slack returned unexpected body")}
		}
		return false, slackFailure(response.StatusCode, text)
	})
}

func slackFailure(statusCode int, body string) error {
	err := fmt.Errorf("slack rejected the message with HTTP %d", statusCode)
	switch body {
	case "no_service", "no_service_id", "no_team", "invalid_token", "action_prohibited":
		return &DeliveryError{Code: "slack_invalid_webhook", Err: err}
	case "channel_not_found", "channel_is_archived", "user_not_found":
		return &DeliveryError{Code: "slack_channel_not_found", Err: err}
	default:
		if statusCode == http.StatusNotFound || statusCode == http.StatusGone {
			return &DeliveryError{Code: "slack_invalid_webhook", Err: err}
		}
		return &DeliveryError{Code: "slack_rejected", Err: err}
	}
}

func slackMessage(notification Notification) map[string]any {
	heading := "OpenRUM Alert: " + notification.Title
	if notification.Kind == NotificationTest {
		heading = "OpenRUM Test Message"
	}
	blocks := make([]any, 0, 5)
	blocks = append(blocks, map[string]any{
		"type": "header",
		"text": map[string]any{
			"type":  "plain_text",
			"text":  truncateRunes(heading, 150),
			"emoji": false,
		},
	})
	if notification.Message != "" {
		blocks = append(blocks, map[string]any{
			"type": "section",
			"text": map[string]any{
				"type":  "plain_text",
				"text":  truncateRunes(notification.Message, 3000),
				"emoji": false,
			},
		})
	}
	if alert := notification.Alert; alert != nil {
		environment := alert.Environment
		if environment == "" {
			environment = "All environments"
		}
		fields := []any{
			slackField("Project", alert.ProjectName),
			slackField("Environment", environment),
			slackField("Metric", alert.MetricLabel),
			slackField("Window", fmt.Sprintf("Last %d min", alert.WindowMinutes)),
			slackField("Current", formatAlertValue(alert.Value, alert.Unit)),
			slackField("Threshold", AlertComparatorSymbol(alert.Comparator)+" "+formatAlertValue(alert.Threshold, alert.Unit)),
		}
		if alert.ResourceType != "" {
			fields = append(fields, slackField("Resource type", ResourceTypeLabel(alert.ResourceType)))
		}
		if alert.ResourceHost != "" {
			fields = append(fields, slackField("Resource host", alert.ResourceHost))
		}
		blocks = append(blocks, map[string]any{
			"type":   "section",
			"fields": fields,
		})
	}
	if notification.DeepLink != "" {
		blocks = append(blocks, map[string]any{
			"type": "actions",
			"elements": []any{
				map[string]any{
					"type":  "button",
					"style": "primary",
					"text": map[string]any{
						"type":  "plain_text",
						"text":  "Open in OpenRUM",
						"emoji": false,
					},
					"url": notification.DeepLink,
				},
			},
		})
	}
	occurred := notification.OccurredAt
	if occurred.IsZero() {
		occurred = time.Now().UTC()
	}
	blocks = append(blocks, map[string]any{
		"type": "context",
		"elements": []any{
			map[string]any{
				"type": "plain_text",
				"text": "OpenRUM · " + occurred.UTC().Format("2006-01-02 15:04 UTC"),
			},
		},
	})
	return map[string]any{
		"text":   heading,
		"blocks": blocks,
	}
}

func slackField(label, value string) map[string]any {
	return map[string]any{
		"type": "mrkdwn",
		"text": fmt.Sprintf("*%s*\n%s", escapeSlackMrkdwn(label), escapeSlackMrkdwn(value)),
	}
}

func escapeSlackMrkdwn(value string) string {
	replacer := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
	return replacer.Replace(value)
}

func truncateRunes(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return string(runes[:limit-1]) + "…"
}
