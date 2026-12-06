package sourcemap

import (
	"context"
	"errors"
	"testing"
)

type deleteOnlyStorage struct{ deleteErr error }

func (storage deleteOnlyStorage) Put(context.Context, string, string, []byte) error { return nil }
func (storage deleteOnlyStorage) Delete(context.Context, string) error              { return storage.deleteErr }
func (storage deleteOnlyStorage) Read(context.Context, string, int64) ([]byte, error) {
	return nil, nil
}

func TestForbiddenDeleteIsACapabilityNotAnOutage(t *testing.T) {
	switcher := NewSwitchableStorage(deleteOnlyStorage{deleteErr: statusError{status: 403}}, nil)
	if err := switcher.Delete(t.Context(), "a.map"); !IsForbidden(err) {
		t.Fatalf("err=%v", err)
	}
	if switcher.DeleteAllowed() || switcher.State() != StorageReady {
		t.Fatalf("deleteAllowed=%v state=%s", switcher.DeleteAllowed(), switcher.State())
	}
	switcher.Swap(deleteOnlyStorage{}, nil)
	if !switcher.DeleteAllowed() {
		t.Fatal("a new client must start without the old delete limit")
	}
}

func TestOtherDeleteFailuresStillMarkStorageUnavailable(t *testing.T) {
	switcher := NewSwitchableStorage(deleteOnlyStorage{deleteErr: errors.New("connection refused")}, nil)
	_ = switcher.Delete(t.Context(), "a.map")
	if !switcher.DeleteAllowed() || switcher.State() != StorageUnavailable {
		t.Fatalf("deleteAllowed=%v state=%s", switcher.DeleteAllowed(), switcher.State())
	}
}

func TestFinishProbeTurnsDeleteFailuresIntoWarnings(t *testing.T) {
	result := StorageProbeResult{}
	finishProbe(&result, StorageProbeStep{Name: "delete", Status: "failed", ErrorCode: "network"})
	if !result.Success || len(result.Warnings) != 1 || result.Warnings[0] != "cleanup_failed" {
		t.Fatalf("result=%+v", result)
	}
}

type abortOnlyStorage struct {
	deleteOnlyStorage
	abortErr error
}

func (abortOnlyStorage) CreateMultipartUpload(context.Context, string, string) (string, error) {
	return "u", nil
}
func (abortOnlyStorage) UploadPart(context.Context, string, string, int, []byte) (string, error) {
	return "e", nil
}
func (abortOnlyStorage) CompleteMultipartUpload(context.Context, string, string, []UploadedPart) error {
	return nil
}
func (storage abortOnlyStorage) AbortMultipartUpload(context.Context, string, string) error {
	return storage.abortErr
}

func TestForbiddenAbortDoesNotMarkStorageUnavailable(t *testing.T) {
	switcher := NewSwitchableStorage(abortOnlyStorage{abortErr: statusError{status: 403}}, nil)
	if err := switcher.AbortMultipartUpload(t.Context(), "a.map", "u"); !IsForbidden(err) {
		t.Fatalf("err=%v", err)
	}
	if switcher.State() != StorageReady {
		t.Fatalf("a refused abort is a missing permission, not an outage: state=%s", switcher.State())
	}
	switcher.Swap(abortOnlyStorage{abortErr: errors.New("connection refused")}, nil)
	_ = switcher.AbortMultipartUpload(t.Context(), "a.map", "u")
	if switcher.State() != StorageUnavailable {
		t.Fatalf("state=%s", switcher.State())
	}
	// A backend without multipart support cannot take uploads above one part.
	if _, err := NewSwitchableStorage(deleteOnlyStorage{}, nil).CreateMultipartUpload(t.Context(), "a.map", "application/json"); !errors.Is(err, ErrInvalidStorage) {
		t.Fatalf("err=%v", err)
	}
}
