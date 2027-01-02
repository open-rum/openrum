package devdata

import (
	"strings"

	"openrum/internal/event"
)

// IsMobilePlatform reports whether a devdata platform generates native/mobile
// envelopes (app:// URLs, screen_change navigation, mobile_vital metrics, and
// structured device/app context).
func IsMobilePlatform(platform string) bool {
	switch strings.ToLower(strings.TrimSpace(platform)) {
	case "ios", "android", "react-native", "harmonyos", "flutter", "wechat-miniprogram":
		return true
	default:
		return false
	}
}

func sdkNameForPlatform(platform string) string {
	switch strings.ToLower(strings.TrimSpace(platform)) {
	case "ios":
		return "openrum-ios"
	case "android":
		return "openrum-android"
	case "harmonyos":
		return "openrum-harmonyos"
	case "flutter":
		return "openrum-flutter"
	case "react-native":
		return "@openrum/react-native"
	case "wechat-miniprogram":
		return "@openrum/wechat-miniprogram"
	default:
		return SDKName
	}
}

func isMobileVitalName(name string) bool {
	switch name {
	case "APP_START_COLD", "APP_START_WARM", "TTID", "TTFD", "SLOW_FRAME_RATE", "FROZEN_FRAME_RATE":
		return true
	default:
		return false
	}
}

func mobileVitalRating(name string, value float64) string {
	good, poor := 0.0, 0.0
	switch name {
	case "APP_START_COLD":
		good, poor = 1_500, 3_000
	case "APP_START_WARM":
		good, poor = 500, 1_200
	case "TTID":
		good, poor = 500, 1_200
	case "TTFD":
		good, poor = 1_000, 2_500
	case "SLOW_FRAME_RATE":
		good, poor = 5, 15
	case "FROZEN_FRAME_RATE":
		good, poor = 0.5, 2
	}
	switch {
	case value <= good:
		return "good"
	case value <= poor:
		return "needs-improvement"
	default:
		return "poor"
	}
}

// AdaptScenarioForPlatform converts a standard preset scenario into a realistic
// iOS, Android, or React Native scenario while leaving web scenarios untouched.
func AdaptScenarioForPlatform(scenario Scenario, platform string) Scenario {
	normalized := strings.ToLower(strings.TrimSpace(platform))
	if !IsMobilePlatform(normalized) {
		return scenario
	}

	scenario.Platform = normalized
	scenario.BaseURL = "app://com.example.shop"
	scenario.Referrers = nil

	var releases []Weight
	var failingRelease string
	switch normalized {
	case "ios":
		releases = []Weight{{Value: "ios@3.7.0", Weight: 20}, {Value: "ios@3.7.4", Weight: 45}, {Value: "ios@3.8.0", Weight: 35}}
		failingRelease = "ios@3.8.0"
		scenario.Clients = iosClients()
	case "android":
		releases = []Weight{{Value: "android@3.7.0", Weight: 20}, {Value: "android@3.7.4", Weight: 45}, {Value: "android@3.8.0", Weight: 35}}
		failingRelease = "android@3.8.0"
		scenario.Clients = androidClients()
	case "wechat-miniprogram":
		scenario.BaseURL = "app://wx8f3a19c204b7e610"
		releases = []Weight{{Value: "wxmp@1.4.0", Weight: 20}, {Value: "wxmp@1.4.2", Weight: 45}, {Value: "wxmp@1.5.0", Weight: 35}}
		failingRelease = "wxmp@1.5.0"
		scenario.Clients = wechatMiniProgramClients()
	case "harmonyos":
		releases = []Weight{{Value: "1.0.0", Weight: 65}, {Value: "1.1.0", Weight: 35}}
		failingRelease = "1.1.0"
		scenario.Clients = []Client{{Name: "mate70", Weight: 100, Country: "CN", UserAgent: "OpenRUM-HarmonyOS", Device: &event.DeviceContext{Manufacturer: "HUAWEI", Model: "Mate 70", OSName: "HarmonyOS", OSVersion: "5.0", DeviceType: "mobile", Locale: "zh-CN", NetworkType: "wifi"}}}
	case "flutter":
		releases = []Weight{{Value: "1.0.0", Weight: 75}, {Value: "1.1.0", Weight: 25}}
		failingRelease = "1.1.0"
		scenario.Clients = append(iosClients(), androidClients()...)
	default: // react-native
		releases = []Weight{{Value: "rn@2.3.0", Weight: 20}, {Value: "rn@2.3.2", Weight: 45}, {Value: "rn@2.4.0", Weight: 35}}
		failingRelease = "rn@2.4.0"
		scenario.Clients = reactNativeClients()
	}
	scenario.Releases = releases

	journeys := make([]Journey, len(scenario.Journeys))
	for jIdx, journey := range scenario.Journeys {
		pages := make([]Page, len(journey.Pages))
		for pIdx, page := range journey.Pages {
			if len(page.Vitals) > 0 {
				page.Vitals = mobileVitalsForPage(pIdx == 0, normalized)
			}
			if len(page.APIs) > 0 {
				apis := make([]API, len(page.APIs))
				for aIdx, api := range page.APIs {
					if len(api.FailingReleases) > 0 {
						remapped := make(map[string][]Weight, len(api.FailingReleases))
						for _, outcomes := range api.FailingReleases {
							remapped[failingRelease] = outcomes
						}
						api.FailingReleases = remapped
					}
					apis[aIdx] = api
				}
				page.APIs = apis
			}
			if len(page.Errors) > 0 {
				page.Errors = adaptErrorsForPlatform(page.Errors, normalized)
			}
			pages[pIdx] = page
		}
		journey.Pages = pages
		journeys[jIdx] = journey
	}
	scenario.Journeys = journeys
	return scenario
}

