package devdata

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"openrum/internal/event"
)

func TestBuildMobileAndReactNativeScenariosPassSchemaValidation(t *testing.T) {
	to := time.Date(2026, 12, 29, 8, 0, 0, 0, time.UTC)
	from := to.Add(-6 * time.Hour)

	for _, platform := range []string{"ios", "android", "react-native", "harmonyos", "flutter", "wechat-miniprogram"} {
		t.Run(platform, func(t *testing.T) {
			scenario := AdaptScenarioForPlatform(PresetScenario("storefront", from, to), platform)
			scenario.Environment = "production"
			scenario.Sessions = 80
			scenario.Seed = 42

			batches, summary, err := Build(scenario)
			if err != nil {
				t.Fatalf("Build(%s) failed: %v", platform, err)
			}
			if len(batches) == 0 || summary.ByType["mobile_vital"] == 0 {
				t.Fatalf("expected mobile_vital events for %s, summary=%+v", platform, summary)
			}
			if summary.ByType["web_vital"] != 0 {
				t.Fatalf("did not expect web_vital events for %s, summary=%+v", platform, summary)
			}

			seenOS := map[string]bool{}
			seenHermesOrJSC := false
			seenWeChatFrames := false
			for i, batch := range batches {
				raw, err := json.Marshal(batch.Envelope)
				if err != nil {
					t.Fatalf("marshal batch %d: %v", i, err)
				}
				if err := event.ValidateEnvelopeV1(raw); err != nil {
					t.Fatalf("batch %d failed Envelope V1 schema validation: %v\npayload=%s", i, err, string(raw))
				}
				if !strings.HasPrefix(batch.Envelope.Context.Page.URL, "app://") {
					t.Fatalf("expected app:// page URL, got %q", batch.Envelope.Context.Page.URL)
				}
				if batch.Envelope.Context.Device == nil || batch.Envelope.Context.App == nil {
					t.Fatalf("expected device and app context on batch %d", i)
				}
				seenOS[batch.Envelope.Context.Device.OSName] = true
				for _, ev := range batch.Envelope.Events {
					if ev.Type == event.EventTypePageView && ev.NavigationType != "screen_change" {
						t.Fatalf("expected screen_change navigation type, got %q", ev.NavigationType)
					}
					if ev.Type == event.EventTypeAPI && !strings.HasPrefix(ev.Request.URL, "https://") {
						t.Fatalf("expected https:// API URL, got %q", ev.Request.URL)
					}
					if ev.Type == event.EventTypeError && ev.Error != nil &&
						(strings.Contains(ev.Error.Stack, "index.android.bundle") || strings.Contains(ev.Error.Stack, "main.jsbundle")) {
						seenHermesOrJSC = true
					}
					if ev.Type == event.EventTypeError && ev.Error != nil &&
						strings.Contains(ev.Error.Stack, "app-service.js") {
						seenWeChatFrames = true
					}
				}
			}

			if platform == "react-native" {
				if !seenOS["iOS"] || !seenOS["Android"] {
					t.Fatalf("expected React Native devdata to include both iOS and Android sessions, got %v", seenOS)
				}
				if !seenHermesOrJSC {
					t.Fatalf("expected React Native errors to include Hermes or JSC bundle frames")
				}
			}
			if platform == "wechat-miniprogram" {
				if !seenOS["iOS"] || !seenOS["Android"] {
					t.Fatalf("expected WeChat Mini Program devdata to include both iOS and Android sessions, got %v", seenOS)
				}
				if !seenWeChatFrames {
					t.Fatalf("expected WeChat Mini Program errors to include app-service.js frames")
				}
			}
		})
	}
}
