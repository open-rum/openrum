package event_test

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/event"
	"openrum/internal/ingest"
)

func TestNormalizeQueuedEnvelopeProducesScrubbedCanonicalEvents(t *testing.T) {
	envelope := fixtureEnvelope(t)
	envelope.Context.Page.URL = "https://shop.example.com/orders/018f4d9c-83a1-76c9-81c2-3020ab667004?token=secret#payment"
	envelope.Context.Page.Route = "/orders/018f4d9c-83a1-76c9-81c2-3020ab667004"
	envelope.Context.Page.Title = "Order for user@example.com"
	envelope.Context.UserID = "user@example.com"
	envelope.Events[1].Error.Message = "card 4242 4242 4242 4242 belongs to user@example.com"
	envelope.Events[3].Request.URL = "https://api.example.com/orders/123456?authorization=secret"
	envelope.Events[4].Attributes["api_token"] = "secret"

	payload := queuedPayload(t, envelope, event.QueueSchemaVersion)
	canonical, failures, err := event.NormalizeQueuedEnvelope(payload)
	if err != nil {
		t.Fatal(err)
	}
	if len(canonical) != 5 || len(failures) != 0 {
		t.Fatalf("canonical=%d failures=%+v", len(canonical), failures)
	}
	page := canonical[0]
	if page.PageURL != "https://shop.example.com/orders/018f4d9c-83a1-76c9-81c2-3020ab667004" || page.PageURLNormalized != "https://shop.example.com/orders/:id" {
		t.Fatalf("page URLs=%q %q", page.PageURL, page.PageURLNormalized)
	}
	if page.Browser != "Chrome" || page.DeviceType != "desktop" || page.OS != "Windows" {
		t.Fatalf("browser=%q os=%q device=%q", page.Browser, page.OS, page.DeviceType)
	}
	if canonical[3].APIURLNormalized != "https://api.example.com/orders/:id" {
		t.Fatalf("API URL=%q", canonical[3].APIURLNormalized)
	}
	encoded, err := json.Marshal(canonical)
	if err != nil {
		t.Fatal(err)
	}
	for _, sensitive := range []string{"user@example.com", "4242 4242", "token=secret", "authorization=secret", "api_token"} {
		if strings.Contains(string(encoded), sensitive) {
			t.Fatalf("canonical data contains %q: %s", sensitive, encoded)
		}
	}
}

func TestNormalizeScrubsAPIHeaderSnapshots(t *testing.T) {
	envelope := fixtureEnvelope(t)
	envelope.Events[3].Request.RequestHeaders = map[string]string{
		"X-Request-Id": "r-1", "Authorization": "Bearer abc.def", "Cookie": "sid=1", "x-contact": "ops@example.com",
	}
	envelope.Events[3].Request.ResponseHeaders = map[string]string{"content-type": "application/json", "set-cookie": "sid=2"}

	canonical, failures, err := event.NormalizeQueuedEnvelope(queuedPayload(t, envelope, event.QueueSchemaVersion))
	if err != nil || len(failures) != 0 {
		t.Fatalf("failures=%+v error=%v", failures, err)
	}
	api := canonical[3]
	if api.APIRequestHeaders["x-request-id"] != "r-1" || api.APIResponseHeaders["content-type"] != "application/json" {
		t.Fatalf("headers lost: %+v %+v", api.APIRequestHeaders, api.APIResponseHeaders)
	}
	if api.APIRequestHeaders["x-contact"] != "[REDACTED_EMAIL]" {
		t.Fatalf("value not scrubbed: %+v", api.APIRequestHeaders)
	}
	for _, name := range []string{"authorization", "cookie"} {
		if _, kept := api.APIRequestHeaders[name]; kept {
			t.Fatalf("%s survived normalization", name)
		}
	}
	if _, kept := api.APIResponseHeaders["set-cookie"]; kept {
		t.Fatal("set-cookie survived normalization")
	}
	if !slices.Contains(api.IngestFlags, "pii_scrubbed") {
		t.Fatalf("flags = %v, want pii_scrubbed", api.IngestFlags)
	}
}

