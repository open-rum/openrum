package event

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/mileusna/useragent"

	"openrum/internal/geo"
	"openrum/internal/privacy"
)

var ErrInvalidQueueEnvelope = errors.New("invalid queued envelope")

// maxErrorRepeatCount matches the envelope schema's bound on repeat_count.
const maxErrorRepeatCount = 1_000_000

const (
	QueueSchemaVersion         = "1.0"
	PreviousQueueSchemaVersion = "0.9"
)

type CanonicalEvent struct {
	ProjectID          uuid.UUID
	EventID            uuid.UUID
	EventType          EventType
	Timestamp          time.Time
	ReceivedAt         time.Time
	RawExpiresAt       time.Time
	AggregateExpiresAt time.Time
	Environment        string
	Release            string
	Dist               string
	SessionID          uuid.UUID
	AnonymousUserID    string
	UserID             string
	PageID             uuid.UUID
	PageURL            string
	PageURLNormalized  string
	Route              string
	Referrer           string
	Title              string
	NavigationType     string
	SDKName            string
	SDKVersion         string
	SchemaVersion      string
	SampleRate         float32
	Browser            string
	BrowserVersion     string
	OS                 string
	OSVersion          string
	DeviceType         string
	Country            string
	City               string
	Latitude           float32
	Longitude          float32
	TraceID            string
	SpanID             string
	ErrorType          string
	ErrorMessage       string
	ErrorStack         string
	ErrorMechanism     string
	Fingerprint        string
	FingerprintVersion uint16
	CustomFingerprint  []string
	Handled            bool
	ErrorRepeatCount   uint32 // occurrences the event stands for; 1 unless the SDK folded repeats
	APIMethod          string
	APIURLNormalized   string
	APIStatus          uint16
	APIFailure         string
	// APIRequestHeaders and APIResponseHeaders are scrubbed here but not yet
	// authorized: the consumer keeps them only for an endpoint a project opted
	// in to capture, and clears them otherwise.
	APIRequestHeaders  map[string]string
	APIResponseHeaders map[string]string
	// APIRequestBody and APIResponseBody are scrubbed and capped here, and authorized
	// by the consumer exactly like the headers.
	APIRequestBody  string
	APIResponseBody string
	DurationMS      float64
	TransferSize    uint64
	// Resource fields describe one static resource load. DurationMS and
	// TransferSize above are shared with API Requests.
	ResourceType            string
	ResourceURL             string
	ResourceHost            string
	ResourceStatus          uint16
	ResourceEncodedBodySize uint64
	ResourceCacheHit        bool
	ResourceSuccess         bool
	MetricName              string
	MetricValue             float64
	MetricDelta             float64
	MetricRating            string
	CustomName              string
	LogLevel                string
	LogMessage              string
	LogLogger               string
	Attributes              map[string]string
	Measurements            map[string]float64
	Breadcrumbs             []string
	IngestFlags             []string
}

type EventFailure struct {
	EventID string
	Code    string
}

type queuedEnvelopeDocument struct {
	QueueSchemaVersion string    `json:"queue_schema_version"`
	ProjectID          uuid.UUID `json:"project_id"`
	OrganizationID     uuid.UUID `json:"organization_id"`
	ReceivedAt         time.Time `json:"received_at"`
	Origin             string    `json:"origin"`
	ClientIP           string    `json:"client_ip"`
	ClientCountry      string    `json:"client_country,omitempty"`
	ClientCity         string    `json:"client_city,omitempty"`
	ClientLatitude     float32   `json:"client_latitude,omitempty"`
	ClientLongitude    float32   `json:"client_longitude,omitempty"`
	UserAgent          string    `json:"user_agent"`
	Synthetic          bool      `json:"synthetic,omitempty"`
	Envelope           struct {
		SchemaVersion string            `json:"schema_version"`
		SentAt        string            `json:"sent_at"`
		SDK           SDK               `json:"sdk"`
		Context       EventContext      `json:"context"`
		Events        []json.RawMessage `json:"events"`
	} `json:"envelope"`
}

// EnvelopeSource is transient. Keep raw request metadata out of canonical
// events, storage, dead letters and counters.
type EnvelopeSource struct {
	UserAgent string `json:"-"`
	ClientIP  string `json:"-"`
}

func NormalizeQueuedEnvelope(payload []byte) ([]CanonicalEvent, []EventFailure, error) {
	return NormalizeQueuedEnvelopeWithSource(payload, nil)
}

