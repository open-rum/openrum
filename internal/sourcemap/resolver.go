package sourcemap

import (
	"fmt"
	"net/url"
	"strings"
)

type OriginalPosition struct {
	Source        string `json:"source"`
	Function      string `json:"function,omitempty"`
	Line          int    `json:"line"`
	Column        int    `json:"column"`
	SourceContent string `json:"sourceContent,omitempty"`
}

func (parsed *ParsedMap) Resolve(line, column int) (position OriginalPosition, err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			position = OriginalPosition{}
			err = &ResolveError{Code: FailureInvalidMap, Err: fmt.Errorf("source map resolver rejected malformed mappings")}
		}
	}()
	if parsed == nil || parsed.consumer == nil || line < 1 || column < 0 {
		return OriginalPosition{}, &ResolveError{Code: FailureNoMapping}
	}
	source, function, originalLine, originalColumn, ok := parsed.consumer.Source(line, column)
	if !ok || source == "" {
		return OriginalPosition{}, &ResolveError{Code: FailureNoMapping}
	}
	return OriginalPosition{
		Source: normalizeSourcePath(source), Function: function, Line: originalLine, Column: originalColumn,
		SourceContent: parsed.consumer.SourceContent(source),
	}, nil
}

type ArtifactCandidate struct {
	ID           string
	Release      string
	Dist         string
	ArtifactName string
}

func MatchArtifact(candidates []ArtifactCandidate, release, dist, generatedURL string) (ArtifactCandidate, error) {
	if strings.TrimSpace(release) == "" {
		return ArtifactCandidate{}, &ResolveError{Code: FailureMissingRelease}
	}

	// Stage 1: exact normalized path match (preserves Web and RN paths verbatim,
	// including legitimate Web paths under /appservice/ or /__APP__/).
	exactTarget := generatedArtifactName(generatedURL)
	matches := matchCandidates(candidates, release, dist, exactTarget, normalizeArtifactName)
	if len(matches) == 1 {
		return matches[0], nil
	}
	if len(matches) > 1 {
		return ArtifactCandidate{}, &ResolveError{Code: FailureAmbiguous}
	}

	// Stage 2: WeChat Mini Program compatibility fallback when exact match
	// yields nothing and the generated frame URL looks like a Mini Program frame.
	if wechatTarget, ok := wechatFallbackArtifactName(generatedURL, exactTarget); ok {
		fallbackMatches := matchCandidates(candidates, release, dist, wechatTarget, normalizeWeChatArtifactName)
		if len(fallbackMatches) == 1 {
			return fallbackMatches[0], nil
		}
		if len(fallbackMatches) > 1 {
			return ArtifactCandidate{}, &ResolveError{Code: FailureAmbiguous}
		}
	}

	return ArtifactCandidate{}, &ResolveError{Code: FailureMissingArtifact}
}

func matchCandidates(
	candidates []ArtifactCandidate,
	release, dist, target string,
	normalize func(string) string,
) []ArtifactCandidate {
	matches := make([]ArtifactCandidate, 0, 1)
	for _, candidate := range candidates {
		if candidate.Release == release && candidate.Dist == dist && normalize(candidate.ArtifactName) == target {
			matches = append(matches, candidate)
		}
	}
	return matches
}

func generatedArtifactName(value string) string {
	value = strings.SplitN(value, "#", 2)[0]
	value = strings.SplitN(value, "?", 2)[0]
	if scheme := strings.Index(value, "://"); scheme >= 0 {
		rest := value[scheme+3:]
		if slash := strings.IndexByte(rest, '/'); slash >= 0 {
			value = rest[slash:]
		} else {
			value = ""
		}
	}
	return normalizeArtifactName(value + ".map")
}

func normalizeArtifactName(value string) string {
	value = strings.TrimSpace(strings.ReplaceAll(value, "\\", "/"))
	value = strings.TrimPrefix(value, "~")
	return strings.TrimLeft(value, "/")
}

func normalizeWeChatArtifactName(value string) string {
	normalized := normalizeArtifactName(value)
	normalized = strings.TrimPrefix(normalized, "__APP__/")
	return strings.TrimPrefix(normalized, "appservice/")
}

func wechatFallbackArtifactName(generatedURL, exactTarget string) (string, bool) {
	if isWeChatDevToolsAppServiceURL(generatedURL) {
		trimmed := strings.TrimPrefix(exactTarget, "appservice/")
		trimmed = strings.TrimPrefix(trimmed, "__APP__/")
		return trimmed, true
	}
	if isWeChatGeneratedURL(generatedURL) {
		trimmed := strings.TrimPrefix(exactTarget, "__APP__/")
		return trimmed, true
	}
	return "", false
}

func isWeChatDevToolsAppServiceURL(raw string) bool {
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	if host != "127.0.0.1" && host != "localhost" {
		return false
	}
	return strings.HasPrefix(strings.TrimLeft(parsed.Path, "/"), "appservice/")
}

func isWeChatGeneratedURL(raw string) bool {
	lower := strings.ToLower(strings.TrimSpace(raw))
	if strings.HasPrefix(lower, "weapp://") || strings.HasPrefix(lower, "https://usr/") {
		return true
	}
	// Bare JSC Mini Program bundle frames such as "app-service.js" or "subpkg/a/app-service.js".
	if !strings.Contains(lower, "://") && !strings.HasPrefix(lower, "/") {
		base := strings.SplitN(strings.SplitN(lower, "#", 2)[0], "?", 2)[0]
		return base == "app-service.js" || strings.HasSuffix(base, "/app-service.js")
	}
	return false
}
