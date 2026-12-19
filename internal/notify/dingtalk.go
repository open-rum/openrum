package notify

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// DingTalk custom group bots accept POSTs at https://oapi.dingtalk.com/robot/send?access_token=<token>.
var dingTalkHosts = map[string]bool{
	"oapi.dingtalk.com": true,
}

const dingTalkHookPath = "/robot/send"

type DingTalkConfig struct {
	WebhookURL string
	// Secret is the bot's optional "signature verification" key (usually starts with SEC).
	Secret string
}

type DingTalkNotifier struct {
	config   DingTalkConfig
	client   *http.Client
	resolver IPResolver
	now      func() time.Time
	sleeper  Sleeper
}

// ParseDingTalkWebhookURL accepts only a DingTalk custom robot webhook address
// and normalizes the query string to contain only access_token.
func ParseDingTalkWebhookURL(raw string) (*url.URL, error) {
	target, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || target.Scheme != "https" || target.User != nil || target.Fragment != "" {
		return nil, ErrUnsafeWebhookURL
	}
	host := strings.ToLower(target.Hostname())
	if !dingTalkHosts[host] || target.Port() != "" || target.Path != dingTalkHookPath {
		return nil, ErrUnsafeWebhookURL
	}
	token := strings.TrimSpace(target.Query().Get("access_token"))
	if token == "" || len(token) > 128 || strings.ContainsAny(token, " \t\r\n/") {
		return nil, ErrUnsafeWebhookURL
	}
	normalized := &url.URL{
		Scheme:   "https",
		Host:     host,
		Path:     dingTalkHookPath,
		RawQuery: url.Values{"access_token": []string{token}}.Encode(),
	}
	return normalized, nil
}

func NewDingTalkNotifier(config DingTalkConfig, resolver IPResolver) (*DingTalkNotifier, error) {
	if resolver == nil {
		resolver = netResolver{}
	}
	if _, err := ParseDingTalkWebhookURL(config.WebhookURL); err != nil {
		return nil, err
	}
	return &DingTalkNotifier{
		config:   config,
		client:   NewSafeWebhookClient(resolver),
		resolver: resolver,
		now:      time.Now,
	}, nil
}

type dingTalkResponse struct {
	ErrCode *int   `json:"errcode"`
	ErrMsg  string `json:"errmsg"`
}

func (notifier *DingTalkNotifier) Send(ctx context.Context, notification Notification) error {
	return retry(ctx, notifier.sleeper, func() (bool, error) {
		target, err := ParseDingTalkWebhookURL(notifier.config.WebhookURL)
		if err != nil {
			return false, err
		}
		if err := ValidateWebhookURL(ctx, target, notifier.resolver); err != nil {
			return false, err
		}
		if notifier.config.Secret != "" {
			timestamp := notifier.now().UTC().UnixMilli()
			query := target.Query()
			query.Set("timestamp", strconv.FormatInt(timestamp, 10))
			query.Set("sign", DingTalkSignature(notifier.config.Secret, timestamp))
			target.RawQuery = query.Encode()
		}
		body, err := json.Marshal(dingTalkMessage(notification))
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
		raw, _ := io.ReadAll(io.LimitReader(response.Body, 8192))
		if response.StatusCode == http.StatusTooManyRequests || response.StatusCode >= 500 {
			return true, &DeliveryError{Code: fmt.Sprintf("http_%d", response.StatusCode), Err: fmt.Errorf("dingtalk returned HTTP %d", response.StatusCode)}
		}
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			return false, &DeliveryError{Code: fmt.Sprintf("http_%d", response.StatusCode), Err: fmt.Errorf("dingtalk returned HTTP %d", response.StatusCode)}
		}
		var parsed dingTalkResponse
		if err := json.Unmarshal(raw, &parsed); err != nil || parsed.ErrCode == nil {
			return false, &DeliveryError{Code: "dingtalk_bad_response", Err: errors.New("dingtalk returned unexpected response")}
		}
		if *parsed.ErrCode == 0 {
			return false, nil
		}
		return dingTalkFailure(*parsed.ErrCode, parsed.ErrMsg)
	})
}