func NormalizeQueuedEnvelopeWithSource(payload []byte, source *EnvelopeSource) ([]CanonicalEvent, []EventFailure, error) {
	var queued queuedEnvelopeDocument
	if err := json.Unmarshal(payload, &queued); err != nil {
		return nil, nil, fmt.Errorf("%w: decode: %w", ErrInvalidQueueEnvelope, err)
	}
	if !supportedQueueSchema(queued.QueueSchemaVersion) || !supportedEventSchema(queued.Envelope.SchemaVersion) ||
		queued.ProjectID == uuid.Nil || queued.OrganizationID == uuid.Nil || queued.ReceivedAt.IsZero() ||
		len(queued.Envelope.Events) == 0 || len(queued.Envelope.Events) > 100 {
		return nil, nil, fmt.Errorf("%w: unsupported or incomplete metadata", ErrInvalidQueueEnvelope)
	}
	if _, err := time.Parse(time.RFC3339Nano, queued.Envelope.SentAt); err != nil {
		return nil, nil, fmt.Errorf("%w: invalid sent_at", ErrInvalidQueueEnvelope)
	}
	context := queued.Envelope.Context
	sessionID, err := uuid.Parse(context.SessionID)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: invalid session_id", ErrInvalidQueueEnvelope)
	}
	pageID, err := uuid.Parse(context.PageID)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: invalid page_id", ErrInvalidQueueEnvelope)
	}
	pageURL, pageURLNormalized, ok := NormalizePageURL(context.Page.URL)
	if !ok {
		return nil, nil, fmt.Errorf("%w: invalid page URL", ErrInvalidQueueEnvelope)
	}
	route := NormalizeRoute(context.Page.Route)
	if route != "" {
		pageURLNormalized = urlWithRoute(pageURL, route)
	}
	referrer, _, _ := NormalizeURL(context.Page.Referrer)
	if source != nil {
		*source = EnvelopeSource{UserAgent: queued.UserAgent, ClientIP: queued.ClientIP}
	}
	parsedUserAgent := useragent.Parse(queued.UserAgent)
	parsedUserAgent.Bot = isBot(parsedUserAgent)
	// IE 11 dropped the MSIE token.
	if strings.Contains(queued.UserAgent, "Trident/") && strings.Contains(queued.UserAgent, "rv:11.") {
		parsedUserAgent.Name, parsedUserAgent.Version = useragent.InternetExplorer, "11"
	}

	results := make([]CanonicalEvent, 0, len(queued.Envelope.Events))
	failures := make([]EventFailure, 0)
	for _, raw := range queued.Envelope.Events {
		var current EventV1
		if err := json.Unmarshal(raw, &current); err != nil {
			failures = append(failures, EventFailure{EventID: safeRawEventID(raw), Code: "INVALID_EVENT"})
			continue
		}
		normalized, err := normalizeEvent(normalizeInput{
			queued: queued, context: context, event: current, sessionID: sessionID, pageID: pageID,
			pageURL: pageURL, pageURLNormalized: pageURLNormalized, route: route, referrer: referrer, userAgent: parsedUserAgent,
		})
		if err != nil {
			failures = append(failures, EventFailure{EventID: safeRawEventID(raw), Code: "INVALID_EVENT"})
			continue
		}
		results = append(results, normalized)
	}
	return results, failures, nil
}

type normalizeInput struct {
	queued            queuedEnvelopeDocument
	context           EventContext
	event             EventV1
	sessionID         uuid.UUID
	pageID            uuid.UUID
	pageURL           string
	pageURLNormalized string
	route             string
	referrer          string
	userAgent         useragent.UserAgent
}

