package versioncheck

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type cachedDocsPayload struct {
	DocsURL string `json:"docsUrl,omitempty"`
	Failed  bool   `json:"failed,omitempty"`
}

type docsMemoryEntry struct {
	payload   cachedDocsPayload
	expiresAt time.Time
}

type githubRepository struct {
	Homepage string `json:"homepage"`
}

// ResolveDocsURL returns the configured OPENRUM_DOCS_URL when set.
// Otherwise, when external checks are enabled, it reads the GitHub repository's
// homepage field and caches the derived docs URL in memory and Redis.
// Returns an empty string on opt-out or failure so the Console falls back safely.
func (checker *Checker) ResolveDocsURL(ctx context.Context) string {
	if checker.configuredDocsURL != "" {
		return checker.configuredDocsURL
	}
	if !checker.enabled {
		return ""
	}

	payload, ok := checker.loadDocsCache(ctx)
	if !ok {
		fetched, err := checker.fetchRepoDocsURL(ctx)
		if err != nil {
			payload = cachedDocsPayload{Failed: true}
			checker.storeDocsCache(ctx, payload, failureCacheTTL)
			return ""
		}
		payload = cachedDocsPayload{DocsURL: fetched}
		checker.storeDocsCache(ctx, payload, successCacheTTL)
	}
	if payload.Failed {
		return ""
	}
	return payload.DocsURL
}

func (checker *Checker) loadDocsCache(ctx context.Context) (cachedDocsPayload, bool) {
	now := checker.now()
	checker.mu.Lock()
	if checker.docsMemory != nil && now.Before(checker.docsMemory.expiresAt) {
		payload := checker.docsMemory.payload
		checker.mu.Unlock()
		return payload, true
	}
	checker.mu.Unlock()

	if checker.redis == nil {
		return cachedDocsPayload{}, false
	}
	raw, err := checker.redis.Get(ctx, redisDocsCacheKey).Result()
	if err != nil {
		return cachedDocsPayload{}, false
	}
	var payload cachedDocsPayload
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		return cachedDocsPayload{}, false
	}
	ttl := successCacheTTL
	if payload.Failed {
		ttl = failureCacheTTL
	}
	checker.mu.Lock()
	checker.docsMemory = &docsMemoryEntry{payload: payload, expiresAt: now.Add(ttl)}
	checker.mu.Unlock()
	return payload, true
}

func (checker *Checker) storeDocsCache(ctx context.Context, payload cachedDocsPayload, ttl time.Duration) {
	now := checker.now()
	checker.mu.Lock()
	checker.docsMemory = &docsMemoryEntry{payload: payload, expiresAt: now.Add(ttl)}
	checker.mu.Unlock()
	if checker.redis == nil {
		return
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return
	}
	_ = checker.redis.Set(ctx, redisDocsCacheKey, body, ttl).Err()
}

func (checker *Checker) fetchRepoDocsURL(ctx context.Context) (string, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, checker.repoURL, nil)
	if err != nil {
		return "", err
	}
	request.Header.Set("Accept", "application/vnd.github+json")
	request.Header.Set("User-Agent", checker.userAgent)

	response, err := checker.httpClient.Do(request)
	if err != nil {
		return "", err
	}
	defer func() { _ = response.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return "", err
	}
	if response.StatusCode != http.StatusOK {
		return "", fmt.Errorf("github repository status %d", response.StatusCode)
	}
	var repo githubRepository
	if err := json.Unmarshal(body, &repo); err != nil {
		return "", err
	}
	return deriveDocsBaseURL(repo.Homepage)
}

func deriveDocsBaseURL(rawHomepage string) (string, error) {
	trimmed := strings.TrimSpace(rawHomepage)
	if trimmed == "" {
		return "", fmt.Errorf("repository homepage is empty")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("repository homepage %q is not an http(s) URL", trimmed)
	}
	parsed.RawQuery = ""
	parsed.Fragment = ""
	if parsed.Path == "" || parsed.Path == "/" {
		parsed.Path = "/docs"
	} else {
		parsed.Path = strings.TrimRight(parsed.Path, "/")
	}
	return parsed.String(), nil
}
