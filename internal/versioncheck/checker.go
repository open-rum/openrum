// Package versioncheck compares the running Product version against GitHub Releases.
// Checks are optional, cached, and never send Instance or user data.
package versioncheck

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	// Deployment kinds reported by OPENRUM_DEPLOYMENT. The Console shows an upgrade
	// command only for DeploymentCompose.
	DeploymentCompose    = "compose"
	DeploymentKubernetes = "kubernetes"

	StatusOK          = "ok"
	StatusDisabled    = "disabled"
	StatusUnavailable = "unavailable"

	redisCacheKey     = "openrum:version-check:latest"
	redisDocsCacheKey = "openrum:version-check:docs-url"
	successCacheTTL   = 6 * time.Hour
	failureCacheTTL   = 30 * time.Minute
	requestTimeout    = 3 * time.Second

	defaultReleasesURL = "https://api.github.com/repos/open-rum/openrum/releases/latest"
	defaultRepoURL     = "https://api.github.com/repos/open-rum/openrum"
)

var (
	productTagPattern = regexp.MustCompile(`^v(\d+)\.(\d+)\.(\d+)$`)
	productTagPrefix  = regexp.MustCompile(`^v\d+\.\d+\.\d+`)
)

// RedisCache is the Redis subset used for the shared result cache.
type RedisCache interface {
	Get(ctx context.Context, key string) *redis.StringCmd
	Set(ctx context.Context, key string, value interface{}, expiration time.Duration) *redis.StatusCmd
}

// Result is the outcome of a version check for one request.
type Result struct {
	CurrentVersion  string
	LatestVersion   string
	UpdateAvailable bool
	ReleaseURL      string
	PublishedAt     *time.Time
	CheckStatus     string
	CheckEnabled    bool
}

type cachedPayload struct {
	LatestVersion string `json:"latestVersion"`
	ReleaseURL    string `json:"releaseUrl"`
	PublishedAt   string `json:"publishedAt,omitempty"`
	Failed        bool   `json:"failed,omitempty"`
}

type memoryEntry struct {
	payload   cachedPayload
	expiresAt time.Time
}

// Checker fetches and caches the latest Product Release and documentation base URL.
type Checker struct {
	enabled           bool
	current           string
	configuredDocsURL string
	deployment        string
	redis             RedisCache
	httpClient        *http.Client
	releasesURL       string
	repoURL           string
	userAgent         string
	now               func() time.Time

	mu         sync.Mutex
	memory     *memoryEntry
	docsMemory *docsMemoryEntry
}

// New builds a Checker. Redis may be nil; memory cache still applies.
func New(enabled bool, currentVersion string, redisClient RedisCache) *Checker {
	version := strings.TrimSpace(currentVersion)
	if version == "" {
		version = "development"
	}
	return &Checker{
		enabled: enabled,
		current: version,
		redis:   redisClient,
		httpClient: &http.Client{
			Timeout: requestTimeout,
			Transport: &http.Transport{
				Proxy:                 http.ProxyFromEnvironment,
				MaxIdleConns:          2,
				IdleConnTimeout:       30 * time.Second,
				ResponseHeaderTimeout: requestTimeout,
			},
		},
		releasesURL: defaultReleasesURL,
		repoURL:     defaultRepoURL,
		userAgent:   "openrum/" + version,
		now:         time.Now,
	}
}

// WithDocsURL sets an explicit documentation base URL from deployment configuration.
// When non-empty, ResolveDocsURL returns it directly without contacting GitHub.
func (checker *Checker) WithDocsURL(docsURL string) *Checker {
	checker.configuredDocsURL = strings.TrimRight(strings.TrimSpace(docsURL), "/")
	return checker
}

// WithDeployment records how this instance is deployed (OPENRUM_DEPLOYMENT).
// Unknown values are dropped so the Console never suggests the wrong upgrade path.
func (checker *Checker) WithDeployment(deployment string) *Checker {
	checker.deployment = NormalizeDeployment(deployment)
	return checker
}

// Deployment returns DeploymentCompose, DeploymentKubernetes or an empty string.
func (checker *Checker) Deployment() string {
	return checker.deployment
}

// NormalizeDeployment maps an OPENRUM_DEPLOYMENT value to a known deployment kind.
func NormalizeDeployment(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case DeploymentCompose:
		return DeploymentCompose
	case DeploymentKubernetes:
		return DeploymentKubernetes
	default:
		return ""
	}
}

// CurrentVersion returns the running Product version string.
func (checker *Checker) CurrentVersion() string {
	return checker.current
}

// CheckEnabled reports whether external GitHub metadata checks are enabled.
func (checker *Checker) CheckEnabled() bool {
	return checker.enabled
}

// Check returns the current version and, when enabled, the latest Product Release.
func (checker *Checker) Check(ctx context.Context) Result {
	result := Result{
		CurrentVersion: checker.current,
		CheckEnabled:   checker.enabled,
		CheckStatus:    StatusOK,
	}
	if !checker.enabled {
		result.CheckStatus = StatusDisabled
		return result
	}

	payload, ok := checker.loadCache(ctx)
	if !ok {
		fetched, err := checker.fetchLatest(ctx)
		if err != nil {
			payload = cachedPayload{Failed: true}
			checker.storeCache(ctx, payload, failureCacheTTL)
			result.CheckStatus = StatusUnavailable
			return result
		}
		payload = fetched
		checker.storeCache(ctx, payload, successCacheTTL)
	}
	if payload.Failed {
		result.CheckStatus = StatusUnavailable
		return result
	}

	result.LatestVersion = payload.LatestVersion
	result.ReleaseURL = payload.ReleaseURL
	if payload.PublishedAt != "" {
		if published, err := time.Parse(time.RFC3339, payload.PublishedAt); err == nil {
			utc := published.UTC()
			result.PublishedAt = &utc
		}
	}
	result.UpdateAvailable = IsUpdateAvailable(checker.current, payload.LatestVersion)
	return result
}

