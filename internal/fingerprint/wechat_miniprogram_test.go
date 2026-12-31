package fingerprint

import (
	"reflect"
	"testing"
)

func TestParseInAppFramesHandlesWeChatMiniProgramStacks(t *testing.T) {
	v8Stack := `TypeError: Cannot read property 'total' of undefined
    at submitOrder (https://usr/app-service.js:1:45210)
    at onTapPay (https://usr/subpkg/checkout/app-service.js:1:38912)
    at e.safeCallback (https://lib/WAServiceMainContext.js:1:120312)
    at l (https://lib/WASubContext.js:1:88210)`

	gotV8 := ParseInAppFrames(v8Stack, 4)
	wantV8 := []string{
		"submitorder@app-service.js",
		"ontappay@subpkg/checkout/app-service.js",
	}
	if !reflect.DeepEqual(gotV8, wantV8) {
		t.Fatalf("WeChat V8 frames = %v, want %v", gotV8, wantV8)
	}

	jscAndDevToolsStack := `submitOrder@app-service.js:1:45210
onTapPay@subpkg/checkout/app-service.js:1:38912
    at renderPrice (http://127.0.0.1:38219/appservice/app-service.js:1:22014)
    at onLoad (weapp:///pages/order/detail.js:18:10)
    at safeCallback (WAServiceMainContext.js:1:120312)`

	gotMixed := ParseInAppFrames(jscAndDevToolsStack, 4)
	wantMixed := []string{
		"submitorder@app-service.js",
		"ontappay@subpkg/checkout/app-service.js",
		"renderprice@app-service.js",
		"onload@pages/order/detail.js",
	}
	if !reflect.DeepEqual(gotMixed, wantMixed) {
		t.Fatalf("WeChat JSC/DevTools frames = %v, want %v", gotMixed, wantMixed)
	}
}