func TestNormalizeScrubsAPIBodySnapshots(t *testing.T) {
	envelope := fixtureEnvelope(t)
	envelope.Events[3].Request.RequestBody = `{"items":[{"sku":"A-1"}],"contact":{"email":"buyer@example.com"},"payment":{"cardNumber":"4242 4242 4242 4242","token":"tok_abc"}}`
	envelope.Events[3].Request.ResponseBody = `{"orderId":"o-1","status":"created"}`

	canonical, failures, err := event.NormalizeQueuedEnvelope(queuedPayload(t, envelope, event.QueueSchemaVersion))
	if err != nil || len(failures) != 0 {
		t.Fatalf("failures=%+v error=%v", failures, err)
	}
	api := canonical[3]
	for _, leaked := range []string{"buyer@example.com", "4242", "tok_abc"} {
		if strings.Contains(api.APIRequestBody, leaked) {
			t.Fatalf("%q survived normalization: %s", leaked, api.APIRequestBody)
		}
	}
	if !strings.Contains(api.APIRequestBody, `"sku":"A-1"`) || api.APIResponseBody != `{"orderId":"o-1","status":"created"}` {
		t.Fatalf("bodies = %q / %q", api.APIRequestBody, api.APIResponseBody)
	}
	if !slices.Contains(api.IngestFlags, "pii_scrubbed") {
		t.Fatalf("flags = %v, want pii_scrubbed", api.IngestFlags)
	}
}

func TestNormalizeAPIWithoutHeadersLeavesThemEmpty(t *testing.T) {
	canonical, _, err := event.NormalizeQueuedEnvelope(queuedPayload(t, fixtureEnvelope(t), event.QueueSchemaVersion))
	if err != nil {
		t.Fatal(err)
	}
	if canonical[3].APIRequestBody != "" || canonical[3].APIResponseBody != "" {
		t.Fatalf("a body appeared from nothing: %q %q", canonical[3].APIRequestBody, canonical[3].APIResponseBody)
	}
	if canonical[3].APIRequestHeaders != nil || canonical[3].APIResponseHeaders != nil {
		t.Fatalf("headers appeared from nothing: %+v %+v", canonical[3].APIRequestHeaders, canonical[3].APIResponseHeaders)
	}
}

func TestNormalizeQueuedEnvelopeSupportsPreviousQueueAndEventSchema(t *testing.T) {
	envelope := fixtureEnvelope(t)
	envelope.SchemaVersion = "0.9"
	payload := queuedPayload(t, envelope, event.PreviousQueueSchemaVersion)
	canonical, failures, err := event.NormalizeQueuedEnvelope(payload)
	if err != nil || len(canonical) != 5 || len(failures) != 0 {
		t.Fatalf("canonical=%d failures=%+v error=%v", len(canonical), failures, err)
	}
}

func TestNormalizeQueuedEnvelopeIsolatesMalformedSibling(t *testing.T) {
	payload := queuedPayload(t, fixtureEnvelope(t), event.QueueSchemaVersion)
	var document map[string]json.RawMessage
	if err := json.Unmarshal(payload, &document); err != nil {
		t.Fatal(err)
	}
	var envelope map[string]json.RawMessage
	if err := json.Unmarshal(document["envelope"], &envelope); err != nil {
		t.Fatal(err)
	}
	var events []json.RawMessage
	if err := json.Unmarshal(envelope["events"], &events); err != nil {
		t.Fatal(err)
	}
	events[1] = json.RawMessage(`{"event_id":"018f4d9c-83a1-76c9-81c2-3020ab667002","type":"error","timestamp":"2026-09-02T10:00:00Z","error":"malformed"}`)
	envelope["events"], _ = json.Marshal(events)
	document["envelope"], _ = json.Marshal(envelope)
	payload, _ = json.Marshal(document)

	canonical, failures, err := event.NormalizeQueuedEnvelope(payload)
	if err != nil || len(canonical) != 4 || len(failures) != 1 || failures[0].EventID == "" {
		t.Fatalf("canonical=%d failures=%+v error=%v", len(canonical), failures, err)
	}
}

func TestNormalizeQueuedEnvelopeRejectsUnsupportedOrIncompleteMetadata(t *testing.T) {
	payload := queuedPayload(t, fixtureEnvelope(t), "future")
	if _, _, err := event.NormalizeQueuedEnvelope(payload); !errors.Is(err, event.ErrInvalidQueueEnvelope) {
		t.Fatalf("error=%v", err)
	}
}

