package ingestservice

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/metadata"
)

func TestHandlerAllowsOriginlessRequestsForNativeMobileProjects(t *testing.T) {
	for _, tc := range []struct {
		platform metadata.SDKPlatform
		sdkName  string
		key      string
	}{
		{platform: metadata.SDKPlatformAndroid, sdkName: "openrum-android", key: "orr_pk_android"},
		{platform: metadata.SDKPlatformIOS, sdkName: "openrum-ios", key: "orr_pk_ios"},
		{platform: metadata.SDKPlatformReactNative, sdkName: "@openrum/react-native", key: "orr_pk_rn"},
		{platform: metadata.SDKPlatformHarmonyOS, sdkName: "openrum-harmonyos", key: "orr_pk_harmonyos"},
		{platform: metadata.SDKPlatformFlutter, sdkName: "openrum-flutter", key: "orr_pk_flutter"},
		{platform: metadata.SDKPlatformWeChatMiniProgram, sdkName: "@openrum/wechat-miniprogram", key: "orr_pk_wxmp"},
	} {
		t.Run(string(tc.platform), func(t *testing.T) {
			projectID := uuid.New()
			orgID := uuid.New()
			access := metadata.ProjectKeyAccess{
				Project: metadata.Project{
					ID:             projectID,
					OrganizationID: orgID,
					SDKPlatform:    tc.platform,
					AllowedOrigins: []string{},
					Environment:    "production",
					Environments:   []string{"production"},
					Status:         metadata.ProjectStatusActive,
				},
			}
			authenticator := &fakeAuthenticator{access: access}
			acceptor := &fakeAcceptor{}
			handler := NewHandler(authenticator, fakeLimiter{allowIP: true, allowProject: true}, acceptor, zerolog.Nop())

			body := []byte(`{
				"schema_version":"1.0",
				"sent_at":"2026-12-18T11:00:00Z",
				"sdk":{"name":"` + tc.sdkName + `","version":"0.1.0"},
				"context":{
					"environment":"production",
					"session_id":"11111111-1111-4111-8111-111111111111",
					"page_id":"22222222-2222-4222-8222-222222222222",
					"anonymous_user_id":"anon-1",
					"page":{"url":"app://com.example.shop/home"}
				},
				"events":[{
					"event_id":"33333333-3333-4333-8333-333333333333",
					"type":"page_view",
					"timestamp":"2026-12-18T10:59:58Z",
					"navigation_type":"screen_change"
				}]
			}`)

			// 1. Originless native request succeeds without CORS headers.
			req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/ingest/v1/envelope", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-OpenRUM-Key", tc.key)
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)
			if res.Code != http.StatusAccepted {
				t.Fatalf("expected 202 for originless native request, got %d body=%s", res.Code, res.Body.String())
			}
			if got := res.Header().Get("Access-Control-Allow-Origin"); got != "" {
				t.Fatalf("expected no CORS header on originless native response, got %q", got)
			}

			// 2. Browser request carrying an unauthorized Origin is still rejected.
			reqWithOrigin := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/ingest/v1/envelope", bytes.NewReader(body))
			reqWithOrigin.Header.Set("Content-Type", "application/json")
			reqWithOrigin.Header.Set("X-OpenRUM-Key", tc.key)
			reqWithOrigin.Header.Set("Origin", "https://evil.example.com")
			resWithOrigin := httptest.NewRecorder()
			handler.ServeHTTP(resWithOrigin, reqWithOrigin)
			if resWithOrigin.Code != http.StatusForbidden {
				t.Fatalf("expected 403 when native project receives disallowed Origin, got %d body=%s", resWithOrigin.Code, resWithOrigin.Body.String())
			}
		})
	}
}