func normalizeEvent(input normalizeInput) (CanonicalEvent, error) {
	eventID, err := uuid.Parse(input.event.EventID)
	if err != nil {
		return CanonicalEvent{}, err
	}
	timestamp, err := time.Parse(time.RFC3339Nano, input.event.Timestamp)
	if err != nil {
		return CanonicalEvent{}, err
	}
	sampleRate := float32(1)
	if input.event.SampleRate != nil {
		if *input.event.SampleRate <= 0 || *input.event.SampleRate > 1 {
			return CanonicalEvent{}, errors.New("invalid sample rate")
		}
		sampleRate = float32(*input.event.SampleRate)
	}
	anonymousUserID, anonymousChanged := privacy.ScrubIdentifier(input.context.AnonymousUserID, 128)
	userID, userChanged := privacy.ScrubIdentifier(input.context.UserID, 128)
	title, titleChanged := privacy.ScrubString(input.context.Page.Title, 512)
	attributes, attributesChanged := prefixedTags(input.context.Tags)
	result := CanonicalEvent{
		ProjectID: input.queued.ProjectID, EventID: eventID, EventType: input.event.Type,
		Timestamp: timestamp.UTC(), ReceivedAt: input.queued.ReceivedAt.UTC(), Environment: input.context.Environment,
		Release: input.context.Release, Dist: input.context.Dist, SessionID: input.sessionID,
		AnonymousUserID: anonymousUserID, UserID: userID, PageID: input.pageID,
		PageURL: input.pageURL, PageURLNormalized: input.pageURLNormalized, Route: input.route, Referrer: input.referrer, Title: title,
		SDKName: input.queued.Envelope.SDK.Name, SDKVersion: input.queued.Envelope.SDK.Version,
		SchemaVersion: input.queued.Envelope.SchemaVersion, SampleRate: sampleRate,
		Browser: input.userAgent.Name, BrowserVersion: input.userAgent.Version, OS: input.userAgent.OS, OSVersion: input.userAgent.OSVersion,
		DeviceType: deviceType(input.userAgent), Country: geo.Normalize(input.queued.ClientCountry),
		City:       geo.NormalizeCity(input.queued.ClientCity),
		Attributes: attributes, Measurements: map[string]float64{}, Breadcrumbs: []string{}, IngestFlags: []string{},
	}
	if geo.ValidCoordinates(input.queued.ClientLatitude, input.queued.ClientLongitude) {
		result.Latitude = input.queued.ClientLatitude
		result.Longitude = input.queued.ClientLongitude
	}
	if input.context.Device != nil {
		applyDeviceContext(&result, input.context.Device)
	}
	if input.context.App != nil {
		applyAppContext(&result, input.context.App)
	}
	if input.queued.Synthetic {
		result.IngestFlags = append(result.IngestFlags, "synthetic")
	}
	// Recorded here because this is the last point that holds the raw user
	// agent: the canonical event keeps only the parsed browser and OS, so a
	// later stage could not recover the distinction.
	if input.userAgent.Bot {
		result.IngestFlags = append(result.IngestFlags, "bot")
	}
	if timestamp.Before(time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)) || timestamp.After(input.queued.ReceivedAt.Add(24*time.Hour)) {
		result.Timestamp = input.queued.ReceivedAt.UTC()
		result.IngestFlags = append(result.IngestFlags, "clock_adjusted")
	}
	if input.context.Trace != nil {
		result.TraceID = input.context.Trace.TraceID
		result.SpanID = input.context.Trace.SpanID
	}
	if anonymousChanged || userChanged || titleChanged || attributesChanged {
		result.IngestFlags = append(result.IngestFlags, "pii_scrubbed")
	}

	switch input.event.Type {
	case EventTypePageView:
		if !validNavigationType(input.event.NavigationType) {
			return CanonicalEvent{}, errors.New("navigation type is required")
		}
		result.NavigationType = input.event.NavigationType
	case EventTypeError:
		if input.event.Error == nil || input.event.Error.Name == "" {
			return CanonicalEvent{}, errors.New("error details are required")
		}
		result.ErrorType, _ = privacy.ScrubString(input.event.Error.Name, 128)
		result.ErrorMessage, titleChanged = privacy.ScrubString(input.event.Error.Message, 2048)
		result.ErrorStack, userChanged = privacy.ScrubString(input.event.Error.Stack, 65536)
		result.ErrorMechanism, anonymousChanged = privacy.ScrubString(input.event.Error.Mechanism, 64)
		result.CustomFingerprint = append([]string(nil), input.event.Fingerprint...)
		result.Handled = input.event.Error.Handled
		result.ErrorRepeatCount = 1
		if input.event.RepeatCount != nil {
			if *input.event.RepeatCount < 1 || *input.event.RepeatCount > maxErrorRepeatCount {
				return CanonicalEvent{}, errors.New("invalid error repeat count")
			}
			result.ErrorRepeatCount = uint32(*input.event.RepeatCount)
		}
		// Kept by the error sample rate from a Session whose page views and
		// API Requests were not sampled: the Session view is incomplete.
		if input.event.SessionSampled != nil && !*input.event.SessionSampled {
			result.IngestFlags = appendFlag(result.IngestFlags, "session_unsampled")
		}
		result.Breadcrumbs, attributesChanged = scrubBreadcrumbs(input.event.Breadcrumbs)
		if titleChanged || userChanged || anonymousChanged || attributesChanged {
			result.IngestFlags = appendFlag(result.IngestFlags, "pii_scrubbed")
		}
	case EventTypeWebVital:
		if input.event.Metric == nil || !validMetricName(input.event.Metric.Name) || input.event.Metric.Value < 0 || !validMetricRating(input.event.Metric.Rating) {
			return CanonicalEvent{}, errors.New("web vital metric is required")
		}
		result.MetricName = input.event.Metric.Name
		result.MetricValue = input.event.Metric.Value
		if input.event.Metric.Delta != nil {
			result.MetricDelta = *input.event.Metric.Delta
		}
		result.MetricRating = input.event.Metric.Rating
		result.NavigationType = input.event.Metric.NavigationType
	case EventTypeMobileVital:
		if input.event.Metric == nil || !validMobileVitalName(input.event.Metric.Name) || input.event.Metric.Value < 0 || !validMetricRating(input.event.Metric.Rating) {
			return CanonicalEvent{}, errors.New("mobile vital metric is required")
		}
		result.MetricName = input.event.Metric.Name
		result.MetricValue = input.event.Metric.Value
		if input.event.Metric.Delta != nil {
			result.MetricDelta = *input.event.Metric.Delta
		}
		result.MetricRating = input.event.Metric.Rating
	case EventTypeAPI:
		if input.event.Request == nil || !validAPIMethod(input.event.Request.Method) || input.event.Request.DurationMS < 0 || !validAPIFailure(input.event.Request.Failure) {
			return CanonicalEvent{}, errors.New("API Request details are required")
		}
		_, normalized, valid := NormalizeURL(input.event.Request.URL)
		if !valid {
			return CanonicalEvent{}, errors.New("invalid API Request URL")
		}
		result.APIMethod = input.event.Request.Method
		result.APIURLNormalized = normalized
		if input.event.Request.Status != nil {
			if *input.event.Request.Status < 0 || *input.event.Request.Status > 599 {
				return CanonicalEvent{}, errors.New("invalid API Request status")
			}
			result.APIStatus = uint16(*input.event.Request.Status)
		}
		result.APIFailure = input.event.Request.Failure
		result.DurationMS = input.event.Request.DurationMS
		if input.event.Request.TransferSize != nil && *input.event.Request.TransferSize >= 0 {
			result.TransferSize = uint64(*input.event.Request.TransferSize)
		}
		requestHeaders, requestChanged := privacy.ScrubHeaders(input.event.Request.RequestHeaders)
		responseHeaders, responseChanged := privacy.ScrubHeaders(input.event.Request.ResponseHeaders)
		result.APIRequestHeaders, result.APIResponseHeaders = requestHeaders, responseHeaders
		requestBody, requestBodyChanged := privacy.ScrubBody(input.event.Request.RequestBody)
		responseBody, responseBodyChanged := privacy.ScrubBody(input.event.Request.ResponseBody)
		result.APIRequestBody, result.APIResponseBody = requestBody, responseBody
		if requestChanged || responseChanged || requestBodyChanged || responseBodyChanged {
			result.IngestFlags = appendFlag(result.IngestFlags, "pii_scrubbed")
		}
	case EventTypeResource:
		resource := input.event.Resource
		if resource == nil || !validResourceType(resource.ResourceType) || resource.DurationMS < 0 {
			return CanonicalEvent{}, errors.New("resource details are required")
		}
		normalized, host, valid := NormalizeResourceURL(resource.URL)
		if !valid {
			return CanonicalEvent{}, errors.New("invalid resource URL")
		}
		result.ResourceType = resource.ResourceType
		result.ResourceURL = normalized
		// The host is read from the URL rather than trusted from the SDK, so the
		// rollup's host and url columns can never disagree.
		result.ResourceHost = host
		result.DurationMS = resource.DurationMS
		if resource.TransferSize != nil && *resource.TransferSize >= 0 {
			result.TransferSize = uint64(*resource.TransferSize)
		}
		if resource.EncodedBodySize != nil && *resource.EncodedBodySize >= 0 {
			result.ResourceEncodedBodySize = uint64(*resource.EncodedBodySize)
		}
		if resource.Status != nil {
			if *resource.Status < 0 || *resource.Status > 599 {
				return CanonicalEvent{}, errors.New("invalid resource status")
			}
			result.ResourceStatus = uint16(*resource.Status)
		}
		result.ResourceCacheHit = resource.CacheHit && resource.Success
		result.ResourceSuccess = resource.Success
	case EventTypeLog:
		if !ValidLogLevel(input.event.Level) || strings.TrimSpace(input.event.Message) == "" {
			return CanonicalEvent{}, errors.New("invalid log level or message")
		}
		result.LogLevel = input.event.Level
		result.LogMessage, titleChanged = privacy.ScrubString(input.event.Message, 4096)
		result.LogLogger, userChanged = privacy.ScrubString(input.event.Logger, 80)
		logAttributes, logChanged := privacy.ScrubAttributes(input.event.Attributes, 20)
		for key, value := range logAttributes {
			result.Attributes[key] = value
		}
		if titleChanged || userChanged || logChanged {
			result.IngestFlags = appendFlag(result.IngestFlags, "pii_scrubbed")
		}
	case EventTypeCustom:
		if input.event.Name == "" {
			return CanonicalEvent{}, errors.New("custom event name is required")
		}
		result.CustomName, titleChanged = privacy.ScrubString(input.event.Name, 80)
		customAttributes, customChanged := privacy.ScrubAttributes(input.event.Attributes, 20)
		customAttributes, behaviorChanged, behaviorErr := NormalizeBehaviorAttributes(result.CustomName, customAttributes)
		if behaviorErr != nil {
			return CanonicalEvent{}, behaviorErr
		}
		customChanged = customChanged || behaviorChanged
		for key, value := range customAttributes {
			result.Attributes[key] = value
		}
		result.Measurements = boundedMeasurements(input.event.Measurements)
		if titleChanged || customChanged {
			result.IngestFlags = appendFlag(result.IngestFlags, "pii_scrubbed")
		}
	default:
		return CanonicalEvent{}, errors.New("unsupported Event type")
	}
	return result, nil
}

