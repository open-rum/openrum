package httpx

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"openrum/internal/metadata"
)

type accessTokenContextKey struct{}

type AccessTokenAuthenticator interface {
	Authenticate(context.Context, string) (metadata.AccessTokenPrincipal, error)
}

// AccessTokenRateLimiter counts requests per token. Allow returns false once a
// token is over its budget for the current window.
type AccessTokenRateLimiter interface {
	Allow(context.Context, metadata.AccessTokenPrincipal) bool
}

// RequireAccessToken admits only `Authorization: Bearer orpat_…` personal
// access tokens. Sessions are not accepted, so a browser cannot reach these
// routes with its ambient cookie, and CSRF does not apply. Handlers remain
// responsible for authorizing each Project and action with auth.AuthorizeToken.
func RequireAccessToken(tokens AccessTokenAuthenticator, limiter AccessTokenRateLimiter) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			scheme, secret, found := strings.Cut(strings.TrimSpace(request.Header.Get("Authorization")), " ")
			if !found || !strings.EqualFold(scheme, "Bearer") {
				writer.Header().Set("WWW-Authenticate", `Bearer realm="openrum"`)
				WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "A personal access token is required.")
				return
			}
			principal, err := tokens.Authenticate(request.Context(), strings.TrimSpace(secret))
			if err != nil {
				if errors.Is(err, metadata.ErrInvalidAccessToken) {
					writer.Header().Set("WWW-Authenticate", `Bearer realm="openrum", error="invalid_token"`)
					WriteError(writer, request, http.StatusUnauthorized, "INVALID_ACCESS_TOKEN", "The access token is invalid, expired or revoked.")
					return
				}
				WriteError(writer, request, http.StatusInternalServerError, "INTERNAL_ERROR", "An internal error occurred.")
				return
			}
			if limiter != nil && !limiter.Allow(request.Context(), principal) {
				writer.Header().Set("Retry-After", "60")
				WriteError(writer, request, http.StatusTooManyRequests, "RATE_LIMITED", "Too many requests for this access token; slow down and retry later.")
				return
			}
			ctx := context.WithValue(request.Context(), accessTokenContextKey{}, principal)
			next.ServeHTTP(writer, request.WithContext(ctx))
		})
	}
}

func AccessTokenFromContext(ctx context.Context) (metadata.AccessTokenPrincipal, bool) {
	principal, ok := ctx.Value(accessTokenContextKey{}).(metadata.AccessTokenPrincipal)
	return principal, ok
}

// WithAccessToken returns ctx carrying principal, for tests and in-process callers.
func WithAccessToken(ctx context.Context, principal metadata.AccessTokenPrincipal) context.Context {
	return context.WithValue(ctx, accessTokenContextKey{}, principal)
}
