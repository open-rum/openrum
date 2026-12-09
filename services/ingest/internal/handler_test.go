package ingestservice

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/clientip"
	"openrum/internal/geo"
	"openrum/internal/geo/ipdb"
	"openrum/internal/httpx"
	"openrum/internal/ingest"
	"openrum/internal/metadata"
)

type fakeAuthenticator struct {
	access metadata.ProjectKeyAccess
	err    error
	calls  int
}

func (authenticator *fakeAuthenticator) Authenticate(context.Context, string) (metadata.ProjectKeyAccess, error) {
	authenticator.calls++
	return authenticator.access, authenticator.err
}

type fakeLimiter struct {
	allowIP      bool
	allowProject bool
}

func (limiter fakeLimiter) AllowIP(context.Context, string) bool { return limiter.allowIP }
func (limiter fakeLimiter) AllowProject(context.Context, uuid.UUID, ingest.ProjectQuota, string) bool {
	return limiter.allowProject
}

type fakeAcceptor struct {
	accepted *AcceptedEnvelope
	err      error
}

type fakeStoragePressureGate struct{ blocked bool }

func (gate fakeStoragePressureGate) HardStop() bool { return gate.blocked }

type fakeConnectionStatus struct {
	sdkSeen    []time.Time
	received   []time.Time
	queryable  []time.Time
	rejections []ingest.RejectReason
	err        error
}

func (status *fakeConnectionStatus) MarkSDKSeen(_ context.Context, _ uuid.UUID, at time.Time) error {
	status.sdkSeen = append(status.sdkSeen, at)
	return status.err
}

func (status *fakeConnectionStatus) MarkEventReceived(_ context.Context, _ uuid.UUID, at time.Time) error {
	status.received = append(status.received, at)
	return status.err
}

func (status *fakeConnectionStatus) MarkEventQueryable(_ context.Context, _ uuid.UUID, at time.Time) error {
	status.queryable = append(status.queryable, at)
	return status.err
}

func (status *fakeConnectionStatus) MarkRejected(_ context.Context, _ uuid.UUID, _ time.Time, reason ingest.RejectReason) error {
	status.rejections = append(status.rejections, reason)
	return status.err
}

func (acceptor *fakeAcceptor) Accept(_ context.Context, envelope AcceptedEnvelope) (Acceptance, error) {
	acceptor.accepted = &envelope
	if acceptor.err != nil {
		return Acceptance{}, acceptor.err
	}
	return Acceptance{Accepted: len(envelope.Envelope.Events), Rejected: envelope.Rejected}, nil
}

func TestHandlerAcceptsValidatedIdentityAndGzipEnvelopes(t *testing.T) {
	for _, compressed := range []bool{false, true} {
		t.Run(map[bool]string{false: "identity", true: "gzip"}[compressed], func(t *testing.T) {
			authenticator, acceptor, router := testHandler(t, nil)
			body := validEnvelope(t)
			request := ingestRequest(body)
			if compressed {
				request = ingestRequest(gzipData(t, body))
				request.Header.Set("Content-Encoding", "gzip")
			}
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if response.Code != http.StatusAccepted {
				t.Fatalf("status = %d body=%s", response.Code, response.Body.String())
			}
			if authenticator.calls != 1 || acceptor.accepted == nil || len(acceptor.accepted.Envelope.Events) != 5 {
				t.Fatalf("auth calls=%d accepted=%+v", authenticator.calls, acceptor.accepted)
			}
			if response.Header().Get("Access-Control-Allow-Origin") != "https://shop.example.com" {
				t.Fatalf("CORS origin = %q", response.Header().Get("Access-Control-Allow-Origin"))
			}
		})
	}
}

func TestHandlerDropsWithoutRetryWhenStorageHardStopIsActive(t *testing.T) {
	authenticator := &fakeAuthenticator{}
	acceptor := &fakeAcceptor{}
	handler := NewHandler(
		authenticator,
		fakeLimiter{allowIP: false, allowProject: false},
		acceptor,
		zerolog.Nop(),
		WithStoragePressureGate(fakeStoragePressureGate{blocked: true}),
	)
	response := httptest.NewRecorder()

	testRouter(handler).ServeHTTP(response, ingestRequest(validEnvelope(t)))

	if response.Code != http.StatusAccepted || authenticator.calls != 0 || acceptor.accepted != nil {
		t.Fatalf("status=%d auth_calls=%d accepted=%+v body=%s", response.Code, authenticator.calls, acceptor.accepted, response.Body.String())
	}
	if response.Header().Get("X-OpenRUM-Storage-Pressure") != "hard-stop" ||
		response.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("headers=%v", response.Header())
	}
	var result Acceptance
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil || result.Accepted != 0 {
		t.Fatalf("result=%+v err=%v", result, err)
	}
}

