package fingerprint

import "testing"

func TestParseInAppFramesParsesAppleBacktraceAndIgnoresSystemImages(t *testing.T) {
	stack := `0   CoreFoundation                      0x000000018a123456 __exceptionPreprocess + 164
1   libobjc.A.dylib                     0x0000000183123000 objc_exception_throw + 60
2   OpenRUM                             0x0000000105100000 $s7OpenRUM12CrashCaptureyyF + 32
3   ShopApp                             0x0000000104a2b1c0 $s7ShopApp12OrderServiceC6submityyKF + 128
4   ShopApp                             0x0000000104a2c440 -[OrderViewController submitOrder:] + 44
5   UIKitCore                           0x000000019b120000 -[UIApplication sendAction:to:from:forEvent:] + 96`

	frames := ParseInAppFrames(stack, 3)
	if len(frames) != 2 {
		t.Fatalf("expected 2 in-app Apple frames, got %v", frames)
	}
	if frames[0] != "$s7shopapp12orderservicec6submityykf@shopapp" {
		t.Fatalf("unexpected first frame: %q", frames[0])
	}
	if frames[1] != "-[orderviewcontroller submitorder:]@shopapp" {
		t.Fatalf("unexpected second frame: %q", frames[1])
	}

	// Same crash with different ASLR load addresses must produce identical frames.
	shifted := `0   ShopApp                             0x0000000109ff11c0 $s7ShopApp12OrderServiceC6submityyKF + 256
1   ShopApp                             0x0000000109ff2440 -[OrderViewController submitOrder:] + 88`
	shiftedFrames := ParseInAppFrames(shifted, 3)
	if len(shiftedFrames) != len(frames) || shiftedFrames[0] != frames[0] || shiftedFrames[1] != frames[1] {
		t.Fatalf("ASLR-shifted frames did not match: got %v want %v", shiftedFrames, frames)
	}
}

func TestParseInAppFramesAppleFallsBackToSystemFrames(t *testing.T) {
	stack := `0   UIKitCore                           0x000000019b120000 -[UIView layoutSubviews] + 24
1   QuartzCore                          0x000000019c120000 -[CALayer layoutSublayers] + 152`

	frames := ParseInAppFrames(stack, 3)
	if len(frames) != 2 {
		t.Fatalf("expected fallback system frames, got %v", frames)
	}
}
