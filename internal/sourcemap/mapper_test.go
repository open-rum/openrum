package sourcemap

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/google/uuid"
)

type fakeArtifacts struct {
	artifacts []Artifact
	err       error
	calls     int
}

func (finder *fakeArtifacts) ReadyArtifacts(context.Context, uuid.UUID, string, string) ([]Artifact, error) {
	finder.calls++
	return finder.artifacts, finder.err
}

type memoryStorage struct {
	contents []byte
	err      error
	reads    int
}

func (storage *memoryStorage) Put(context.Context, string, string, []byte) error {
	return errors.New("not used")
}
func (storage *memoryStorage) Delete(context.Context, string) error { return errors.New("not used") }
func (storage *memoryStorage) Read(context.Context, string, int64) ([]byte, error) {
	storage.reads++
	return storage.contents, storage.err
}

type statusError struct{ status int }

func (err statusError) Error() string       { return fmt.Sprintf("status %d", err.status) }
func (err statusError) HttpStatusCode() int { return err.status }

var validMap = []byte(`{"version":3,"sourceRoot":"webpack:///","sources":["src/app.ts"],"sourcesContent":["run()"],"names":["run"],"mappings":"AAAAA"}`)

func readyArtifact(contents []byte, name string) Artifact {
	digest := sha256.Sum256(contents)
	return Artifact{ID: uuid.New(), Release: "web@1", ArtifactName: name, OSSKey: "map", SHA256: digest[:], SizeBytes: int64(len(contents))}
}

func TestMapperMapsStackAndKeepsRaw(t *testing.T) {
	artifacts := &fakeArtifacts{artifacts: []Artifact{readyArtifact(validMap, "assets/app.js.map")}}
	mapper := NewMapper(artifacts, &memoryStorage{contents: validMap}, nil)
	raw := "Error: boom\n    at run (https://cdn.example/assets/app.js:1:0)"
	result, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", raw)
	if err != nil || result.Raw != raw || result.Status != "mapped" || len(result.Frames) != 1 || result.Frames[0].Original.Source != "src/app.ts" {
		t.Fatalf("result=%+v err=%v", result, err)
	}
}

func TestMapperIsolatesCorruptMapAndBoundsInput(t *testing.T) {
	contents := []byte(`{"version":3,"mappings":"!"}`)
	artifacts := &fakeArtifacts{artifacts: []Artifact{readyArtifact(contents, "assets/app.js.map")}}
	mapper := NewMapper(artifacts, &memoryStorage{contents: contents}, nil)
	result, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", "at run (https://cdn.example/assets/app.js:1:0)")
	if err != nil || result.Status != "failed" || result.Failure != FailureInvalidMap || result.Raw == "" {
		t.Fatalf("result=%+v err=%v", result, err)
	}
	tooLarge, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", string(make([]byte, MaxStackBytes+1)))
	if err != nil || tooLarge.Failure != FailureResourceLimit {
		t.Fatalf("result=%+v err=%v", tooLarge, err)
	}
}

func TestMapperQueriesCatalogOncePerStackAndSkipsDownloadOnCacheHit(t *testing.T) {
	artifacts := &fakeArtifacts{artifacts: []Artifact{readyArtifact(validMap, "assets/app.js.map")}}
	storage := &memoryStorage{contents: validMap}
	mapper := NewMapper(artifacts, storage, nil)
	raw := "at run (https://cdn.example/assets/app.js:1:0)\nat run (https://cdn.example/assets/app.js:1:0)\nat other (https://cdn.example/assets/other.js:1:0)"
	first, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", raw)
	if err != nil || first.Status != "partial" || artifacts.calls != 1 || storage.reads != 1 || first.Frames[2].Failure != FailureMissingArtifact {
		t.Fatalf("result=%+v catalog=%d reads=%d err=%v", first, artifacts.calls, storage.reads, err)
	}
	second, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", raw)
	if err != nil || second.Status != "partial" || artifacts.calls != 2 || storage.reads != 1 {
		t.Fatalf("result=%+v catalog=%d reads=%d err=%v", second, artifacts.calls, storage.reads, err)
	}
}

func TestMapperReportsTransientFailuresAsRetryable(t *testing.T) {
	raw := "at run (https://cdn.example/assets/app.js:1:0)"
	artifact := readyArtifact(validMap, "assets/app.js.map")
	for name, mapper := range map[string]*Mapper{
		"storage": NewMapper(&fakeArtifacts{artifacts: []Artifact{artifact}}, &memoryStorage{err: errors.New("connection reset")}, nil),
		"denied":  NewMapper(&fakeArtifacts{artifacts: []Artifact{artifact}}, &memoryStorage{err: statusError{status: 403}}, nil),
		"catalog": NewMapper(&fakeArtifacts{err: errors.New("database is down")}, &memoryStorage{contents: validMap}, nil),
		"absent":  NewMapper(&fakeArtifacts{artifacts: []Artifact{artifact}}, nil, nil),
	} {
		if _, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", raw); !errors.Is(err, ErrRetryable) {
			t.Fatalf("%s: err=%v", name, err)
		}
	}
}

