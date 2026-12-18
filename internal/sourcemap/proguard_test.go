package sourcemap

import (
	"context"
	"crypto/sha256"
	"testing"

	"github.com/google/uuid"
)

const sampleProGuardMapping = `# compiler: R8
# compiler_version: 8.5.35
com.example.shop.checkout.OrderRepository -> a.b.c:
# {"id":"sourceFile","fileName":"OrderRepository.kt"}
    java.lang.String baseUrl -> a
    10:25:void submitOrder(java.lang.String):80:95 -> b
    30:35:com.example.shop.checkout.PriceCalculator.calculateTotal(int):42 -> b
com.example.shop.ui.CheckoutActivity -> a.b.d:
# {"id":"sourceFile","fileName":"CheckoutActivity.kt"}
    1:5:void onPayClick():112:116 -> a
`

type stubArtifactLister struct {
	artifacts []Artifact
}

func (s stubArtifactLister) ReadyArtifacts(context.Context, uuid.UUID, string, string) ([]Artifact, error) {
	return s.artifacts, nil
}

type stubObjectStorage struct {
	objects map[string][]byte
}

func (s stubObjectStorage) Read(_ context.Context, key string, _ int64) ([]byte, error) {
	data, ok := s.objects[key]
	if !ok {
		return nil, &ResolveError{Code: FailureMissingArtifact}
	}
	return data, nil
}

func (s stubObjectStorage) Put(context.Context, string, string, []byte) error { return nil }
func (s stubObjectStorage) Delete(context.Context, string) error              { return nil }

func TestMapperDeobfuscatesAndroidProGuardStack(t *testing.T) {
	rawBytes := []byte(sampleProGuardMapping)
	sum := sha256.Sum256(rawBytes)
	projectID := uuid.New()
	key := "projects/p/releases/r/artifacts/a/mapping.txt"

	mapper := NewMapper(
		stubArtifactLister{artifacts: []Artifact{{
			ID:           uuid.New(),
			ProjectID:    projectID,
			Release:      "2.4.0",
			Dist:         "20400",
			ArtifactName: "mapping.txt",
			ArtifactType: "proguard",
			OSSKey:       key,
			SHA256:       sum[:],
			SizeBytes:    int64(len(rawBytes)),
		}}},
		stubObjectStorage{objects: map[string][]byte{key: rawBytes}},
		nil,
	)

	stack := `java.lang.IllegalStateException: Payment rejected
	at a.b.c.b(SourceFile:15)
	at a.b.d.a(SourceFile:3)
	at android.view.View.performClick(View.java:7659)`

	mapped, err := mapper.MapStack(context.Background(), projectID, "2.4.0", "20400", stack)
	if err != nil {
		t.Fatalf("MapStack error: %v", err)
	}
	if mapped.Status != "partial" || len(mapped.Frames) != 3 {
		t.Fatalf("status=%q frames=%+v", mapped.Status, mapped.Frames)
	}
	first := mapped.Frames[0].Original
	if first == nil || first.Function != "com.example.shop.checkout.OrderRepository.submitOrder" ||
		first.Source != "com/example/shop/checkout/OrderRepository.kt" || first.Line != 85 {
		t.Fatalf("unexpected first frame: %+v", first)
	}
	second := mapped.Frames[1].Original
	if second == nil || second.Function != "com.example.shop.ui.CheckoutActivity.onPayClick" ||
		second.Source != "com/example/shop/ui/CheckoutActivity.kt" || second.Line != 114 {
		t.Fatalf("unexpected second frame: %+v", second)
	}
	if mapped.Frames[2].Original != nil {
		t.Fatalf("expected framework frame to remain unmapped, got %+v", mapped.Frames[2].Original)
	}
}