// recordingLimiter captures the identity the handler keyed the limit on.
type recordingLimiter struct {
	seen []string
}

func (limiter *recordingLimiter) AllowIP(_ context.Context, address string) bool {
	limiter.seen = append(limiter.seen, address)
	return true
}

func (limiter *recordingLimiter) AllowProject(
	context.Context, uuid.UUID, ingest.ProjectQuota, string,
) bool {
	return true
}

func TestHandlerRateLimitIdentityFollowsTheDeclaredEdge(t *testing.T) {
	declared, err := clientip.New([]string{"10.0.0.0/8"})
	if err != nil {
		t.Fatalf("new resolver: %v", err)
	}
	for _, testCase := range []struct {
		name       string
		resolver   *clientip.Resolver
		remoteAddr string
		forwarded  string
		want       string
	}{
		// Without a declared edge the header is ignored outright, so every
		// caller behind a shared proxy still keys on the proxy.
		{
			name:       "no edge declared",
			resolver:   nil,
			remoteAddr: "10.1.2.3:4321",
			forwarded:  "203.0.113.7",
			want:       "10.1.2.3",
		},
		{
			name:       "edge declared and peer is the edge",
			resolver:   declared,
			remoteAddr: "10.1.2.3:4321",
			forwarded:  "1.1.1.1, 203.0.113.7",
			want:       "203.0.113.7",
		},
		// A caller that reaches the handler directly cannot pick its identity
		// by sending the header itself.
		{
			name:       "edge declared but caller is direct",
			resolver:   declared,
			remoteAddr: "198.51.100.4:4321",
			forwarded:  "203.0.113.7",
			want:       "198.51.100.4",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			authenticator := &fakeAuthenticator{access: metadata.ProjectKeyAccess{Project: metadata.Project{
				ID: uuid.MustParse("00000000-0000-4000-8000-000000000001"), Environment: "production",
				AllowedOrigins: []string{"https://shop.example.com"}, Status: metadata.ProjectStatusActive,
			}}}
			acceptor := &fakeAcceptor{}
			limiter := &recordingLimiter{}
			options := []HandlerOption{}
			if testCase.resolver != nil {
				options = append(options, WithClientIPResolver(testCase.resolver))
			}
			handler := NewHandler(authenticator, limiter, acceptor, zerolog.Nop(), options...)
			request := ingestRequest(validEnvelope(t))
			request.RemoteAddr = testCase.remoteAddr
			request.Header.Set("X-Forwarded-For", testCase.forwarded)

			testRouter(handler).ServeHTTP(httptest.NewRecorder(), request)

			if len(limiter.seen) != 1 || limiter.seen[0] != testCase.want {
				t.Fatalf("rate limit identity = %v, want [%s]", limiter.seen, testCase.want)
			}
			if acceptor.accepted == nil {
				t.Fatal("envelope was not accepted")
			}
			// The stored address has to agree with the one that was limited, or
			// an investigation would chase a caller that was never throttled.
			if acceptor.accepted.ClientIP != testCase.want {
				t.Fatalf("stored client IP = %q, want %q", acceptor.accepted.ClientIP, testCase.want)
			}
		})
	}
}

