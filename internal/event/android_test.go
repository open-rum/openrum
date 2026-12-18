package event

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestNormalizePageURLAllowsAppSchemeWhileAPIRejectsIt(t *testing.T) {
	safe, normalized, ok := NormalizePageURL("app://Com.Example.Shop/orders/987654?token=secret#top")
	if !ok {
		t.Fatal("expected app:// page URL to be accepted")
	}
	if safe != "app://com.example.shop/orders/987654" {
		t.Fatalf("safe = %q", safe)
	}
	if normalized != "app://com.example.shop/orders/:id" {
		t.Fatalf("normalized = %q", normalized)
	}
	if _, _, ok := NormalizeURL("app://com.example.shop/orders/987654"); ok {
		t.Fatal("expected strict HTTP NormalizeURL to reject app://")
	}
}

func TestNormalizeQueuedEnvelopeHandlesAndroidDeviceAppAndMobileVitals(t *testing.T) {
	apiLevel := 34
	width, height := 1080, 2400
	inForeground := true
	doc := map[string]any{
		"queue_schema_version": "1.0",
		"project_id":           uuid.NewString(),
		"organization_id":      uuid.NewString(),
		"received_at":          time.Date(2026, 12, 18, 11, 0, 1, 0, time.UTC).Format(time.RFC3339Nano),
		"origin":               "",
		"client_ip":            "203.0.113.10",
		"client_country":       "CN",
		"user_agent":           "okhttp/4.12.0",
		"envelope": map[string]any{
			"schema_version": "1.0",
			"sent_at":        "2026-12-18T11:00:00Z",
			"sdk":            map[string]any{"name": "openrum-android", "version": "0.1.0"},
			"context": map[string]any{
				"environment":       "production",
				"release":           "2.4.0",
				"dist":              "20400",
				"session_id":        uuid.NewString(),
				"page_id":           uuid.NewString(),
				"anonymous_user_id": "anon-android-1",
				"page": map[string]any{
					"url":   "app://com.example.shop/orders/12345",
					"route": "/orders/:id",
					"title": "Order Detail",
				},
				"device": map[string]any{
					"manufacturer":  "Google",
					"model":         "Pixel 8",
					"os_name":       "Android",
					"os_version":    "14",
					"api_level":     apiLevel,
					"device_type":   "mobile",
					"screen_width":  width,
					"screen_height": height,
					"locale":        "zh-CN",
					"network_type":  "wifi",
				},
				"app": map[string]any{
					"package_name":  "com.example.shop",
					"version_name":  "2.4.0",
					"version_code":  "20400",
					"build_type":    "release",
					"mapping_uuid":  "a1b2c3d4",
					"in_foreground": inForeground,
				},
			},
			"events": []any{
				map[string]any{
					"event_id":        uuid.NewString(),
					"type":            "page_view",
					"timestamp":       "2026-12-18T10:59:58Z",
					"navigation_type": "screen_change",
				},
				map[string]any{
					"event_id":  uuid.NewString(),
					"type":      "mobile_vital",
					"timestamp": "2026-12-18T10:59:59Z",
					"metric": map[string]any{
						"name":   "APP_START_COLD",
						"value":  1120.5,
						"rating": "good",
					},
				},
			},
		},
	}
	payload, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	events, failures, err := NormalizeQueuedEnvelope(payload)
	if err != nil {
		t.Fatalf("NormalizeQueuedEnvelope error: %v", err)
	}
	if len(failures) != 0 || len(events) != 2 {
		t.Fatalf("events=%d failures=%+v", len(events), failures)
	}
	first := events[0]
	if first.Browser != "" || first.OS != "Android" || first.OSVersion != "14" || first.DeviceType != "mobile" {
		t.Fatalf("unexpected device fields: browser=%q os=%q/%q device=%q", first.Browser, first.OS, first.OSVersion, first.DeviceType)
	}
	if first.PageURLNormalized != "app://com.example.shop/orders/:id" || first.NavigationType != "screen_change" {
		t.Fatalf("unexpected page fields: url=%q nav=%q", first.PageURLNormalized, first.NavigationType)
	}
	if first.Attributes["device.model"] != "Pixel 8" || first.Attributes["device.screen"] != "1080x2400" || first.Attributes["app.version_code"] != "20400" {
		t.Fatalf("unexpected attributes: %+v", first.Attributes)
	}
	second := events[1]
	if second.EventType != EventTypeMobileVital || second.MetricName != "APP_START_COLD" || second.MetricValue != 1120.5 || second.MetricRating != "good" {
		t.Fatalf("unexpected mobile vital: %+v", second)
	}
}