func supportedQueueSchema(version string) bool {
	return version == QueueSchemaVersion || version == PreviousQueueSchemaVersion
}

func supportedEventSchema(version string) bool { return version == "1.0" || version == "0.9" }

func validNavigationType(value string) bool {
	switch value {
	case "navigate", "reload", "back_forward", "prerender", "route_change", "screen_change":
		return true
	default:
		return false
	}
}

func validMobileVitalName(value string) bool {
	switch value {
	case "APP_START_COLD", "APP_START_WARM", "TTID", "TTFD", "SLOW_FRAME_RATE", "FROZEN_FRAME_RATE":
		return true
	default:
		return false
	}
}

func applyDeviceContext(event *CanonicalEvent, device *DeviceContext) {
	// Structured device context from a native SDK supersedes HTTP User-Agent
	// heuristics and keeps Browser empty so native apps do not pollute browser
	// breakdowns.
	event.Browser = ""
	event.BrowserVersion = ""
	if osName, _ := privacy.ScrubString(strings.TrimSpace(device.OSName), 32); osName != "" {
		event.OS = osName
	}
	if osVersion, _ := privacy.ScrubString(strings.TrimSpace(device.OSVersion), 32); osVersion != "" {
		event.OSVersion = osVersion
	}
	if dt := strings.ToLower(strings.TrimSpace(device.DeviceType)); dt != "" {
		event.DeviceType = dt
	}
	if v, _ := privacy.ScrubString(strings.TrimSpace(device.Manufacturer), 64); v != "" {
		event.Attributes["device.manufacturer"] = v
	}
	if v, _ := privacy.ScrubString(strings.TrimSpace(device.Model), 64); v != "" {
		event.Attributes["device.model"] = v
	}
	if device.APILevel != nil && *device.APILevel > 0 {
		event.Attributes["device.api_level"] = strconv.Itoa(*device.APILevel)
	}
	if device.ScreenWidth != nil && device.ScreenHeight != nil && *device.ScreenWidth > 0 && *device.ScreenHeight > 0 {
		event.Attributes["device.screen"] = strconv.Itoa(*device.ScreenWidth) + "x" + strconv.Itoa(*device.ScreenHeight)
	}
	if v, _ := privacy.ScrubString(strings.TrimSpace(device.Locale), 32); v != "" {
		event.Attributes["device.locale"] = v
	}
	if v := strings.ToLower(strings.TrimSpace(device.NetworkType)); v != "" {
		event.Attributes["device.network_type"] = v
	}
}

