package sourcemap

import (
	"context"
	"crypto/sha256"
	"testing"

	"github.com/google/uuid"
)

func TestMapperResolvesAppleStackWithDSYMSymbolTable(t *testing.T) {
	tableJSON := []byte(`{
		"format": "openrum-dsym-v1",
		"uuid": "A1B2C3D4-E5F6-4789-8012-3456789ABCDE",
		"image": "ShopApp",
		"arch": "arm64",
		"symbols": [
			{ "offset": 4096, "size": 512, "symbol": "ShopApp.OrderService.submit()", "file": "OrderService.swift", "line": 42 },
			{ "offset": 8192, "size": 256, "symbol": "-[OrderViewController submitOrder:]", "file": "OrderViewController.m", "line": 88 }
		]
	}`)
	sum := sha256.Sum256(tableJSON)
	projectID := uuid.New()
	artifact := Artifact{
		ID:           uuid.New(),
		Release:      "2.4.0",
		Dist:         "20400",
		ArtifactName: "ShopApp.openrum-dsym.json",
		ArtifactType: "dsym",
		OSSKey:       "dsym/ShopApp.openrum-dsym.json",
		SHA256:       sum[:],
		SizeBytes:    int64(len(tableJSON)),
	}
	mapper := NewMapper(
		stubArtifactLister{artifacts: []Artifact{artifact}},
		stubObjectStorage{objects: map[string][]byte{artifact.OSSKey: tableJSON}},
		nil,
	)

	stack := "0   ShopApp   0x0000000104a01040 0x104a00000 + 4160\n1   ShopApp   0x0000000104a02020 0x104a00000 + 8224"
	mapped, err := mapper.MapStack(context.Background(), projectID, "2.4.0", "20400", stack)
	if err != nil {
		t.Fatalf("MapStack returned error: %v", err)
	}
	if mapped.Status != "mapped" {
		t.Fatalf("status = %q, want mapped (failure=%q)", mapped.Status, mapped.Failure)
	}
	if len(mapped.Frames) != 2 {
		t.Fatalf("frames = %d, want 2", len(mapped.Frames))
	}
	if mapped.Frames[0].Original == nil || mapped.Frames[0].Original.Function != "ShopApp.OrderService.submit()" || mapped.Frames[0].Original.Line != 42 {
		t.Fatalf("unexpected frame[0]: %+v", mapped.Frames[0])
	}
	if mapped.Frames[1].Original == nil || mapped.Frames[1].Original.Source != "OrderViewController.m" || mapped.Frames[1].Original.Line != 88 {
		t.Fatalf("unexpected frame[1]: %+v", mapped.Frames[1])
	}
}