func TestNormalizeFlagsCrawlerAndHeadlessTraffic(t *testing.T) {
	for _, testCase := range []struct {
		name      string
		userAgent string
		wantBot   bool
	}{
		{
			name:      "ordinary browser",
			userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36",
			wantBot:   false,
		},
		{
			name:      "search crawler",
			userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
			wantBot:   true,
		},
		{
			// Automation reaches the SDK the way a real browser does, which is
			// why it is worth flagging: a crawler that never runs JavaScript
			// would not have produced an event at all.
			name:      "headless browser",
			userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/128.0.0.0 Safari/537.36",
			wantBot:   true,
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			payload := queuedPayloadWithUserAgent(t, fixtureEnvelope(t), "1.0", testCase.userAgent)
			normalized, failures, err := event.NormalizeQueuedEnvelope(payload)
			if err != nil || len(failures) != 0 || len(normalized) == 0 {
				t.Fatalf("normalize: err=%v failures=%v events=%d", err, failures, len(normalized))
			}
			for _, candidate := range normalized {
				if slices.Contains(candidate.IngestFlags, "bot") != testCase.wantBot {
					t.Fatalf("flags = %v, want bot=%v", candidate.IngestFlags, testCase.wantBot)
				}
			}
		})
	}
}

func queuedPayload(t *testing.T, envelope event.EnvelopeV1, queueVersion string) []byte {
	t.Helper()
	return queuedPayloadWithUserAgent(t, envelope, queueVersion,
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36")
}

func queuedPayloadWithUserAgent(t *testing.T, envelope event.EnvelopeV1, queueVersion, userAgent string) []byte {
	t.Helper()
	queued := ingest.QueuedEnvelope{
		QueueSchemaVersion: queueVersion,
		ProjectID:          uuid.New(),
		OrganizationID:     uuid.New(),
		ReceivedAt:         time.Date(2026, 9, 2, 10, 0, 2, 0, time.UTC),
		Origin:             "https://shop.example.com",
		ClientIP:           "203.0.113.10",
		UserAgent:          userAgent,
		Envelope:           envelope,
	}
	payload, err := json.Marshal(queued)
	if err != nil {
		t.Fatal(err)
	}
	return payload
}

func fixtureEnvelope(t *testing.T) event.EnvelopeV1 {
	t.Helper()
	_, filename, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("resolve fixture path")
	}
	payload, err := os.ReadFile(filepath.Join(filepath.Dir(filename), "..", "..", "packages", "protocol", "fixtures", "valid-all-events.json"))
	if err != nil {
		t.Fatal(err)
	}
	envelope, err := event.DecodeEnvelopeV1(payload)
	if err != nil {
		t.Fatal(err)
	}
	return envelope
}

func TestNormalizeErrorRepeatCountAndSessionSampling(t *testing.T) {
	envelope := fixtureEnvelope(t)
	repeats, sampled := 41, false
	envelope.Events[1].RepeatCount = &repeats
	envelope.Events[1].SessionSampled = &sampled
	canonical, failures, err := event.NormalizeQueuedEnvelope(queuedPayload(t, envelope, event.QueueSchemaVersion))
	if err != nil || len(failures) != 0 {
		t.Fatalf("failures=%+v error=%v", failures, err)
	}
	if canonical[1].ErrorRepeatCount != 41 || !slices.Contains(canonical[1].IngestFlags, "session_unsampled") {
		t.Fatalf("repeat=%d flags=%v", canonical[1].ErrorRepeatCount, canonical[1].IngestFlags)
	}

	// An older SDK sends neither field: one occurrence from a sampled Session.
	canonical, _, _ = event.NormalizeQueuedEnvelope(queuedPayload(t, fixtureEnvelope(t), event.QueueSchemaVersion))
	if canonical[1].ErrorRepeatCount != 1 || slices.Contains(canonical[1].IngestFlags, "session_unsampled") {
		t.Fatalf("repeat=%d flags=%v", canonical[1].ErrorRepeatCount, canonical[1].IngestFlags)
	}

	invalid := 0
	envelope.Events[1].RepeatCount = &invalid
	_, failures, _ = event.NormalizeQueuedEnvelope(queuedPayload(t, envelope, event.QueueSchemaVersion))
	if len(failures) != 1 {
		t.Fatalf("a zero repeat count must fail the event, failures=%+v", failures)
	}
}

