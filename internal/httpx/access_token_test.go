package httpx

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"openrum/internal/metadata"
)

type stubAccessTokens struct {
	principal metadata.AccessTokenPrincipal
	err       error
}

func (stub stubAccessTokens) Authenticate(_ context.Context, secret string) (metadata.AccessTokenPrincipal, error) {
	if stub.err != nil {
		return metadata.AccessTokenPrincipal{}, stub.err
	}
	if secret != "orpat_good" {
		return metadata.AccessTokenPrincipal{}, metadata.ErrInvalidAccessToken
	}
	return stub.principal, nil
}

type stubTokenLimiter struct{ allow bool }

func (stub stubTokenLimiter) Allow(context.Context, metadata.AccessTokenPrincipal) bool {
	return stub.allow
}

func TestRequireAccessToken(t *testing.T) {
	principal := metadata.AccessTokenPrincipal{TokenID: uuid.New(), UserID: uuid.New(), Scopes: []metadata.AccessTokenScope{metadata.ScopeRead}}
	perform := func(tokens stubAccessTokens, limiter AccessTokenRateLimiter, authorization string, withCookie bool) *httptest.ResponseRecorder {
		handler := RequireAccessToken(tokens, limiter)(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			got, ok := AccessTokenFromContext(request.Context())
			if !ok || got.TokenID != principal.TokenID {
				t.Fatalf("principal=%+v ok=%v", got, ok)
			}
			writer.WriteHeader(http.StatusNoContent)
		}))
		request := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/mcp", nil)
		if authorization != "" {
			request.Header.Set("Authorization", authorization)
		}
		if withCookie {
			request.AddCookie(&http.Cookie{Name: "openrum_session", Value: "session"})
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		return response
	}
	tokens := stubAccessTokens{principal: principal}
	if response := perform(tokens, stubTokenLimiter{allow: true}, "Bearer orpat_good", false); response.Code != http.StatusNoContent {
		t.Fatalf("valid token status=%d body=%s", response.Code, response.Body.String())
	}
	// A session cookie alone never reaches token routes.
	if response := perform(tokens, nil, "", true); response.Code != http.StatusUnauthorized || response.Header().Get("WWW-Authenticate") == "" {
		t.Fatalf("cookie only status=%d", response.Code)
	}
	if response := perform(tokens, nil, "Bearer orpat_revoked", false); response.Code != http.StatusUnauthorized ||
		!strings.Contains(response.Body.String(), "INVALID_ACCESS_TOKEN") || !strings.Contains(response.Header().Get("WWW-Authenticate"), "invalid_token") {
		t.Fatalf("invalid token status=%d body=%s", response.Code, response.Body.String())
	}
	if response := perform(tokens, nil, "Basic orpat_good", false); response.Code != http.StatusUnauthorized {
		t.Fatalf("basic scheme status=%d", response.Code)
	}
	if response := perform(tokens, stubTokenLimiter{allow: false}, "Bearer orpat_good", false); response.Code != http.StatusTooManyRequests || response.Header().Get("Retry-After") == "" {
		t.Fatalf("limited status=%d", response.Code)
	}
	if response := perform(stubAccessTokens{err: errors.New("database down")}, nil, "Bearer orpat_good", false); response.Code != http.StatusInternalServerError {
		t.Fatalf("store failure status=%d", response.Code)
	}
}