func TestHandlerOnlyTrustsTheCountryHeaderBehindADeclaredProxy(t *testing.T) {
	resolver, err := geo.New("CF-IPCountry", []string{"10.0.0.0/8"})
	if err != nil {
		t.Fatalf("new resolver: %v", err)
	}
	for _, testCase := range []struct {
		name       string
		remoteAddr string
		want       string
	}{
		// The peer address is the only thing a caller cannot forge, so it alone
		// decides whether the forwarded country is believable.
		{name: "behind the proxy", remoteAddr: "10.1.2.3:4321", want: "JP"},
		{name: "direct caller", remoteAddr: "203.0.113.10:4321", want: geo.Unknown},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			authenticator := &fakeAuthenticator{access: metadata.ProjectKeyAccess{Project: metadata.Project{
				ID: uuid.MustParse("00000000-0000-4000-8000-000000000001"), Environment: "production",
				AllowedOrigins: []string{"https://shop.example.com"}, Status: metadata.ProjectStatusActive,
			}}}
			acceptor := &fakeAcceptor{}
			handler := NewHandler(authenticator, fakeLimiter{allowIP: true, allowProject: true}, acceptor,
				zerolog.Nop(), WithGeoResolver(resolver))
			request := ingestRequest(validEnvelope(t))
			request.RemoteAddr = testCase.remoteAddr
			request.Header.Set("CF-IPCountry", "JP")

			testRouter(handler).ServeHTTP(httptest.NewRecorder(), request)

			if acceptor.accepted == nil {
				t.Fatal("envelope was not accepted")
			}
			if acceptor.accepted.ClientCountry != testCase.want {
				t.Fatalf("country = %q, want %q", acceptor.accepted.ClientCountry, testCase.want)
			}
		})
	}
}

func TestHandlerResolvesTheCountryFromTheClientAddressTheRateLimiterUses(t *testing.T) {
	table, err := ipdb.Embedded()
	if err != nil {
		t.Fatalf("embedded table: %v", err)
	}
	countries, err := geo.New("CF-IPCountry", []string{"10.0.0.0/8"})
	if err != nil {
		t.Fatalf("new resolver: %v", err)
	}
	countries.WithLookup(table)
	callers, err := clientip.New([]string{"10.0.0.0/8"})
	if err != nil {
		t.Fatalf("new client resolver: %v", err)
	}
	for _, testCase := range []struct {
		name, remoteAddr, forwarded, header, want string
	}{
		{name: "direct public caller", remoteAddr: "1.0.1.1:4321", want: "CN"},
		{name: "forwarded by a declared proxy", remoteAddr: "10.0.0.5:4321", forwarded: "133.242.0.1", want: "JP"},
		// The leftmost hop is whatever the caller wrote; only the hop the
		// declared proxy appended identifies the caller.
		{name: "spoofed hop behind a declared proxy", remoteAddr: "10.0.0.5:4321", forwarded: "1.0.1.1, 81.2.69.142", want: "GB"},
		// An undeclared peer cannot move itself to another country.
		{name: "forged header from an undeclared peer", remoteAddr: "81.2.69.142:4321", forwarded: "1.0.1.1", want: "GB"},
		{name: "forged country from an undeclared peer", remoteAddr: "81.2.69.142:4321", header: "JP", want: "GB"},
		{name: "country header from a declared proxy", remoteAddr: "10.0.0.5:4321", forwarded: "1.0.1.1", header: "JP", want: "JP"},
		{name: "proxy that sees no caller", remoteAddr: "10.0.0.5:4321", want: geo.Unknown},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			authenticator := &fakeAuthenticator{access: metadata.ProjectKeyAccess{Project: metadata.Project{
				ID: uuid.MustParse("00000000-0000-4000-8000-000000000001"), Environment: "production",
				AllowedOrigins: []string{"https://shop.example.com"}, Status: metadata.ProjectStatusActive,
			}}}
			acceptor := &fakeAcceptor{}
			handler := NewHandler(authenticator, fakeLimiter{allowIP: true, allowProject: true}, acceptor,
				zerolog.Nop(), WithGeoResolver(countries), WithClientIPResolver(callers))
			request := ingestRequest(validEnvelope(t))
			request.RemoteAddr = testCase.remoteAddr
			if testCase.forwarded != "" {
				request.Header.Set("X-Forwarded-For", testCase.forwarded)
			}
			if testCase.header != "" {
				request.Header.Set("CF-IPCountry", testCase.header)
			}

			testRouter(handler).ServeHTTP(httptest.NewRecorder(), request)

			if acceptor.accepted == nil {
				t.Fatal("envelope was not accepted")
			}
			if acceptor.accepted.ClientCountry != testCase.want {
				t.Fatalf("country = %q, want %q", acceptor.accepted.ClientCountry, testCase.want)
			}
		})
	}
}

func TestHandlerStoresAnUnknownCountryWithoutAResolver(t *testing.T) {
	_, acceptor, router := testHandler(t, nil)
	request := ingestRequest(validEnvelope(t))
	request.Header.Set("CF-IPCountry", "JP")

	router.ServeHTTP(httptest.NewRecorder(), request)

	if acceptor.accepted == nil || acceptor.accepted.ClientCountry != geo.Unknown {
		t.Fatalf("accepted = %+v, want country %q", acceptor.accepted, geo.Unknown)
	}
}