// DingTalkSignature computes HMAC-SHA256(secret, "<timestamp_ms>\n<secret>") base64-encoded.
// url.Values.Encode handles query escaping when attached to the request URL.
func DingTalkSignature(secret string, timestampMillis int64) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(strconv.FormatInt(timestampMillis, 10) + "\n" + secret))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func dingTalkFailure(code int, message string) (bool, error) {
	err := fmt.Errorf("dingtalk rejected the message with code %d", code)
	switch code {
	case 130101:
		return true, &DeliveryError{Code: "dingtalk_rate_limited", Err: err}
	case 300001:
		return false, &DeliveryError{Code: "dingtalk_token_invalid", Err: err}
	case 310000:
		lower := strings.ToLower(message)
		switch {
		case strings.Contains(lower, "sign"):
			return false, &DeliveryError{Code: "dingtalk_sign_invalid", Err: err}
		case strings.Contains(lower, "keywords"):
			return false, &DeliveryError{Code: "dingtalk_keyword_mismatch", Err: err}
		case strings.Contains(lower, "ip"):
			return false, &DeliveryError{Code: "dingtalk_ip_not_allowed", Err: err}
		default:
			return false, &DeliveryError{Code: "dingtalk_rejected", Err: err}
		}
	default:
		return false, &DeliveryError{Code: "dingtalk_rejected", Err: err}
	}
}

// dingTalkMessage renders an actionCard. The title always includes "OpenRUM" so a
// bot configured with that custom keyword accepts it.
func dingTalkMessage(notification Notification) map[string]any {
	title := "OpenRUM 告警：" + notification.Title
	if notification.Kind == NotificationTest {
		title = "OpenRUM 测试消息"
	}
	var text strings.Builder
	text.WriteString("### ")
	text.WriteString(escapeDingTalkMarkdown(title))
	text.WriteString("\n\n")
	if notification.Message != "" {
		text.WriteString(escapeDingTalkMarkdown(notification.Message))
		text.WriteString("\n\n")
	}
	if alert := notification.Alert; alert != nil {
		environment := alert.Environment
		if environment == "" {
			environment = "全部环境"
		}
		lines := []string{
			fmt.Sprintf("- **项目**：%s", escapeDingTalkMarkdown(alert.ProjectName)),
			fmt.Sprintf("- **环境**：%s", escapeDingTalkMarkdown(environment)),
			fmt.Sprintf("- **指标**：%s", escapeDingTalkMarkdown(alert.MetricLabel)),
			fmt.Sprintf("- **统计窗口**：最近 %d 分钟", alert.WindowMinutes),
			fmt.Sprintf("- **当前值**：%s", escapeDingTalkMarkdown(formatAlertValue(alert.Value, alert.Unit))),
			fmt.Sprintf("- **阈值**：%s %s", AlertComparatorSymbol(alert.Comparator), escapeDingTalkMarkdown(formatAlertValue(alert.Threshold, alert.Unit))),
		}
		if alert.ResourceType != "" {
			lines = append(lines, fmt.Sprintf("- **资源类型**：%s", escapeDingTalkMarkdown(ResourceTypeLabel(alert.ResourceType))))
		}
		if alert.ResourceHost != "" {
			lines = append(lines, fmt.Sprintf("- **资源域名**：%s", escapeDingTalkMarkdown(alert.ResourceHost)))
		}
		text.WriteString(strings.Join(lines, "\n"))
		text.WriteString("\n\n")
	}
	occurred := notification.OccurredAt
	if occurred.IsZero() {
		occurred = time.Now().UTC()
	}
	text.WriteString("> OpenRUM · ")
	text.WriteString(occurred.UTC().Format("2006-01-02 15:04 UTC"))

	card := map[string]any{
		"title": title,
		"text":  text.String(),
	}
	if notification.DeepLink != "" {
		card["singleTitle"] = "进入诊断"
		card["singleURL"] = notification.DeepLink
	}
	return map[string]any{
		"msgtype":    "actionCard",
		"actionCard": card,
	}
}

func escapeDingTalkMarkdown(value string) string {
	replacer := strings.NewReplacer(
		"\\", "\\\\",
		"[", "\\[",
		"]", "\\]",
		"(", "\\(",
		")", "\\)",
		"*", "\\*",
		"_", "\\_",
		"`", "\\`",
		"#", "\\#",
	)
	return replacer.Replace(value)
}
