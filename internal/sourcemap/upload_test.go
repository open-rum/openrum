package sourcemap

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"slices"
	"testing"
)

// objectMap is a bucket in memory that answers missing keys as S3 does.
type objectMap struct {
	objects map[string][]byte
	deleted []string
}

func newObjectMap() *objectMap { return &objectMap{objects: map[string][]byte{}} }

func (storage *objectMap) Put(_ context.Context, key, _ string, body []byte) error {
	storage.objects[key] = slices.Clone(body)
	return nil
}

func (storage *objectMap) Delete(_ context.Context, key string) error {
	storage.deleted = append(storage.deleted, key)
	delete(storage.objects, key)
	return nil
}

func (storage *objectMap) Open(_ context.Context, key string) (io.ReadCloser, error) {
	contents, ok := storage.objects[key]
	if !ok {
		return nil, statusError{status: 404}
	}
	return io.NopCloser(bytes.NewReader(contents)), nil
}

func (storage *objectMap) Read(_ context.Context, key string, maximum int64) ([]byte, error) {
	contents, ok := storage.objects[key]
	if !ok {
		return nil, statusError{status: 404}
	}
	if int64(len(contents)) > maximum {
		return nil, &ResolveError{Code: FailureResourceLimit}
	}
	return contents, nil
}

func TestUploadPartsCoverTheMapExactly(t *testing.T) {
	for _, test := range []struct {
		size  int64
		count int
		last  int64
	}{
		{size: 1, count: 1, last: 1},
		{size: UploadPartSize, count: 1, last: UploadPartSize},
		{size: UploadPartSize + 1, count: 2, last: 1},
		{size: MaxMapBytes, count: 8, last: UploadPartSize},
	} {
		if got := UploadPartCount(test.size); got != test.count {
			t.Fatalf("size=%d count=%d want %d", test.size, got, test.count)
		}
		if got := UploadPartLength(test.size, test.count); got != test.last {
			t.Fatalf("size=%d last=%d want %d", test.size, got, test.last)
		}
		if UploadPartLength(test.size, 0) != 0 || UploadPartLength(test.size, test.count+1) != 0 {
			t.Fatalf("size=%d accepts a part outside 1..%d", test.size, test.count)
		}
	}
	if UploadPartCount(0) != 0 {
		t.Fatal("an empty map has no parts")
	}
}

func TestVerifyObjectStreamsAndChecksTheWholeMap(t *testing.T) {
	contents := bytes.Repeat([]byte("x"), int(UploadPartSize)+3)
	digest := sha256.Sum256(contents)
	size := int64(len(contents))
	storage := newObjectMap()
	_ = storage.Put(t.Context(), "a.map", "", contents)
	if err := VerifyObject(t.Context(), storage, "a.map", size, digest[:]); err != nil {
		t.Fatal(err)
	}
	other := sha256.Sum256([]byte("other"))
	if err := VerifyObject(t.Context(), storage, "a.map", size, other[:]); !errors.Is(err, ErrObjectMismatch) {
		t.Fatalf("a wrong digest must not pass: err=%v", err)
	}
	// A longer or shorter object fails even before the digest is compared.
	if err := VerifyObject(t.Context(), storage, "a.map", size-1, digest[:]); !errors.Is(err, ErrObjectMismatch) {
		t.Fatalf("a longer object must not pass: err=%v", err)
	}
	if err := VerifyObject(t.Context(), storage, "a.map", size+1, digest[:]); !errors.Is(err, ErrObjectMismatch) {
		t.Fatalf("a shorter object must not pass: err=%v", err)
	}
}

func TestVerifyObjectReportsAMissingObjectAndRejectsImpossibleMaps(t *testing.T) {
	digest := sha256.Sum256([]byte("x"))
	storage := newObjectMap()
	err := VerifyObject(t.Context(), storage, "missing.map", 1, digest[:])
	if !IsObjectNotFound(err) || IsAvailabilityError(err) {
		t.Fatalf("a missing object must be reported as such, not as an outage: err=%v", err)
	}
	for _, size := range []int64{0, MaxMapBytes + 1} {
		if err := VerifyObject(t.Context(), storage, "a.map", size, digest[:]); !errors.Is(err, ErrObjectMismatch) {
			t.Fatalf("size=%d err=%v", size, err)
		}
	}
	if err := VerifyObject(t.Context(), storage, "a.map", 1, digest[:4]); !errors.Is(err, ErrObjectMismatch) {
		t.Fatalf("short digest err=%v", err)
	}
}
