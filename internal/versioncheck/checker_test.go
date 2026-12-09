package versioncheck

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

func TestCanonicalProductVersion(t *testing.T) {
	t.Parallel()
	if got := CanonicalProductVersion("v0.1.4-0.20261127101438-53432dde99d9+dirty"); got != "v0.1.4" {
		t.Fatalf("got %q", got)
	}
	if got := CanonicalProductVersion("development"); got != "development" {
		t.Fatalf("got %q", got)
	}
}

func TestSemVerCompareAndProductFilter(t *testing.T) {
	t.Parallel()
	for _, tag := range []string{"v1.2.3", "v0.1.0", "v10.0.0"} {
		if !IsProductVersion(tag) {
			t.Fatalf("%s should be a product version", tag)
		}
	}
	for _, tag := range []string{
		"browser-v0.1.0", "cli-v0.1.0", "sourcemap-v0.1.0",
		"v1.2.3-rc.1", "v1.2", "1.2.3", "development", "dev",
	} {
		if IsProductVersion(tag) {
			t.Fatalf("%s must not be a product version", tag)
		}
	}

	cmp, ok := CompareSemVer("v0.1.2", "v0.1.3")
	if !ok || cmp >= 0 {
		t.Fatalf("v0.1.2 vs v0.1.3 cmp=%d ok=%v", cmp, ok)
	}
	cmp, ok = CompareSemVer("v1.0.0", "v0.9.9")
	if !ok || cmp <= 0 {
		t.Fatalf("v1.0.0 vs v0.9.9 cmp=%d ok=%v", cmp, ok)
	}
	if IsUpdateAvailable("development", "v0.1.3") {
		t.Fatal("development must not report an update")
	}
	if IsUpdateAvailable("v0.1.3", "v0.1.3") {
		t.Fatal("same version must not report an update")
	}
	if !IsUpdateAvailable("v0.1.2", "v0.1.3") {
		t.Fatal("expected update available")
	}
	if !IsUpdateAvailable("v0.1.2-0.20261127101438-53432dde99d9+dirty", "v0.1.3") {
		t.Fatal("pseudo-versions should compare by product tag")
	}
}

func TestCheckerDisabled(t *testing.T) {
	t.Parallel()
	checker := New(false, "v0.1.2", nil)
	result := checker.Check(context.Background())
	if result.CheckStatus != StatusDisabled || result.CheckEnabled || result.UpdateAvailable {
		t.Fatalf("result=%+v", result)
	}
	if result.CurrentVersion != "v0.1.2" {
		t.Fatalf("current=%q", result.CurrentVersion)
	}
}

func TestCheckerFetchesCachesAndCompares(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		hits.Add(1)
		if request.Header.Get("User-Agent") != "openrum/v0.1.2" {
			t.Errorf("user-agent=%q", request.Header.Get("User-Agent"))
		}
		if request.Header.Get("Accept") != "application/vnd.github+json" {
			t.Errorf("accept=%q", request.Header.Get("Accept"))
		}
		_ = json.NewEncoder(writer).Encode(map[string]any{
			"tag_name":     "v0.1.3",
			"html_url":     "https://github.com/open-rum/openrum/releases/tag/v0.1.3",
			"draft":        false,
			"prerelease":   false,
			"published_at": "2026-11-01T12:00:00Z",
		})
	}))
	t.Cleanup(server.Close)

	redisClient := &fakeVersionRedis{}
	checker := New(true, "v0.1.2", redisClient)
	checker.releasesURL = server.URL
	checker.httpClient = server.Client()

	first := checker.Check(context.Background())
	if first.CheckStatus != StatusOK || !first.UpdateAvailable || first.LatestVersion != "v0.1.3" {
		t.Fatalf("first=%+v", first)
	}
	if first.ReleaseURL == "" || first.PublishedAt == nil {
		t.Fatalf("missing release metadata: %+v", first)
	}
	second := checker.Check(context.Background())
	if hits.Load() != 1 {
		t.Fatalf("expected one GitHub hit, got %d", hits.Load())
	}
	if !second.UpdateAvailable || second.LatestVersion != "v0.1.3" {
		t.Fatalf("second=%+v", second)
	}
	if redisClient.sets != 1 {
		t.Fatalf("redis sets=%d", redisClient.sets)
	}
}

func TestCheckerDevelopmentNeverFlagsUpdate(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(writer).Encode(map[string]any{
			"tag_name": "v0.1.3", "html_url": "https://example.com/v0.1.3",
			"draft": false, "prerelease": false, "published_at": "2026-11-01T12:00:00Z",
		})
	}))
	t.Cleanup(server.Close)

	checker := New(true, "development", nil)
	checker.releasesURL = server.URL
	checker.httpClient = server.Client()
	result := checker.Check(context.Background())
	if result.UpdateAvailable || result.CheckStatus != StatusOK || result.LatestVersion != "v0.1.3" {
		t.Fatalf("result=%+v", result)
	}
}