func mobileVitalsForPage(isEntry bool, platform string) []Vital {
	scale := 1.0
	switch platform {
	case "android":
		scale = 1.25
	case "react-native":
		scale = 1.12
	case "wechat-miniprogram":
		scale = 1.08
	}
	vitals := []Vital{
		{Name: "TTID", Value: Range{Min: 180 * scale, Max: 1400 * scale, Skew: 2}, Odds: 0.92},
		{Name: "TTFD", Value: Range{Min: 420 * scale, Max: 2800 * scale, Skew: 2}, Odds: 0.85},
		{Name: "SLOW_FRAME_RATE", Value: Range{Min: 0.8 * scale, Max: 18 * scale, Skew: 2}, Odds: 0.8},
		{Name: "FROZEN_FRAME_RATE", Value: Range{Min: 0.05 * scale, Max: 2.6 * scale, Skew: 2.2}, Odds: 0.65},
	}
	if isEntry {
		vitals = append([]Vital{
			{Name: "APP_START_COLD", Value: Range{Min: 480 * scale, Max: 3200 * scale, Skew: 2}, Odds: 0.55},
			{Name: "APP_START_WARM", Value: Range{Min: 180 * scale, Max: 1300 * scale, Skew: 2}, Odds: 0.45},
		}, vitals...)
	}
	return vitals
}

func adaptErrorsForPlatform(errors []Error, platform string) []Error {
	adapted := make([]Error, len(errors))
	for i, item := range errors {
		switch platform {
		case "harmonyos":
			item.Name = "BusinessError"
			item.Mechanism = "arkts.manual"
			item.Stack = "    at submit (entry/src/main/ets/pages/Checkout.ets:42:8)"
		case "flutter":
			item.Name = "StateError"
			item.Mechanism = "flutter.framework"
			item.Stack = "#0      Checkout.submit (package:shop/checkout.dart:42:8)"
		case "ios":
			item.Name = pickString(i, "NSInvalidArgumentException", "EXC_BAD_ACCESS", "URLError")
			item.Mechanism = "ios.ns_exception"
			item.Stack = "0   ShopApp   0x0000000104a2b1c0 $s7ShopApp12OrderServiceC6submityyKF + 128\n1   ShopApp   0x0000000104a2c440 -[OrderViewController submitOrder:] + 44\n2   UIKitCore 0x000000019b120000 -[UIApplication sendAction:to:from:forEvent:] + 96"
		case "android":
			item.Name = pickString(i, "NullPointerException", "IllegalStateException", "SocketTimeoutException")
			item.Mechanism = "android.uncaught_exception"
			item.Stack = "java.lang.NullPointerException: " + item.Message + "\n\tat com.example.shop.checkout.CheckoutActivity.submitOrder(CheckoutActivity.kt:84)\n\tat com.example.shop.checkout.CheckoutViewModel.confirm(CheckoutViewModel.kt:42)"
		case "wechat-miniprogram":
			item.Mechanism = "wx.on_error"
			if i%2 == 0 {
				item.Stack = "TypeError: " + item.Message + "\n    at submitOrder (https://usr/app-service.js:1:45210)\n    at onTapPay (https://usr/subpkg/checkout/app-service.js:1:38912)\n    at e.safeCallback (https://lib/WAServiceMainContext.js:1:120312)"
			} else {
				item.Stack = "submitOrder@app-service.js:1:45210\nonTapPay@subpkg/checkout/app-service.js:1:38912"
			}
		default: // react-native
			item.Mechanism = "rn.global_error"
			if i%2 == 0 {
				item.Stack = "TypeError: " + item.Message + "\n    at submitOrder (address at index.android.bundle:1:45210)\n    at onPress (address at index.android.bundle:1:38912)"
			} else {
				item.Stack = "submitOrder@main.jsbundle:1:45210\nonPress@app:///main.jsbundle:1:38912"
			}
		}
		adapted[i] = item
	}
	return adapted
}