func TestHandlerRejectsAuthOriginRateAndSchemaFailures(t *testing.T) {
	tests := []struct {
		name       string
		configure  func(*fakeAuthenticator, *fakeLimiter, *http.Request)
		body       []byte
		wantStatus int
		wantCode   string
		wantScope  string
		wantLimit  string
	}{
		{name: "missing key", configure: func(_ *fakeAuthenticator, _ *fakeLimiter, request *http.Request) { request.Header.Del("X-OpenRUM-Key") }, wantStatus: 401, wantCode: "INVALID_KEY"},
		{name: "invalid key", configure: func(auth *fakeAuthenticator, _ *fakeLimiter, _ *http.Request) {
			auth.err = metadata.ErrInvalidProjectKey
		}, wantStatus: 401, wantCode: "INVALID_KEY"},
		{name: "origin", configure: func(_ *fakeAuthenticator, _ *fakeLimiter, request *http.Request) {
			request.Header.Set("Origin", "https://evil.example")
		}, wantStatus: 403, wantCode: "ORIGIN_REJECTED"},
		{name: "ip rate", configure: func(_ *fakeAuthenticator, limiter *fakeLimiter, _ *http.Request) { limiter.allowIP = false }, wantStatus: 429, wantCode: "RATE_LIMITED", wantScope: "ip", wantLimit: "1000"},
		{name: "project rate", configure: func(_ *fakeAuthenticator, limiter *fakeLimiter, _ *http.Request) { limiter.allowProject = false }, wantStatus: 429, wantCode: "RATE_LIMITED", wantScope: "project", wantLimit: "5000"},
		{name: "schema", body: []byte(`{"schema_version":"invalid"}`), wantStatus: 400, wantCode: "INVALID_ENVELOPE"},
		// Only the four fixed environments are accepted; anything else is rejected.
		{name: "environment", body: bytes.ReplaceAll(validEnvelope(t), []byte(`"environment": "production"`), []byte(`"environment": "canary"`)), wantStatus: 400, wantCode: "ENVIRONMENT_MISMATCH"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			authenticator, _, _ := testHandler(t, nil)
			limiter := &fakeLimiter{allowIP: true, allowProject: true}
			acceptor := &fakeAcceptor{}
			handler := NewHandler(authenticator, limiter, acceptor, zerolog.Nop())
			router := testRouter(handler)
			body := test.body
			if body == nil {
				body = validEnvelope(t)
			}
			request := ingestRequest(body)
			if test.configure != nil {
				test.configure(authenticator, limiter, request)
			}
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			assertError(t, response, test.wantStatus, test.wantCode)
			if test.wantStatus == http.StatusTooManyRequests && response.Header().Get("Retry-After") != "1" {
				t.Fatalf("Retry-After = %q", response.Header().Get("Retry-After"))
			}
			if scope := response.Header().Get("X-OpenRUM-RateLimit-Scope"); scope != test.wantScope {
				t.Fatalf("X-OpenRUM-RateLimit-Scope = %q, want %q", scope, test.wantScope)
			}
			if limit := response.Header().Get("X-OpenRUM-RateLimit-Limit"); limit != test.wantLimit {
				t.Fatalf("X-OpenRUM-RateLimit-Limit = %q, want %q", limit, test.wantLimit)
			}
			if test.wantScope == "project" && !strings.Contains(response.Header().Get("Access-Control-Expose-Headers"), "X-OpenRUM-RateLimit-Scope") {
				t.Fatalf("rate-limit diagnostics are not exposed through CORS: %q", response.Header().Get("Access-Control-Expose-Headers"))
			}
		})
	}
}

func TestHandlerAcceptsAnyRegisteredProjectEnvironment(t *testing.T) {
	authenticator, acceptor, _ := testHandler(t, nil)
	authenticator.access.Project.Environments = []string{"production", "staging"}
	handler := NewHandler(authenticator, fakeLimiter{allowIP: true, allowProject: true}, acceptor, zerolog.Nop())
	body := bytes.ReplaceAll(validEnvelope(t), []byte(`"environment": "production"`), []byte(`"environment": "staging"`))
	response := httptest.NewRecorder()

	testRouter(handler).ServeHTTP(response, ingestRequest(body))

	if response.Code != http.StatusAccepted {
		t.Fatalf("status = %d, want %d: %s", response.Code, http.StatusAccepted, response.Body.String())
	}
	if acceptor.accepted == nil || acceptor.accepted.Envelope.Context.Environment != "staging" {
		t.Fatalf("accepted environment = %+v, want staging", acceptor.accepted)
	}
}

