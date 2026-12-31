package fingerprint

import (
	"net/url"
	"regexp"
	"strings"
)

var (
	uuidPattern           = regexp.MustCompile(`(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b`)
	hexPattern            = regexp.MustCompile(`(?i)\b(?:0x)?[0-9a-f]{12,}\b`)
	numberPattern         = regexp.MustCompile(`\b\d+(?:\.\d+)?\b`)
	quotedPattern         = regexp.MustCompile(`(?:"[^"\r\n]{1,256}"|'[^'\r\n]{1,256}')`)
	spacePattern          = regexp.MustCompile(`\s+`)
	frameLocation         = regexp.MustCompile(`(?:^|[\s(@])((?:(?:https?|file|webpack|app|weapp)://|/)[^\s)]+):(\d+):(\d+)`)
	hermesFrameLocation   = regexp.MustCompile(`^\s*(?:at\s+)?(?:([^\n(]*?)\s*\(\s*)?address at\s+([^\s):]+):(\d+):(\d+)\)?\s*$`)
	rnBundleFrameLocation = regexp.MustCompile(`^\s*(?:at\s+)?(?:([^\n(@:]*?)(?:\s*\(|\s*@))?([A-Za-z0-9._/-]+\.(?:bundle|jsbundle|hbc|js|mjs|cjs)(?:\?[^\s):]*)?):(\d+):(\d+)\)?\s*$`)
	jvmFrameLocation      = regexp.MustCompile(`^\s*at\s+([A-Za-z0-9_$.<>/-]+)\(([^():]+)(?::(\d+))?\)\s*$`)
	jvmLambdaPattern      = regexp.MustCompile(`\$\$ExternalSyntheticLambda\d+|\$\$Lambda\$\d+`)
	appleFrameLocation    = regexp.MustCompile(`^\s*\d+\s+(\S+)\s+0x[0-9a-fA-F]+\s+(.+?)(?:\s+\+\s+\d+)?\s*$`)
	appleAddrPattern      = regexp.MustCompile(`^0x[0-9a-fA-F]+$`)
	bundleHashPattern     = regexp.MustCompile(`(?i)([._-])[0-9a-fA-F]{8,}([._-])`)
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
	isWeChatStack := looksLikeWeChatMiniProgramStack(stack)
	lines := strings.Split(stack, "\n")
	frames := make([]string, 0, min(maximum, len(lines)))
	for _, line := range lines {
		lower := strings.ToLower(line)
		if strings.Contains(lower, "node_modules/") || strings.Contains(lower, "chrome-extension://") ||
			strings.Contains(lower, "moz-extension://") || strings.Contains(lower, "<anonymous>") ||
			strings.Contains(lower, "[native code]") || strings.Contains(lower, "internalbytecode.js") ||
			(isWeChatStack && isWeChatRuntimeFrame(lower)) {
			continue
		}
		functionName, rawPath, ok := parseJSFrameLine(line)
		if !ok {
			continue
		}
		frames = append(frames, normalizeToken(functionName)+"@"+normalizeFramePath(rawPath, isWeChatStack))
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

func parseJSFrameLine(line string) (string, string, bool) {
	trimmed := strings.TrimSpace(line)
	if match := frameLocation.FindStringSubmatch(trimmed); len(match) > 0 {
		prefix := strings.TrimSpace(trimmed[:strings.Index(trimmed, match[0])])
		return normalizeJSFunctionName(prefix), match[1], true
	}
	if match := hermesFrameLocation.FindStringSubmatch(trimmed); len(match) > 0 {
		return normalizeJSFunctionName(match[1]), match[2], true
	}
	if match := rnBundleFrameLocation.FindStringSubmatch(trimmed); len(match) > 0 {
		return normalizeJSFunctionName(match[1]), match[2], true
	}
	return "", "", false
}

func normalizeJSFunctionName(raw string) string {
	name := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(raw), "at "))
	name = strings.Trim(name, "(@ ")
	if name == "" || strings.EqualFold(name, "anonymous") {
		return "<anonymous>"
	}
	return name
}

var wechatBareAppServiceFrame = regexp.MustCompile(`(?i)(?:^|[\s(@])(?:[a-z0-9._-]+/)*app-service\.js:\d+:\d+`)
var wechatDevToolsAppServiceStack = regexp.MustCompile(`(?i)https?://(?:127\.0\.0\.1|localhost)(?::\d+)?/appservice/`)

func looksLikeWeChatMiniProgramStack(stack string) bool {
	lower := strings.ToLower(stack)
	if strings.Contains(lower, "waservicemaincontext.js") ||
		strings.Contains(lower, "wasubcontext.js") ||
		strings.Contains(lower, "https://usr/") ||
		strings.Contains(lower, "https://appservice.qq.com/") ||
		strings.Contains(lower, "weapp://") ||
		strings.Contains(lower, "https://lib/waservice") ||
		strings.Contains(lower, "https://lib/wasubcontext") ||
		strings.Contains(lower, "https://lib/wagame") ||
		wechatDevToolsAppServiceStack.MatchString(stack) {
		return true
	}
	for _, line := range strings.Split(stack, "\n") {
		if strings.Contains(line, "://") {
			continue
		}
		if wechatBareAppServiceFrame.MatchString(line) {
			return true
		}
	}
	return false
}

func isWeChatRuntimeFrame(lower string) bool {
	return strings.Contains(lower, "waservicemaincontext.js") ||
		strings.Contains(lower, "wasubcontext.js") ||
		strings.Contains(lower, "waservice.js") ||
		strings.Contains(lower, "wagame.js") ||
		strings.Contains(lower, "wacontext.js") ||
		strings.Contains(lower, "https://lib/") ||
		strings.Contains(lower, "https://appservice.qq.com/")
}

func isWeChatDevToolsFrameURL(parsed *url.URL) bool {
	if parsed == nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return (host == "127.0.0.1" || host == "localhost") &&
		strings.HasPrefix(strings.TrimLeft(parsed.Path, "/"), "appservice/")
}

func normalizeFramePath(raw string, isWeChatStack bool) string {
	value := strings.SplitN(raw, "#", 2)[0]
	value = strings.SplitN(value, "?", 2)[0]
	var parsed *url.URL
	if u, err := url.Parse(value); err == nil && u.Scheme != "" {
		parsed = u
		value = u.Path
	}
	value = strings.TrimPrefix(value, "/")
	if isWeChatStack {
		if isWeChatDevToolsFrameURL(parsed) {
			value = strings.TrimPrefix(value, "appservice/")
		}
		if parsed == nil || parsed.Scheme == "weapp" ||
			(parsed.Scheme == "https" && strings.EqualFold(parsed.Hostname(), "usr")) ||
			isWeChatDevToolsFrameURL(parsed) {
			value = strings.TrimPrefix(value, "__APP__/")
		}
	}
	value = bundleHashPattern.ReplaceAllString(value, "$1<hash>$2")
	return value
}