func pickString(index int, values ...string) string {
	return values[index%len(values)]
}

func intPtr(v int) *int { return &v }

func iosClients() []Client {
	return []Client{
		{
			Name: "ios-iphone16pro", Weight: 38, Country: "US",
			UserAgent: "OpenRUM-iOS/0.1.0 (iPhone17,1; iOS 18.3)",
			Device: &event.DeviceContext{
				Manufacturer: "Apple", Model: "iPhone17,1", OSName: "iOS", OSVersion: "18.3",
				DeviceType: "mobile", ScreenWidth: intPtr(1206), ScreenHeight: intPtr(2622),
				Locale: "en-US", NetworkType: "wifi",
			},
		},
		{
			Name: "ios-iphone15promax", Weight: 32, Country: "CN",
			UserAgent: "OpenRUM-iOS/0.1.0 (iPhone16,2; iOS 18.2)",
			Device: &event.DeviceContext{
				Manufacturer: "Apple", Model: "iPhone16,2", OSName: "iOS", OSVersion: "18.2",
				DeviceType: "mobile", ScreenWidth: intPtr(1290), ScreenHeight: intPtr(2796),
				Locale: "zh-CN", NetworkType: "cellular",
			},
		},
		{
			Name: "ios-iphone14", Weight: 20, Country: "JP",
			UserAgent: "OpenRUM-iOS/0.1.0 (iPhone15,2; iOS 17.6)",
			Device: &event.DeviceContext{
				Manufacturer: "Apple", Model: "iPhone15,2", OSName: "iOS", OSVersion: "17.6",
				DeviceType: "mobile", ScreenWidth: intPtr(1179), ScreenHeight: intPtr(2556),
				Locale: "ja-JP", NetworkType: "wifi",
			},
		},
		{
			Name: "ios-ipadpro", Weight: 10, Country: "GB",
			UserAgent: "OpenRUM-iOS/0.1.0 (iPad14,3; iOS 18.2)",
			Device: &event.DeviceContext{
				Manufacturer: "Apple", Model: "iPad14,3", OSName: "iOS", OSVersion: "18.2",
				DeviceType: "tablet", ScreenWidth: intPtr(2048), ScreenHeight: intPtr(2732),
				Locale: "en-GB", NetworkType: "wifi",
			},
		},
	}
}