func TestHandlerBoundsBodiesAndCompression(t *testing.T) {
	tests := []struct {
		name       string
		body       []byte
		encoding   string
		mediaType  string
		wantStatus int
		wantCode   string
	}{
		{name: "raw too large", body: bytes.Repeat([]byte("x"), 1024*1024+1), wantStatus: 413, wantCode: "PAYLOAD_TOO_LARGE"},
		{name: "compressed too large", body: bytes.Repeat([]byte("x"), 256*1024+1), encoding: "gzip", wantStatus: 413, wantCode: "PAYLOAD_TOO_LARGE"},
		{name: "decompression bomb", body: gzipData(t, bytes.Repeat([]byte("x"), 1024*1024+1)), encoding: "gzip", wantStatus: 413, wantCode: "PAYLOAD_TOO_LARGE"},
		{name: "ratio bomb", body: gzipData(t, bytes.Repeat([]byte("x"), 512*1024)), encoding: "gzip", wantStatus: 413, wantCode: "PAYLOAD_TOO_LARGE"},
		{name: "bad gzip", body: []byte("not gzip"), encoding: "gzip", wantStatus: 400, wantCode: "INVALID_COMPRESSION"},
		{name: "unsupported encoding", body: validEnvelope(t), encoding: "br", wantStatus: 415, wantCode: "UNSUPPORTED_ENCODING"},
		{name: "unsupported media", body: validEnvelope(t), mediaType: "text/plain", wantStatus: 415, wantCode: "UNSUPPORTED_MEDIA_TYPE"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, _, router := testHandler(t, nil)
			request := ingestRequest(test.body)
			if test.encoding != "" {
				request.Header.Set("Content-Encoding", test.encoding)
			}
			if test.mediaType != "" {
				request.Header.Set("Content-Type", test.mediaType)
			}
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			assertError(t, response, test.wantStatus, test.wantCode)
		})
	}
}

func TestHandlerPreflightAndQueueFailure(t *testing.T) {
	authenticator, acceptor, router := testHandler(t, ErrDurableQueueUnavailable)
	preflight := httptest.NewRequestWithContext(context.Background(), http.MethodOptions, "/ingest/v1/envelope", nil)
	preflight.Header.Set("Origin", "https://unconfigured.example")
	preflightResponse := httptest.NewRecorder()
	router.ServeHTTP(preflightResponse, preflight)
	if preflightResponse.Code != http.StatusNoContent || authenticator.calls != 0 {
		t.Fatalf("preflight status=%d auth calls=%d", preflightResponse.Code, authenticator.calls)
	}

	response := httptest.NewRecorder()
	router.ServeHTTP(response, ingestRequest(validEnvelope(t)))
	assertError(t, response, http.StatusServiceUnavailable, "INGEST_UNAVAILABLE")
	if response.Header().Get("Retry-After") != "1" || acceptor.accepted == nil {
		t.Fatalf("Retry-After=%q accepted=%+v", response.Header().Get("Retry-After"), acceptor.accepted)
	}
	acceptor.err = nil
	retryResponse := httptest.NewRecorder()
	router.ServeHTTP(retryResponse, ingestRequest(validEnvelope(t)))
	if retryResponse.Code != http.StatusAccepted {
		t.Fatalf("retry status=%d body=%s", retryResponse.Code, retryResponse.Body.String())
	}
}

