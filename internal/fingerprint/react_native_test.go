package fingerprint

import (
	"reflect"
	"testing"
)

func TestParseInAppFramesHandlesReactNativeHermesAndJSC(t *testing.T) {
	hermesStack := `TypeError: Cannot read property 'total' of undefined
    at submitOrder (address at index.android.bundle:1:45210)
    at anonymous (address at index.android.bundle:1:41002)
    at callFunctionReturnFlushedQueue (address at InternalBytecode.js:1:120)
    at onPress (app:///index.android.bundle:1:38912)`

	got := ParseInAppFrames(hermesStack, 3)
	want := []string{
		"submitorder@index.android.bundle",
		"<anonymous>@index.android.bundle",
		"onpress@index.android.bundle",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Hermes frames = %v, want %v", got, want)
	}

	jscStack := `submitOrder@main.jsbundle:1:45210
onPress@app:///main.jsbundle:1:38912
[native code]`
	gotJSC := ParseInAppFrames(jscStack, 3)
	wantJSC := []string{
		"submitorder@main.jsbundle",
		"onpress@main.jsbundle",
	}
	if !reflect.DeepEqual(gotJSC, wantJSC) {
		t.Fatalf("JSC frames = %v, want %v", gotJSC, wantJSC)
	}
}