func androidClients() []Client {
	return []Client{
		{
			Name: "android-pixel9pro", Weight: 34, Country: "US",
			UserAgent: "OpenRUM-Android/0.1.0 (Pixel 9 Pro; Android 15)",
			Device: &event.DeviceContext{
				Manufacturer: "Google", Model: "Pixel 9 Pro", OSName: "Android", OSVersion: "15",
				APILevel: intPtr(35), DeviceType: "mobile", ScreenWidth: intPtr(1280), ScreenHeight: intPtr(2856),
				Locale: "en-US", NetworkType: "wifi",
			},
		},
		{
			Name: "android-xiaomi14", Weight: 30, Country: "CN",
			UserAgent: "OpenRUM-Android/0.1.0 (Xiaomi 14; Android 14)",
			Device: &event.DeviceContext{
				Manufacturer: "Xiaomi", Model: "24031PN0DC", OSName: "Android", OSVersion: "14",
				APILevel: intPtr(34), DeviceType: "mobile", ScreenWidth: intPtr(1200), ScreenHeight: intPtr(2670),
				Locale: "zh-CN", NetworkType: "cellular",
			},
		},
		{
			Name: "android-s24ultra", Weight: 24, Country: "DE",
			UserAgent: "OpenRUM-Android/0.1.0 (SM-S928B; Android 14)",
			Device: &event.DeviceContext{
				Manufacturer: "Samsung", Model: "SM-S928B", OSName: "Android", OSVersion: "14",
				APILevel: intPtr(34), DeviceType: "mobile", ScreenWidth: intPtr(1440), ScreenHeight: intPtr(3120),
				Locale: "de-DE", NetworkType: "wifi",
			},
		},
		{
			Name: "android-oneplus12", Weight: 12, Country: "IN",
			UserAgent: "OpenRUM-Android/0.1.0 (CPH2581; Android 13)",
			Device: &event.DeviceContext{
				Manufacturer: "OnePlus", Model: "CPH2581", OSName: "Android", OSVersion: "13",
				APILevel: intPtr(33), DeviceType: "mobile", ScreenWidth: intPtr(1440), ScreenHeight: intPtr(3168),
				Locale: "en-IN", NetworkType: "cellular",
			},
		},
	}
}

func reactNativeClients() []Client {
	ios := iosClients()
	android := androidClients()
	combined := make([]Client, 0, len(ios)+len(android))
	for _, c := range ios {
		c.Name = "rn-" + c.Name
		c.Weight = max(1, c.Weight*55/100)
		combined = append(combined, c)
	}
	for _, c := range android {
		c.Name = "rn-" + c.Name
		c.Weight = max(1, c.Weight*45/100)
		combined = append(combined, c)
	}
	return combined
}

func wechatMiniProgramClients() []Client {
	return []Client{
		{
			Name: "wxmp-iphone16pro", Weight: 36, Country: "CN",
			UserAgent: "MicroMessenger/8.0.54 (iPhone17,1; iOS 18.3)",
			Device: &event.DeviceContext{
				Manufacturer: "Apple", Model: "iPhone 16 Pro", OSName: "iOS", OSVersion: "18.3",
				DeviceType: "mobile", ScreenWidth: intPtr(393), ScreenHeight: intPtr(852),
				Locale: "zh-CN", NetworkType: "wifi",
			},
		},
		{
			Name: "wxmp-huawei-mate60", Weight: 28, Country: "CN",
			UserAgent: "MicroMessenger/8.0.54 (ALN-AL00; HarmonyOS 4.2)",
			Device: &event.DeviceContext{
				Manufacturer: "HUAWEI", Model: "ALN-AL00", OSName: "Android", OSVersion: "14",
				DeviceType: "mobile", ScreenWidth: intPtr(412), ScreenHeight: intPtr(915),
				Locale: "zh-CN", NetworkType: "cellular",
			},
		},
		{
			Name: "wxmp-xiaomi14", Weight: 24, Country: "CN",
			UserAgent: "MicroMessenger/8.0.54 (24031PN0DC; Android 14)",
			Device: &event.DeviceContext{
				Manufacturer: "Xiaomi", Model: "24031PN0DC", OSName: "Android", OSVersion: "14",
				DeviceType: "mobile", ScreenWidth: intPtr(400), ScreenHeight: intPtr(890),
				Locale: "zh-CN", NetworkType: "wifi",
			},
		},
		{
			Name: "wxmp-macbook", Weight: 12, Country: "CN",
			UserAgent: "MicroMessenger/3.8.10 (Macintosh; macOS 15.2)",
			Device: &event.DeviceContext{
				Manufacturer: "Apple", Model: "MacBook Pro", OSName: "macOS", OSVersion: "15.2",
				DeviceType: "desktop", ScreenWidth: intPtr(1440), ScreenHeight: intPtr(900),
				Locale: "zh-CN", NetworkType: "wifi",
			},
		},
	}
}
