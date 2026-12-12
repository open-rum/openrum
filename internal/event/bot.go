package event

import (
	"strings"

	"github.com/mileusna/useragent"
)

func isBot(ua useragent.UserAgent) bool {
	// The parser also flags *any* contact URL. WebViews can include an app
	// homepage, so require a bot product in browser-like agents with a URL.
	if ua.Bot && (ua.URL == "" || !strings.HasPrefix(ua.String, "Mozilla/") || strings.Contains(strings.ToLower(ua.Name), "bot")) {
		return true
	}
	return automatedUserAgent(ua.String)
}

// Match whole product tokens, not arbitrary substrings in WebView app names,
// device models or URLs. Run once per queued envelope in the Consumer.
func automatedUserAgent(ua string) bool {
	for token := range strings.FieldsFuncSeq(ua, func(r rune) bool {
		switch r {
		case ' ', '\t', '(', ')', ';', ',', '[', ']':
			return true
		}
		return false
	}) {
		product, _, versioned := strings.Cut(token, "/")
		switch strings.ToLower(product) {
		case "googlebot", "googlebot-mobile", "googlebot-image", "googleprober", "googleproducer", "applebot", "bingbot",
			"yandexbot", "duckduckbot", "baiduspider", "facebookexternalhit", "twitterbot", "adsbot-google", "adsbot-google-mobile", "mediapartners-google",
			"gptbot", "oai-searchbot", "chatgpt-user", "claudebot", "claude-web", "claude-user", "claude-searchbot",
			"anthropic-ai", "bytespider", "perplexitybot", "perplexity-user", "google-extended", "ccbot",
			"meta-externalagent", "meta-externalfetcher", "applebot-extended", "amazonbot",
			"headlesschrome", "playwright", "puppeteer", "phantomjs", "selenium", "webdriver",
			"python-requests", "go-http-client", "uptimerobot", "pingdom", "pingdom.com_bot_version_1.4":
			return true
		case "curl", "wget":
			if versioned {
				return true
			}
		}
	}
	return false
}