func TestNormalizeResourceEvents(t *testing.T) {
	envelope := fixtureEnvelope(t)
	transfer, encoded, status := int64(0), int64(4096), 200
	resource := func(load event.ResourceLoad) event.EventV1 {
		return event.EventV1{EventID: uuid.NewString(), Type: event.EventTypeResource, Timestamp: envelope.Events[0].Timestamp, Resource: &load}
	}
	envelope.Events = []event.EventV1{
		resource(event.ResourceLoad{ResourceType: "script", URL: "https://CDN.example.com/assets/app.a1b2c3d4.js?v=1", Host: "spoofed.example",
			DurationMS: 12.5, TransferSize: &transfer, EncodedBodySize: &encoded, CacheHit: true, Status: &status, Success: true}),
		// A failed load is never a cache hit, whatever the client said.
		resource(event.ResourceLoad{ResourceType: "image", URL: "https://img.example.com/a.png", Host: "img.example.com", CacheHit: true}),
		resource(event.ResourceLoad{ResourceType: "fetch", URL: "https://api.example.com/x", Host: "api.example.com", Success: true}),
		resource(event.ResourceLoad{ResourceType: "font", URL: "blob:https://example.com/1", Host: "example.com", Success: true}),
	}
	canonical, failures, err := event.NormalizeQueuedEnvelope(queuedPayload(t, envelope, event.QueueSchemaVersion))
	if err != nil {
		t.Fatal(err)
	}
	if len(canonical) != 2 || len(failures) != 2 {
		t.Fatalf("canonical=%d failures=%+v", len(canonical), failures)
	}
	script := canonical[0]
	if script.ResourceType != "script" || script.ResourceURL != "https://cdn.example.com/assets/app.:hash.js" || script.ResourceHost != "cdn.example.com" ||
		script.DurationMS != 12.5 || script.TransferSize != 0 || script.ResourceEncodedBodySize != 4096 || !script.ResourceCacheHit ||
		script.ResourceStatus != 200 || !script.ResourceSuccess {
		t.Fatalf("script = %+v", script)
	}
	if image := canonical[1]; image.ResourceSuccess || image.ResourceCacheHit {
		t.Fatalf("image = %+v", image)
	}
}

func TestAutomationTokensAndOrdinaryWebViews(t *testing.T) {
	check := func(ua string, want bool) {
		t.Helper()
		items, _, err := event.NormalizeQueuedEnvelope(queuedPayloadWithUserAgent(t, fixtureEnvelope(t), "1.0", ua))
		if err != nil || len(items) == 0 || slices.Contains(items[0].IngestFlags, "bot") != want {
			t.Errorf("bot want %v for %q: %v", want, ua, err)
		}
	}
	for _, product := range strings.Fields("GPTBot OAI-SearchBot ChatGPT-User ClaudeBot Claude-Web anthropic-ai Bytespider PerplexityBot Google-Extended CCBot Meta-ExternalAgent Applebot-Extended Amazonbot HeadlessChrome Playwright Puppeteer PhantomJS Selenium WebDriver curl Wget python-requests Go-http-client UptimeRobot Pingdom") {
		check("Mozilla/5.0 (compatible; "+product+"/1.0; +https://example.org) Chrome/128.0 Safari/537.36", true)
	}
	for _, ua := range []string{
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0",
		"Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/126.0 Safari/537.36 Edg/126.0",
		"Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.49",
		"Mozilla/5.0 (Linux; Android 13; Pixel 6 Build/TQ3A; wv) AppleWebKit/537.36 Version/4.0 Chrome/122.0 Mobile Safari/537.36 MicroMessenger/8.0.49",
		"Mozilla/5.0 (Linux; Android 14) Chrome/128.0 Mobile Safari/537.36 MyPlaywrightApp/1.0",
		"Mozilla/5.0 Chrome/124.0 Safari/537.36 MyApp/1.0 (+https://example.com/curl/)",
	} {
		check(ua, false)
	}
}

func TestLegacyBrowserIdentitySurvivesNormalization(t *testing.T) {
	for _, tc := range []struct{ ua, browser, major string }{
		{"Mozilla/5.0 (compatible; MSIE 9.0; Windows NT 6.1; Trident/5.0)", "Internet Explorer", "9"},
		{"Mozilla/5.0 (Windows NT 6.3; Trident/7.0; rv:11.0) like Gecko", "Internet Explorer", "11"},
		{"Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/64.0 Safari/537.36 Edge/18.19041", "Edge", "18"},
		{"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_12) AppleWebKit/604.3.5 Version/11.0 Safari/604.3.5", "Safari", "11"},
	} {
		items, _, err := event.NormalizeQueuedEnvelope(queuedPayloadWithUserAgent(t, fixtureEnvelope(t), "1.0", tc.ua))
		if err != nil || len(items) == 0 {
			t.Fatalf("normalize %q: %v", tc.ua, err)
		}
		major, _, _ := strings.Cut(items[0].BrowserVersion, ".")
		if items[0].Browser != tc.browser || major != tc.major {
			t.Errorf("%q: %s %s", tc.ua, items[0].Browser, major)
		}
	}
}
