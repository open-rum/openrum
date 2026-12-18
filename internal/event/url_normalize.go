package event

import (
	"net"
	"net/url"
	"regexp"
	"strings"

	"openrum/internal/privacy"
)

var (
	uuidSegmentPattern     = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	numberSegmentPattern   = regexp.MustCompile(`^\d+$`)
	hexSegmentPattern      = regexp.MustCompile(`(?i)^[0-9a-f]{16,}$`)
	opaqueIDSegmentPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{24,}$`)
)

// NormalizeURL strips credentials, query strings and fragments. It returns a
// safe concrete URL and an aggregation URL with likely identifiers replaced.
func NormalizeURL(raw string) (string, string, bool) {
	return normalizeURLWithSchemes(raw, false)
}

// NormalizePageURL normalizes a browser or native-screen page URL. In addition
// to http and https, it accepts the app:// scheme used by native SDKs such as
// app://com.example.shop/orders/12345.
func NormalizePageURL(raw string) (string, string, bool) {
	return normalizeURLWithSchemes(raw, true)
}

func normalizeURLWithSchemes(raw string, allowAppScheme bool) (string, string, bool) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.User != nil || parsed.Hostname() == "" {
		return "", "", false
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" && (!allowAppScheme || scheme != "app") {
		return "", "", false
	}
	parsed.Scheme = scheme
	hostname := strings.ToLower(parsed.Hostname())
	port := parsed.Port()
	if (parsed.Scheme == "http" && port == "80") || (parsed.Scheme == "https" && port == "443") || parsed.Scheme == "app" {
		port = ""
	}
	if port == "" {
		if strings.Contains(hostname, ":") {
			parsed.Host = "[" + hostname + "]"
		} else {
			parsed.Host = hostname
		}
	} else {
		parsed.Host = net.JoinHostPort(hostname, port)
	}
	parsed.RawQuery = ""
	parsed.ForceQuery = false
	parsed.Fragment = ""
	parsed.RawFragment = ""
	parsed.RawPath = ""
	if parsed.Path == "" {
		parsed.Path = "/"
	}
	parsed.Path, _ = privacy.ScrubString(parsed.Path, 2048)
	safe := parsed.String()
	parsed.Path = normalizePath(parsed.Path)
	parsed.RawPath = ""
	return safe, parsed.String(), true
}

func NormalizeRoute(route string) string {
	if route == "" || !strings.HasPrefix(route, "/") || strings.ContainsAny(route, "?#") {
		return ""
	}
	return normalizePath(route)
}

func normalizePath(path string) string {
	segments := strings.Split(path, "/")
	for index, segment := range segments {
		decoded, err := url.PathUnescape(segment)
		if err != nil {
			decoded = segment
		}
		if dynamicSegment(decoded) {
			segments[index] = ":id"
		}
	}
	return strings.Join(segments, "/")
}

func dynamicSegment(segment string) bool {
	return uuidSegmentPattern.MatchString(segment) || numberSegmentPattern.MatchString(segment) ||
		hexSegmentPattern.MatchString(segment) || opaqueIDSegmentPattern.MatchString(segment)
}

// NormalizeResourceURL normalizes a static resource URL for aggregation: no
// credentials, query or fragment, identifier-like path segments replaced by
// ":id", and content hashes in the file name replaced by ":hash" (see
// FoldBuildHash). It also returns the host, with a non-default port.
//
// The Browser SDK applies the same file name rule before sending, so this only
// matters for clients that do not, and keeps resource_metrics_1m bounded by
// the number of distinct assets a site ships rather than the number of builds.
func NormalizeResourceURL(raw string) (string, string, bool) {
	_, normalized, valid := NormalizeURL(raw)
	if !valid {
		return "", "", false
	}
	parsed, err := url.Parse(normalized)
	if err != nil {
		return "", "", false
	}
	slash := strings.LastIndexByte(parsed.Path, '/')
	parsed.Path = parsed.Path[:slash+1] + FoldBuildHash(parsed.Path[slash+1:])
	parsed.RawPath = ""
	return parsed.String(), parsed.Host, true
}

// FoldBuildHash replaces content hashes that bundlers put in asset file names
// with ":hash", so every build of one asset aggregates as one URL:
//
//	app.a1b2c3d4.js      -> app.:hash.js       (webpack [contenthash])
//	chunk-8f9e1a2b.css   -> chunk-:hash.css
//	index-DiwrgTda.js    -> index-:hash.js     (Vite/Rollup, 8 base64url chars)
//
// The name is split on "." and "-"; the extension is never touched. A part is
// a hash when it is 8 to 64 characters of [A-Za-z0-9_] and either mixes
// letters and digits, or (not as the first part) is exactly 8 characters with
// both cases. Readable names such as "jquery.min.js", "polyfills-es2015.js",
// "bootstrap-5.3.0.css" or "MyWidget.js" are kept.
func FoldBuildHash(name string) string {
	extension := strings.LastIndexByte(name, '.')
	if extension <= 0 {
		return name
	}
	stem := name[:extension]
	var builder strings.Builder
	start, part := 0, 0
	for index := 0; index <= len(stem); index++ {
		if index < len(stem) && stem[index] != '.' && stem[index] != '-' {
			continue
		}
		token := stem[start:index]
		if buildHashToken(token, part == 0) {
			builder.WriteString(":hash")
		} else {
			builder.WriteString(token)
		}
		if index < len(stem) {
			builder.WriteByte(stem[index])
		}
		start = index + 1
		part++
	}
	return builder.String() + name[extension:]
}

func buildHashToken(token string, first bool) bool {
	if len(token) < 8 || len(token) > 64 {
		return false
	}
	var digit, lower, upper bool
	for index := 0; index < len(token); index++ {
		switch character := token[index]; {
		case character >= '0' && character <= '9':
			digit = true
		case character >= 'a' && character <= 'z':
			lower = true
		case character >= 'A' && character <= 'Z':
			upper = true
		case character == '_':
		default:
			return false
		}
	}
	if digit {
		return lower || upper
	}
	return !first && len(token) == 8 && lower && upper
}