func applyAppContext(event *CanonicalEvent, app *AppContext) {
	if v, _ := privacy.ScrubString(strings.TrimSpace(app.PackageName), 128); v != "" {
		event.Attributes["app.package_name"] = v
	}
	if v, _ := privacy.ScrubString(strings.TrimSpace(app.VersionName), 64); v != "" {
		event.Attributes["app.version_name"] = v
	}
	if v, _ := privacy.ScrubString(strings.TrimSpace(app.VersionCode), 32); v != "" {
		event.Attributes["app.version_code"] = v
	}
	if v, _ := privacy.ScrubString(strings.TrimSpace(app.BuildType), 32); v != "" {
		event.Attributes["app.build_type"] = v
	}
	if v, _ := privacy.ScrubString(strings.TrimSpace(app.MappingUUID), 64); v != "" {
		event.Attributes["app.mapping_uuid"] = v
	}
	if app.InForeground != nil {
		event.Attributes["app.in_foreground"] = strconv.FormatBool(*app.InForeground)
	}
}

func validMetricName(value string) bool {
	switch value {
	case "LCP", "INP", "CLS", "FCP", "TTFB":
		return true
	default:
		return false
	}
}

func validMetricRating(value string) bool {
	switch value {
	case "good", "needs-improvement", "poor":
		return true
	default:
		return false
	}
}

