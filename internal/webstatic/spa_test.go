package webstatic

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestHandlerServesStaticAssetsAndSPAFallback(t *testing.T) {
	root := fstest.MapFS{
		"index.html":          {Data: []byte("<!doctype html><div id=app>console</div>")},
		"favicon.svg":         {Data: []byte("<svg></svg>")},
		"assets/app-12345.js": {Data: []byte("console.log('ok');")},
	}
	handler := NewHandlerFS(root)

	t.Run("root serves index.html with no-cache and security headers", func(t *testing.T) {
		rec := doRequest(handler, http.MethodGet, "/")
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if !strings.Contains(rec.Body.String(), "console") {
			t.Fatalf("unexpected body: %q", rec.Body.String())
		}
		assertSecurityHeaders(t, rec.Header())
		if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
			t.Fatalf("Cache-Control = %q, want no-cache", got)
		}
	})

	t.Run("unknown client route falls back to index.html", func(t *testing.T) {
		rec := doRequest(handler, http.MethodGet, "/projects/proj-1/issues/abc")
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if !strings.Contains(rec.Body.String(), "console") {
			t.Fatalf("expected SPA index.html fallback, got %q", rec.Body.String())
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
			t.Fatalf("Cache-Control = %q, want no-cache", got)
		}
	})

	t.Run("assets use immutable cache header and 404 when missing", func(t *testing.T) {
		rec := doRequest(handler, http.MethodGet, "/assets/app-12345.js")
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if got := rec.Header().Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
			t.Fatalf("Cache-Control = %q, want immutable", got)
		}
		assertSecurityHeaders(t, rec.Header())

		missing := doRequest(handler, http.MethodGet, "/assets/missing.js")
		if missing.Code != http.StatusNotFound {
			t.Fatalf("missing asset status = %d, want 404", missing.Code)
		}
	})

	t.Run("top-level static file served directly", func(t *testing.T) {
		rec := doRequest(handler, http.MethodGet, "/favicon.svg")
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "<svg>") {
			t.Fatalf("unexpected favicon response: %d %q", rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
			t.Fatalf("Cache-Control = %q, want no-cache", got)
		}
	})

	t.Run("reserved backend prefixes never fall back to SPA", func(t *testing.T) {
		for _, target := range []string{"/api/v1/unknown", "/sdk/missing.js", "/ingest/v2/nope", "/internal/v1/test-event"} {
			rec := doRequest(handler, http.MethodGet, target)
			if rec.Code != http.StatusNotFound {
				t.Fatalf("%s status = %d, want 404", target, rec.Code)
			}
		}
	})

	t.Run("non-GET/HEAD rejected with 405", func(t *testing.T) {
		rec := doRequest(handler, http.MethodPost, "/setup")
		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("status = %d, want 405", rec.Code)
		}
		if allow := rec.Header().Get("Allow"); allow != "GET, HEAD" {
			t.Fatalf("Allow = %q, want GET, HEAD", allow)
		}
	})
}

func doRequest(handler http.Handler, method, target string) *httptest.ResponseRecorder {
	req := httptest.NewRequestWithContext(context.Background(), method, target, nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func assertSecurityHeaders(t *testing.T, header http.Header) {
	t.Helper()
	if got := header.Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q, want nosniff", got)
	}
	if got := header.Get("Referrer-Policy"); got != "strict-origin-when-cross-origin" {
		t.Fatalf("Referrer-Policy = %q, want strict-origin-when-cross-origin", got)
	}
	if got := header.Get("X-Frame-Options"); got != "DENY" {
		t.Fatalf("X-Frame-Options = %q, want DENY", got)
	}
}