func TestHandlerAdvancesConnectionStatusAtDurabilityBoundaries(t *testing.T) {
	authenticator, acceptor, _ := testHandler(t, nil)
	status := &fakeConnectionStatus{}
	clock := time.Date(2026, 9, 2, 10, 0, 0, 0, time.UTC)
	handler := NewHandler(authenticator, fakeLimiter{allowIP: true, allowProject: true}, acceptor, zerolog.Nop(), WithConnectionStatus(status))
	handler.now = func() time.Time { return clock }
	response := httptest.NewRecorder()
	testRouter(handler).ServeHTTP(response, ingestRequest(validEnvelope(t)))
	if response.Code != http.StatusAccepted || len(status.sdkSeen) != 1 || len(status.received) != 1 || len(status.rejections) != 0 {
		t.Fatalf("status=%d SDK=%v received=%v rejections=%v", response.Code, status.sdkSeen, status.received, status.rejections)
	}
	if len(status.queryable) != 0 {
		t.Fatal("Ingest must not report ClickHouse queryability")
	}

	status = &fakeConnectionStatus{}
	handler = NewHandler(authenticator, fakeLimiter{allowIP: true, allowProject: true}, acceptor, zerolog.Nop(), WithConnectionStatus(status))
	request := ingestRequest(validEnvelope(t))
	request.Header.Set("Origin", "https://wrong.example")
	response = httptest.NewRecorder()
	testRouter(handler).ServeHTTP(response, request)
	if response.Code != http.StatusForbidden || len(status.sdkSeen) != 1 || len(status.received) != 0 ||
		len(status.rejections) != 1 || status.rejections[0] != ingest.RejectOriginRejected {
		t.Fatalf("status=%d SDK=%v received=%v rejections=%v", response.Code, status.sdkSeen, status.received, status.rejections)
	}

	status = &fakeConnectionStatus{err: context.DeadlineExceeded}
	handler = NewHandler(authenticator, fakeLimiter{allowIP: true, allowProject: true}, acceptor, zerolog.Nop(), WithConnectionStatus(status))
	response = httptest.NewRecorder()
	testRouter(handler).ServeHTTP(response, ingestRequest(validEnvelope(t)))
	if response.Code != http.StatusAccepted {
		t.Fatalf("best-effort status tracking changed ingest response: %d", response.Code)
	}
}

func TestHandlerReturnsPartialAndSkipsKafkaWhenEveryEventIsInvalid(t *testing.T) {
	_, acceptor, router := testHandler(t, nil)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, ingestRequest(envelopeWithInvalidEvents(t, 1)))
	if response.Code != http.StatusMultiStatus || acceptor.accepted == nil || len(acceptor.accepted.Envelope.Events) != 4 {
		t.Fatalf("partial status=%d accepted=%+v body=%s", response.Code, acceptor.accepted, response.Body.String())
	}
	var partial Acceptance
	if err := json.Unmarshal(response.Body.Bytes(), &partial); err != nil {
		t.Fatal(err)
	}
	if partial.Accepted != 4 || len(partial.Rejected) != 1 {
		t.Fatalf("partial=%+v", partial)
	}

	_, acceptor, router = testHandler(t, nil)
	response = httptest.NewRecorder()
	router.ServeHTTP(response, ingestRequest(envelopeWithInvalidEvents(t, 5)))
	if response.Code != http.StatusMultiStatus || acceptor.accepted != nil {
		t.Fatalf("all-invalid status=%d accepted=%+v body=%s", response.Code, acceptor.accepted, response.Body.String())
	}
	var allInvalid Acceptance
	if err := json.Unmarshal(response.Body.Bytes(), &allInvalid); err != nil {
		t.Fatal(err)
	}
	if allInvalid.Accepted != 0 || len(allInvalid.Rejected) != 5 {
		t.Fatalf("all-invalid=%+v", allInvalid)
	}
}

