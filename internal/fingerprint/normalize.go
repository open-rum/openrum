package fingerprint

import (
	"net/url"
	"regexp"
	"strings"
)

var (
	uuidPattern        = regexp.MustCompile(`(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b`)
	hexPattern         = regexp.MustCompile(`(?i)\b(?:0x)?[0-9a-f]{12,}\b`)
	numberPattern      = regexp.MustCompile(`\b\d+(?:\.\d+)?\b`)
	quotedPattern      = regexp.MustCompile(`(?:"[^"\r\n]{1,256}"|'[^'\r\n]{1,256}')`)
	spacePattern       = regexp.MustCompile(`\s+`)
	frameLocation      = regexp.MustCompile(`((?:(?:https?|file|webpack)://|/)[^\s)]+):(\d+):(\d+)`)
	jvmFrameLocation   = regexp.MustCompile(`^\s*at\s+([A-Za-z0-9_$.<>/-]+)\(([^():]+)(?::(\d+))?\)\s*$`)
	jvmLambdaPattern   = regexp.MustCompile(`\$\$ExternalSyntheticLambda\d+|\$\$Lambda\$\d+`)
	appleFrameLocation = regexp.MustCompile(`^\s*\d+\s+(\S+)\s+0x[0-9a-fA-F]+\s+(.+?)(?:\s+\+\s+\d+)?\s*$`)
	appleAddrPattern   = regexp.MustCompile(`^0x[0-9a-fA-F]+$`)
	bundleHashPattern  = regexp.MustCompile(`(?i)([._-])[0-9a-fA-F]{8,}([._-])`)
)

func NormalizeMessage(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	value = quotedPattern.ReplaceAllString(value, "<string>")
	value = uuidPattern.ReplaceAllString(value, "<uuid>")
	value = hexPattern.ReplaceAllString(value, "<hex>")
	value = numberPattern.ReplaceAllString(value, "<number>")
	return spacePattern.ReplaceAllString(value, " ")
}

func ParseInAppFrames(stack string, maximum int) []string {
	if maximum <= 0 {
		return nil
	}
	lines := strings.Split(stack, "\n")
	frames := make([]string, 0, min(maximum, len(lines)))
	for _, line := range lines {
		lower := strings.ToLower(line)
		if strings.Contains(lower, "node_modules/") || strings.Contains(lower, "chrome-extension://") ||
			strings.Contains(lower, "moz-extension://") || strings.Contains(lower, "<anonymous>") ||
			strings.Contains(lower, "[native code]") {
			continue
		}
		match := frameLocation.FindStringSubmatch(strings.TrimSpace(line))
		if len(match) == 0 {
			continue
		}
		functionName := strings.TrimSpace(line[:strings.Index(line, match[0])])
		functionName = strings.TrimSpace(strings.TrimPrefix(functionName, "at "))
		functionName = strings.Trim(functionName, "(@ ")
		if functionName == "" {
			functionName = "<anonymous>"
		}
		frames = append(frames, normalizeToken(functionName)+"@"+normalizeFramePath(match[1]))
		if len(frames) == maximum {
			break
		}
	}
	if len(frames) == 0 {
		if jvmFrames := parseJVMInAppFrames(lines, maximum); len(jvmFrames) > 0 {
			return jvmFrames
		}
		return parseAppleInAppFrames(lines, maximum)
	}
	return frames
}

var jvmFrameworkPrefixes = []string{
	"java.",
	"javax.",
	"sun.",
	"jdk.",
	"dalvik.",
	"android.",
	"androidx.",
	"com.android.",
	"com.google.android.",
	"kotlin.",
	"kotlinx.",
	"okhttp3.",
	"okio.",
	"dev.openrum.",
}

func isJVMFrameworkSymbol(symbol string) bool {
	lower := strings.ToLower(symbol)
	for _, prefix := range jvmFrameworkPrefixes {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

func parseJVMInAppFrames(lines []string, maximum int) []string {
	inApp := make([]string, 0, min(maximum, len(lines)))
	fallback := make([]string, 0, min(2, maximum))
	for _, line := range lines {
		match := jvmFrameLocation.FindStringSubmatch(strings.TrimSpace(line))
		if len(match) == 0 {
			continue
		}
		symbol := jvmLambdaPattern.ReplaceAllLiteralString(match[1], "$$Lambda")
		source := strings.TrimSpace(match[2])
		if source == "" {
			source = "<unknown>"
		}
		frame := normalizeToken(symbol) + "@" + normalizeToken(source)
		if len(fallback) < min(2, maximum) {
			fallback = append(fallback, frame)
		}
		if isJVMFrameworkSymbol(symbol) {
			continue
		}
		inApp = append(inApp, frame)
		if len(inApp) == maximum {
			break
		}
	}
	if len(inApp) > 0 {
		return inApp
	}
	return fallback
}

var appleFrameworkImages = []string{
	"uikit",
	"uikitcore",
	"swiftui",
	"attributegraph",
	"foundation",
	"corefoundation",
	"cfnetwork",
	"quartzcore",
	"graphicsservices",
	"frontboardservices",
	"boardservices",
	"runningboardservices",
	"metrickit",
	"combine",
	"dyld",
	"libdispatch",
	"libsystem_",
	"libobjc.",
	"libswift",
	"libc++",
	"openrum",
}

func isAppleFrameworkImage(image string) bool {
	lower := strings.ToLower(strings.TrimSpace(image))
	for _, prefix := range appleFrameworkImages {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

func parseAppleInAppFrames(lines []string, maximum int) []string {
	inApp := make([]string, 0, min(maximum, len(lines)))
	fallback := make([]string, 0, min(2, maximum))
	for _, line := range lines {
		match := appleFrameLocation.FindStringSubmatch(strings.TrimSpace(line))
		if len(match) == 0 {
			continue
		}
		image := strings.TrimSpace(match[1])
		symbol := strings.TrimSpace(match[2])
		if symbol == "" || appleAddrPattern.MatchString(symbol) {
			symbol = "<unsymbolicated>"
		}
		frame := normalizeToken(symbol) + "@" + normalizeToken(image)
		if len(fallback) < min(2, maximum) {
			fallback = append(fallback, frame)
		}
		if isAppleFrameworkImage(image) {
			continue
		}
		inApp = append(inApp, frame)
		if len(inApp) == maximum {
			break
		}
	}
	if len(inApp) > 0 {
		return inApp
	}
	return fallback
}

func normalizeFramePath(value string) string {
	if parsed, err := url.Parse(value); err == nil && parsed.Scheme != "" {
		value = parsed.Path
	}
	value = strings.TrimPrefix(value, "/")
	value = bundleHashPattern.ReplaceAllString(value, "$1<hash>$2")
	return value
}