func TestMapperRecordsDeletedObjectAsMissingArtifact(t *testing.T) {
	artifacts := &fakeArtifacts{artifacts: []Artifact{readyArtifact(validMap, "assets/app.js.map")}}
	mapper := NewMapper(artifacts, &memoryStorage{err: statusError{status: 404}}, nil)
	result, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", "at run (https://cdn.example/assets/app.js:1:0)")
	if err != nil || result.Status != "failed" || result.Failure != FailureMissingArtifact {
		t.Fatalf("result=%+v err=%v", result, err)
	}
}

func TestMapperMapsReactNativeHermesAndJSCStacks(t *testing.T) {
	androidArtifact := readyArtifact(validMap, "index.android.bundle.map")
	iosArtifact := readyArtifact(validMap, "main.jsbundle.map")
	mapper := NewMapper(&fakeArtifacts{artifacts: []Artifact{androidArtifact, iosArtifact}}, &memoryStorage{contents: validMap}, nil)

	hermesRaw := "TypeError: boom\n    at submitOrder (address at index.android.bundle:1:0)\n    at onPress (app:///index.android.bundle:1:0)"
	hermesResult, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", hermesRaw)
	if err != nil || hermesResult.Status != "mapped" || len(hermesResult.Frames) != 2 ||
		hermesResult.Frames[0].Original == nil || hermesResult.Frames[0].Original.Source != "src/app.ts" {
		t.Fatalf("hermes result=%+v err=%v", hermesResult, err)
	}

	jscRaw := "submitOrder@main.jsbundle:1:0\nonPress@app:///main.jsbundle:1:0"
	jscResult, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", jscRaw)
	if err != nil || jscResult.Status != "mapped" || len(jscResult.Frames) != 2 ||
		jscResult.Frames[0].Original == nil || jscResult.Frames[0].Original.Source != "src/app.ts" {
		t.Fatalf("jsc result=%+v err=%v", jscResult, err)
	}
}

func TestMapperMapsWeChatMiniProgramMainAndSubpackageStacks(t *testing.T) {
	mainArtifact := readyArtifact(validMap, "__APP__/app-service.js.map")
	subpkgArtifact := readyArtifact(validMap, "subpkg/checkout/app-service.js.map")
	mapper := NewMapper(&fakeArtifacts{artifacts: []Artifact{mainArtifact, subpkgArtifact}}, &memoryStorage{contents: validMap}, nil)

	raw := strings.Join([]string{
		"TypeError: Cannot read property 'total' of undefined",
		"    at submitOrder (https://usr/app-service.js:1:0)",
		"    at onTapPay (https://usr/subpkg/checkout/app-service.js:1:0)",
		"    at devCall (http://127.0.0.1:38219/appservice/app-service.js:1:0)",
		"    at weappCall (weapp:///app-service.js:1:0)",
		"    at jscMain (app-service.js:1:0)",
		"jscSubpkg@subpkg/checkout/app-service.js:1:0",
	}, "\n")

	result, err := mapper.MapStack(t.Context(), uuid.New(), "web@1", "", raw)
	if err != nil || result.Status != "mapped" || len(result.Frames) != 6 {
		t.Fatalf("wechat miniprogram result=%+v err=%v", result, err)
	}
	for i, frame := range result.Frames {
		if frame.Original == nil || frame.Original.Source != "src/app.ts" {
			t.Fatalf("frame %d not mapped: %+v", i, frame)
		}
	}
}

type mobileCatalog []Artifact

func (catalog mobileCatalog) ReadyArtifacts(_ context.Context, projectID uuid.UUID, release, dist string) ([]Artifact, error) {
	var matches []Artifact
	for _, artifact := range catalog {
		if artifact.ProjectID == projectID && artifact.Release == release && artifact.Dist == dist {
			matches = append(matches, artifact)
		}
	}
	return matches, nil
}

func TestReactNativeBuildArtifacts(t *testing.T) {
	project := uuid.New()
	storage := stubObjectStorage{objects: map[string][]byte{}}
	catalog := mobileCatalog{}
	add := func(dist, kind, name string, data []byte) {
		a := readyArtifact(data, name)
		a.ProjectID, a.Release, a.Dist, a.ArtifactType, a.OSSKey = project, "2.4", dist, kind, dist+"/"+name
		catalog = append(catalog, a)
		storage.objects[a.OSSKey] = data
	}
	add("android-42", "proguard", "mapping.txt", []byte(sampleProGuardMapping))
	add("ios-42", "dsym", "Shop.openrum-dsym.json", []byte(`{"format":"openrum-dsym-v1","image":"Shop","symbols":[{"offset":4096,"size":256,"symbol":"Shop.checkout()","file":"Shop.swift","line":23}]}`))
	add("android-42", "sourcemap", "index.android.bundle.map", validMap)
	add("ios-42", "sourcemap", "main.jsbundle.map", validMap)
	mapper := NewMapper(catalog, storage, nil)
	for _, tc := range []struct{ dist, stack, source string }{
		{"android-42", "\tat a.b.c.b(SourceFile:15)", "com/example/shop/checkout/OrderRepository.kt"},
		{"ios-42", "0   Shop   0x104a01040 0x104a00000 + 4160", "Shop.swift"},
		{"android-42", "at pay (address at index.android.bundle:1:0)", "src/app.ts"},
		{"ios-42", "at pay (address at main.jsbundle:1:0)", "src/app.ts"},
	} {
		mapped, err := mapper.MapStack(t.Context(), project, "2.4", tc.dist, tc.stack)
		if err != nil || len(mapped.Frames) != 1 || mapped.Frames[0].Original == nil || mapped.Frames[0].Original.Source != tc.source {
			t.Fatalf("%s: %+v %v", tc.stack, mapped, err)
		}
		other, err := mapper.MapStack(t.Context(), project, "2.4", tc.dist+"-other", tc.stack)
		if err != nil || other.Status != "failed" {
			t.Fatalf("cross-build resolution: %+v %v", other, err)
		}
	}
}