func (checker *Checker) loadCache(ctx context.Context) (cachedPayload, bool) {
	now := checker.now()
	checker.mu.Lock()
	if checker.memory != nil && now.Before(checker.memory.expiresAt) {
		payload := checker.memory.payload
		checker.mu.Unlock()
		return payload, true
	}
	checker.mu.Unlock()

	if checker.redis == nil {
		return cachedPayload{}, false
	}
	raw, err := checker.redis.Get(ctx, redisCacheKey).Result()
	if err != nil {
		return cachedPayload{}, false
	}
	var payload cachedPayload
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		return cachedPayload{}, false
	}
	ttl := successCacheTTL
	if payload.Failed {
		ttl = failureCacheTTL
	}
	checker.mu.Lock()
	checker.memory = &memoryEntry{payload: payload, expiresAt: now.Add(ttl)}
	checker.mu.Unlock()
	return payload, true
}

func (checker *Checker) storeCache(ctx context.Context, payload cachedPayload, ttl time.Duration) {
	now := checker.now()
	checker.mu.Lock()
	checker.memory = &memoryEntry{payload: payload, expiresAt: now.Add(ttl)}
	checker.mu.Unlock()
	if checker.redis == nil {
		return
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return
	}
	_ = checker.redis.Set(ctx, redisCacheKey, body, ttl).Err()
}

type githubRelease struct {
	TagName     string `json:"tag_name"`
	HTMLURL     string `json:"html_url"`
	Draft       bool   `json:"draft"`
	Prerelease  bool   `json:"prerelease"`
	PublishedAt string `json:"published_at"`
}

func (checker *Checker) fetchLatest(ctx context.Context) (cachedPayload, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, checker.releasesURL, nil)
	if err != nil {
		return cachedPayload{}, err
	}
	request.Header.Set("Accept", "application/vnd.github+json")
	request.Header.Set("User-Agent", checker.userAgent)

	response, err := checker.httpClient.Do(request)
	if err != nil {
		return cachedPayload{}, err
	}
	defer func() { _ = response.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return cachedPayload{}, err
	}
	if response.StatusCode != http.StatusOK {
		return cachedPayload{}, fmt.Errorf("github releases status %d", response.StatusCode)
	}
	var release githubRelease
	if err := json.Unmarshal(body, &release); err != nil {
		return cachedPayload{}, err
	}
	if release.Draft || release.Prerelease || !IsProductVersion(release.TagName) {
		return cachedPayload{}, fmt.Errorf("latest release %q is not a product version", release.TagName)
	}
	return cachedPayload{
		LatestVersion: release.TagName,
		ReleaseURL:    release.HTMLURL,
		PublishedAt:   release.PublishedAt,
	}, nil
}

// IsProductVersion reports whether tag is a Product Release tag (vX.Y.Z).
func IsProductVersion(tag string) bool {
	return productTagPattern.MatchString(strings.TrimSpace(tag))
}

// CanonicalProductVersion returns the leading Product tag when present.
// Go module pseudo-versions such as `v0.1.4-0.20261127…+dirty` become `v0.1.4`.
func CanonicalProductVersion(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if match := productTagPrefix.FindString(trimmed); match != "" {
		return match
	}
	return trimmed
}

// ParseSemVer parses vX.Y.Z into major/minor/patch. Non-product tags return false.
func ParseSemVer(tag string) (major, minor, patch int, ok bool) {
	matches := productTagPattern.FindStringSubmatch(strings.TrimSpace(tag))
	if matches == nil {
		return 0, 0, 0, false
	}
	major, _ = strconv.Atoi(matches[1])
	minor, _ = strconv.Atoi(matches[2])
	patch, _ = strconv.Atoi(matches[3])
	return major, minor, patch, true
}

// CompareSemVer returns -1, 0 or 1 when both tags are Product versions.
// Non-product tags return ok=false.
func CompareSemVer(left, right string) (cmp int, ok bool) {
	lMajor, lMinor, lPatch, leftOK := ParseSemVer(left)
	rMajor, rMinor, rPatch, rightOK := ParseSemVer(right)
	if !leftOK || !rightOK {
		return 0, false
	}
	switch {
	case lMajor < rMajor:
		return -1, true
	case lMajor > rMajor:
		return 1, true
	case lMinor < rMinor:
		return -1, true
	case lMinor > rMinor:
		return 1, true
	case lPatch < rPatch:
		return -1, true
	case lPatch > rPatch:
		return 1, true
	default:
		return 0, true
	}
}

// IsUpdateAvailable is true only when both versions are Product tags and latest is newer.
func IsUpdateAvailable(current, latest string) bool {
	cmp, ok := CompareSemVer(CanonicalProductVersion(current), CanonicalProductVersion(latest))
	return ok && cmp < 0
}