func TestCheckerFailureBacksOff(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		writer.WriteHeader(http.StatusTooManyRequests)
	}))
	t.Cleanup(server.Close)

	checker := New(true, "v0.1.2", &fakeVersionRedis{})
	checker.releasesURL = server.URL
	checker.httpClient = server.Client()

	first := checker.Check(context.Background())
	if first.CheckStatus != StatusUnavailable || first.UpdateAvailable {
		t.Fatalf("first=%+v", first)
	}
	second := checker.Check(context.Background())
	if hits.Load() != 1 {
		t.Fatalf("expected one hit after failure cache, got %d", hits.Load())
	}
	if second.CheckStatus != StatusUnavailable {
		t.Fatalf("second=%+v", second)
	}
}

func TestCheckerRejectsNonProductLatest(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(writer).Encode(map[string]any{
			"tag_name": "browser-v0.1.4", "html_url": "https://example.com/browser",
			"draft": false, "prerelease": false, "published_at": "2026-11-01T12:00:00Z",
		})
	}))
	t.Cleanup(server.Close)

	checker := New(true, "v0.1.2", nil)
	checker.releasesURL = server.URL
	checker.httpClient = server.Client()
	result := checker.Check(context.Background())
	if result.CheckStatus != StatusUnavailable || result.UpdateAvailable {
		t.Fatalf("result=%+v", result)
	}
}

func TestResolveDocsURLPrefersConfiguredValue(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		_ = json.NewEncoder(writer).Encode(map[string]any{"homepage": "https://openrum.netlify.app"})
	}))
	t.Cleanup(server.Close)

	checker := New(true, "v0.1.4", nil).WithDocsURL("https://docs.internal.example/docs/")
	checker.repoURL = server.URL
	checker.httpClient = server.Client()
	if got := checker.ResolveDocsURL(context.Background()); got != "https://docs.internal.example/docs" {
		t.Fatalf("got %q", got)
	}
	if hits.Load() != 0 {
		t.Fatalf("expected zero GitHub requests when OPENRUM_DOCS_URL is set, got %d", hits.Load())
	}
}

func TestResolveDocsURLFetchesAndCachesRepoHomepage(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		hits.Add(1)
		if request.Header.Get("User-Agent") != "openrum/v0.1.4" {
			t.Errorf("user-agent=%q", request.Header.Get("User-Agent"))
		}
		_ = json.NewEncoder(writer).Encode(map[string]any{"homepage": "https://openrum.netlify.app"})
	}))
	t.Cleanup(server.Close)

	redisClient := &fakeVersionRedis{}
	checker := New(true, "v0.1.4", redisClient)
	checker.repoURL = server.URL
	checker.httpClient = server.Client()

	first := checker.ResolveDocsURL(context.Background())
	if first != "https://openrum.netlify.app/docs" {
		t.Fatalf("first=%q", first)
	}
	second := checker.ResolveDocsURL(context.Background())
	if second != first || hits.Load() != 1 || redisClient.sets != 1 {
		t.Fatalf("second=%q hits=%d sets=%d", second, hits.Load(), redisClient.sets)
	}
}

func TestResolveDocsURLRespectsDisabledAndFailsSilently(t *testing.T) {
	t.Parallel()
	disabled := New(false, "v0.1.4", nil)
	if got := disabled.ResolveDocsURL(context.Background()); got != "" {
		t.Fatalf("disabled got %q", got)
	}

	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(http.StatusInternalServerError)
	}))
	t.Cleanup(server.Close)
	failing := New(true, "v0.1.4", nil)
	failing.repoURL = server.URL
	failing.httpClient = server.Client()
	if got := failing.ResolveDocsURL(context.Background()); got != "" {
		t.Fatalf("failing got %q", got)
	}
}

type fakeVersionRedis struct {
	value string
	sets  int
}

func (client *fakeVersionRedis) Get(_ context.Context, _ string) *redis.StringCmd {
	if client.value == "" {
		return redis.NewStringResult("", redis.Nil)
	}
	return redis.NewStringResult(client.value, nil)
}

func (client *fakeVersionRedis) Set(_ context.Context, _ string, value interface{}, _ time.Duration) *redis.StatusCmd {
	client.sets++
	switch typed := value.(type) {
	case []byte:
		client.value = string(typed)
	case string:
		client.value = typed
	default:
		body, _ := json.Marshal(typed)
		client.value = string(body)
	}
	return redis.NewStatusResult("OK", nil)
}

func TestNormalizeDeploymentKeepsOnlyKnownKinds(t *testing.T) {
	t.Parallel()
	for input, want := range map[string]string{
		"compose":      DeploymentCompose,
		" Kubernetes ": DeploymentKubernetes,
		"":             "",
		"swarm":        "",
		"compose; rm":  "",
	} {
		if got := NormalizeDeployment(input); got != want {
			t.Fatalf("NormalizeDeployment(%q) = %q, want %q", input, got, want)
		}
	}
	if got := New(false, "v0.3.1", nil).WithDeployment("docker").Deployment(); got != "" {
		t.Fatalf("unknown deployment kept as %q", got)
	}
}