func FuzzHandlerEnvelope(f *testing.F) {
	fixture := validEnvelopeForFuzz(f)
	f.Add(fixture, false)
	f.Add([]byte(`{"events":[]}`), false)
	f.Add([]byte("not gzip"), true)
	f.Fuzz(func(t *testing.T, body []byte, compressed bool) {
		if len(body) > 2*1024*1024 {
			t.Skip()
		}
		_, _, router := testHandler(t, nil)
		if compressed {
			body = gzipData(t, body)
		}
		request := ingestRequest(body)
		if compressed {
			request.Header.Set("Content-Encoding", "gzip")
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Code >= 500 {
			t.Fatalf("unexpected status %d for %d bytes", response.Code, len(body))
		}
	})
}

func testHandler(t testing.TB, acceptErr error) (*fakeAuthenticator, *fakeAcceptor, http.Handler) {
	t.Helper()
	authenticator := &fakeAuthenticator{access: metadata.ProjectKeyAccess{
		Project: metadata.Project{
			ID:             uuid.MustParse("00000000-0000-4000-8000-000000000001"),
			Environment:    "production",
			AllowedOrigins: []string{"https://shop.example.com", "http://localhost:5173"},
			Status:         metadata.ProjectStatusActive,
		},
	}}
	acceptor := &fakeAcceptor{err: acceptErr}
	handler := NewHandler(authenticator, fakeLimiter{allowIP: true, allowProject: true}, acceptor, zerolog.Nop())
	return authenticator, acceptor, testRouter(handler)
}

func testRouter(handler *Handler) http.Handler {
	router := httpx.NewRouter(zerolog.Nop())
	router.Handle("POST /ingest/v1/envelope", handler)
	router.Handle("OPTIONS /ingest/v1/envelope", handler)
	return router
}

func ingestRequest(body []byte) *http.Request {
	request := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/ingest/v1/envelope", bytes.NewReader(body))
	request.RemoteAddr = "203.0.113.10:4321"
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Origin", "https://shop.example.com")
	request.Header.Set("X-OpenRUM-Key", "orr_pk_valid")
	return request
}

func validEnvelope(t testing.TB) []byte {
	t.Helper()
	_, filename, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("resolve fixture path")
	}
	contents, err := os.ReadFile(filepath.Join(filepath.Dir(filename), "..", "..", "..", "packages", "protocol", "fixtures", "valid-all-events.json"))
	if err != nil {
		t.Fatal(err)
	}
	return contents
}

func validEnvelopeForFuzz(f *testing.F) []byte {
	f.Helper()
	return validEnvelope(f)
}

func gzipData(t testing.TB, body []byte) []byte {
	t.Helper()
	var output bytes.Buffer
	writer := gzip.NewWriter(&output)
	if _, err := writer.Write(body); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return output.Bytes()
}

func assertError(t *testing.T, response *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if response.Code != status {
		t.Fatalf("status=%d want=%d body=%s", response.Code, status, response.Body.String())
	}
	var payload struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Error.Code != code {
		t.Fatalf("code=%q want=%q body=%s", payload.Error.Code, code, response.Body.String())
	}
}

type discardAcceptor struct{}

func (discardAcceptor) Accept(_ context.Context, envelope AcceptedEnvelope) (Acceptance, error) {
	return Acceptance{Accepted: len(envelope.Envelope.Events), Rejected: envelope.Rejected}, nil
}

// BenchmarkHandlerCountryResolution compares a full envelope request with the
// trusted-header resolver alone (the behaviour before the built-in database)
// against the same request also consulting the embedded IP table.
func BenchmarkHandlerCountryResolution(b *testing.B) {
	table, err := ipdb.Embedded()
	if err != nil {
		b.Fatal(err)
	}
	body := validEnvelope(b)
	callers, err := clientip.New([]string{"10.0.0.0/8"})
	if err != nil {
		b.Fatal(err)
	}
	for _, variant := range []struct {
		name     string
		database bool
	}{{name: "header-only", database: false}, {name: "ip-database", database: true}} {
		b.Run(variant.name, func(b *testing.B) {
			countries, err := geo.New("CF-IPCountry", []string{"10.0.0.0/8"})
			if err != nil {
				b.Fatal(err)
			}
			if variant.database {
				countries.WithLookup(table)
			}
			authenticator := &fakeAuthenticator{access: metadata.ProjectKeyAccess{Project: metadata.Project{
				ID: uuid.MustParse("00000000-0000-4000-8000-000000000001"), Environment: "production",
				AllowedOrigins: []string{"https://shop.example.com"}, Status: metadata.ProjectStatusActive,
			}}}
			router := testRouter(NewHandler(authenticator, fakeLimiter{allowIP: true, allowProject: true}, discardAcceptor{},
				zerolog.Nop(), WithGeoResolver(countries), WithClientIPResolver(callers)))
			b.ReportAllocs()
			b.SetBytes(int64(len(body)))
			b.ResetTimer()
			b.RunParallel(func(pb *testing.PB) {
				for pb.Next() {
					request := ingestRequest(body)
					request.RemoteAddr = "10.0.0.5:4321"
					request.Header.Set("X-Forwarded-For", "133.242.0.1")
					response := httptest.NewRecorder()
					router.ServeHTTP(response, request)
					if response.Code != http.StatusAccepted && response.Code != http.StatusMultiStatus {
						b.Fatalf("status %d", response.Code)
					}
				}
			})
		})
	}
}
