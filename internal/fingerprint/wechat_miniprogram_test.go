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

func TestParseInAppFramesDoesNotAlterWebOrRNPathsAndAudioFiles(t *testing.T) {
	webStack := `TypeError: boom
    at render (https://cdn.example.com/appservice/main.js:12:4)
    at boot (https://cdn.example.com/__APP__/entry.js:3:1)
    at playAudio (https://cdn.example.com/audio/WAContext.js:44:8)`

	gotWeb := ParseInAppFrames(webStack, 4)
	wantWeb := []string{
		"render@appservice/main.js",
		"boot@__APP__/entry.js",
		"playaudio@audio/WAContext.js",
	}
	if !reflect.DeepEqual(gotWeb, wantWeb) {
		t.Fatalf("Web frames regression: got %v, want %v", gotWeb, wantWeb)
	}

	webAppServiceStack := `TypeError: boom
    at submit (https://cdn.example.com/app-service.js:12:4)
    at playAudio (https://cdn.example.com/audio/WAContext.js:44:8)`
	gotWebAppService := ParseInAppFrames(webAppServiceStack, 4)
	wantWebAppService := []string{
		"submit@app-service.js",
		"playaudio@audio/WAContext.js",
	}
	if !reflect.DeepEqual(gotWebAppService, wantWebAppService) {
		t.Fatalf("Web app-service.js regression: got %v, want %v", gotWebAppService, wantWebAppService)
	}

	rnStack := `TypeError: boom
    at submitOrder (address at index.android.bundle:1:45210)
    at onPress (app:///appservice/main.jsbundle:10:2)`

	gotRN := ParseInAppFrames(rnStack, 4)
	wantRN := []string{
		"submitorder@index.android.bundle",
		"onpress@appservice/main.jsbundle",
	}
	if !reflect.DeepEqual(gotRN, wantRN) {
		t.Fatalf("RN frames regression: got %v, want %v", gotRN, wantRN)
	}
}