func validResourceType(value string) bool {
	switch value {
	case "script", "stylesheet", "image", "font", "other":
		return true
	default:
		return false
	}
}

func validAPIMethod(value string) bool {
	switch value {
	case "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS":
		return true
	default:
		return false
	}
}

func validAPIFailure(value string) bool {
	switch value {
	case "", "network", "timeout", "abort", "http":
		return true
	default:
		return false
	}
}

func safeRawEventID(raw json.RawMessage) string {
	var value struct {
		EventID string `json:"event_id"`
	}
	if json.Unmarshal(raw, &value) != nil {
		return ""
	}
	if _, err := uuid.Parse(value.EventID); err != nil {
		return ""
	}
	return value.EventID
}

func urlWithRoute(raw, route string) string {
	parsed, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	parsed.Path = route
	return parsed.String()
}

func deviceType(value useragent.UserAgent) string {
	switch {
	case value.Bot:
		return "bot"
	case value.Tablet:
		return "tablet"
	case value.Mobile:
		return "mobile"
	case value.Desktop:
		return "desktop"
	default:
		return "unknown"
	}
}

func prefixedTags(tags map[string]string) (map[string]string, bool) {
	scrubbed, changed := privacy.ScrubAttributes(tags, 20)
	result := make(map[string]string, len(scrubbed))
	for key, value := range scrubbed {
		result["tag."+key] = value
	}
	return result, changed
}

func boundedMeasurements(measurements map[string]float64) map[string]float64 {
	result := make(map[string]float64, min(len(measurements), 20))
	for key, value := range measurements {
		if len(result) >= 20 {
			break
		}
		if key == "" {
			continue
		}
		if len(key) > 64 {
			key = key[:64]
		}
		result[key] = value
	}
	return result
}

func scrubBreadcrumbs(breadcrumbs []Breadcrumb) ([]string, bool) {
	result := make([]string, 0, min(len(breadcrumbs), 50))
	changed := len(breadcrumbs) > 50
	for _, breadcrumb := range breadcrumbs {
		if len(result) >= 50 {
			break
		}
		breadcrumb.Category, _ = privacy.ScrubString(breadcrumb.Category, 64)
		var messageChanged, dataChanged bool
		breadcrumb.Message, messageChanged = privacy.ScrubString(breadcrumb.Message, 512)
		breadcrumb.Data, dataChanged = privacy.ScrubAttributes(breadcrumb.Data, 20)
		changed = changed || messageChanged || dataChanged
		encoded, err := json.Marshal(breadcrumb)
		if err == nil {
			result = append(result, string(encoded))
		}
	}
	return result, changed
}

func appendFlag(flags []string, value string) []string {
	for _, current := range flags {
		if current == value {
			return flags
		}
	}
	return append(flags, value)
}
