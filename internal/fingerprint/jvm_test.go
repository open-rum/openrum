package fingerprint

import "testing"

func TestParseInAppFramesHandlesAndroidJVMAndKotlinStacks(t *testing.T) {
	stack := `java.lang.IllegalStateException: Order 12345 expired
	at android.os.Handler.handleCallback(Handler.java:958)
	at androidx.lifecycle.LiveData.considerNotify(LiveData.java:133)
	at com.example.shop.checkout.CheckoutViewModel$$ExternalSyntheticLambda3.invoke(CheckoutViewModel.kt:84)
	at com.example.shop.checkout.OrderRepository.submit(OrderRepository.kt:42)
	at kotlinx.coroutines.DispatchedTask.run(DispatchedTask.kt:108)
	at android.os.Looper.loopOnce(Looper.java:205)`

	frames := ParseInAppFrames(stack, 5)
	if len(frames) != 2 {
		t.Fatalf("frames = %#v, want 2 in-app frames", frames)
	}
	want0 := "com.example.shop.checkout.checkoutviewmodel$$lambda.invoke@checkoutviewmodel.kt"
	want1 := "com.example.shop.checkout.orderrepository.submit@orderrepository.kt"
	if frames[0] != want0 || frames[1] != want1 {
		t.Fatalf("frames = %#v, want [%q, %q]", frames, want0, want1)
	}

	// Changing synthetic lambda numbers and dynamic message IDs must keep the same fingerprint.
	otherStack := `java.lang.IllegalStateException: Order 99999 expired
	at com.example.shop.checkout.CheckoutViewModel$$ExternalSyntheticLambda19.invoke(CheckoutViewModel.kt:91)
	at com.example.shop.checkout.OrderRepository.submit(OrderRepository.kt:55)`
	first, err := Compute(Input{ErrorType: "IllegalStateException", Message: "Order 12345 expired", Stack: stack})
	if err != nil {
		t.Fatal(err)
	}
	second, err := Compute(Input{ErrorType: "IllegalStateException", Message: "Order 99999 expired", Stack: otherStack})
	if err != nil {
		t.Fatal(err)
	}
	if first.Value != second.Value {
		t.Fatalf("expected matching fingerprints across dynamic IDs and lambda indices: %q vs %q", first.Value, second.Value)
	}
}

func TestParseInAppFramesFallsBackWhenOnlyFrameworkFramesExist(t *testing.T) {
	stack := `android.os.DeadObjectException: Binder died
	at android.os.BinderProxy.transactNative(Native Method)
	at android.os.BinderProxy.transact(BinderProxy.java:584)
	at android.app.IActivityManager$Stub$Proxy.finishActivity(IActivityManager.java:1024)`

	frames := ParseInAppFrames(stack, 5)
	if len(frames) != 2 {
		t.Fatalf("frames = %#v, want 2 fallback framework frames", frames)
	}
}
