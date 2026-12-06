package internal

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/sourcemap"
)

type fakeSourceMapCleanupStore struct {
	pending        []CleanupArtifactRef
	uploads        []CleanupUploadRef
	deletedPending []uuid.UUID
	deletedUploads []uuid.UUID
	lastCutoff     time.Time
}

func (store *fakeSourceMapCleanupStore) ListExpiredPendingArtifacts(_ context.Context, olderThan time.Time, _ int) ([]CleanupArtifactRef, error) {
	store.lastCutoff = olderThan
	return store.pending, nil
}

func (store *fakeSourceMapCleanupStore) DeletePendingArtifactRow(_ context.Context, artifactID uuid.UUID) error {
	store.deletedPending = append(store.deletedPending, artifactID)
	return nil
}

func (store *fakeSourceMapCleanupStore) ListExpiredUploads(context.Context, time.Time, int) ([]CleanupUploadRef, error) {
	return store.uploads, nil
}

func (store *fakeSourceMapCleanupStore) DeleteUploadRow(_ context.Context, artifactID uuid.UUID) error {
	store.deletedUploads = append(store.deletedUploads, artifactID)
	return nil
}

type fakeCleanupStorage struct {
	state       sourcemap.StorageState
	deletedKeys []string
	deleteErr   error
	aborted     []string
	abortErr    error
}

func (storage *fakeCleanupStorage) State() sourcemap.StorageState { return storage.state }
func (storage *fakeCleanupStorage) Delete(_ context.Context, key string) error {
	if storage.deleteErr != nil {
		return storage.deleteErr
	}
	storage.deletedKeys = append(storage.deletedKeys, key)
	return nil
}
func (storage *fakeCleanupStorage) AbortMultipartUpload(_ context.Context, _, uploadID string) error {
	if storage.abortErr != nil {
		return storage.abortErr
	}
	storage.aborted = append(storage.aborted, uploadID)
	return nil
}

type statusStorageError int

func (err statusStorageError) Error() string       { return "storage error" }
func (err statusStorageError) HTTPStatusCode() int { return int(err) }

func TestSourceMapCleanupAbortsExpiredUploadsAndDropsRows(t *testing.T) {
	singleID, multipartID, orphanID := uuid.New(), uuid.New(), uuid.New()
	store := &fakeSourceMapCleanupStore{
		pending: []CleanupArtifactRef{
			{ID: singleID, OSSKey: "p/a1/app.js.map"},
			// Its map was never written, so there is nothing to delete.
			{ID: multipartID, OSSKey: "p/a2/vendor.js.map", MultipartActive: true},
		},
		uploads: []CleanupUploadRef{
			{ArtifactID: multipartID, ObjectKey: "p/a2/vendor.js.map", UploadID: "u-2"},
			// An upload whose project was deleted outlives its artifact row.
			{ArtifactID: orphanID, ObjectKey: "p/a3/gone.js.map", UploadID: "u-3"},
		},
	}
	storage := &fakeCleanupStorage{state: sourcemap.StorageReady}
	job := NewSourceMapCleanupJob(store, storage)
	fixedNow := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	job.now = func() time.Time { return fixedNow }

	summary, err := job.RunOnce(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if summary.DeletedPendingArtifacts != 2 || summary.DeletedObjects != 1 || summary.AbortedUploads != 2 {
		t.Fatalf("summary=%+v", summary)
	}
	if !store.lastCutoff.Equal(fixedNow.Add(-PendingArtifactTTL)) {
		t.Fatalf("cutoff=%v", store.lastCutoff)
	}
	if !slices.Equal(storage.deletedKeys, []string{"p/a1/app.js.map"}) || !slices.Equal(storage.aborted, []string{"u-2", "u-3"}) {
		t.Fatalf("deleted=%v aborted=%v", storage.deletedKeys, storage.aborted)
	}
	if !slices.Equal(store.deletedPending, []uuid.UUID{singleID, multipartID}) || !slices.Equal(store.deletedUploads, []uuid.UUID{multipartID, orphanID}) {
		t.Fatalf("deletedPending=%v deletedUploads=%v", store.deletedPending, store.deletedUploads)
	}
}

func TestSourceMapCleanupReportsMissingPermissionsWithoutStopping(t *testing.T) {
	store := &fakeSourceMapCleanupStore{
		pending: []CleanupArtifactRef{{ID: uuid.New(), OSSKey: "a.map"}, {ID: uuid.New(), OSSKey: "b.map"}},
		uploads: []CleanupUploadRef{{ArtifactID: uuid.New(), ObjectKey: "c.map", UploadID: "u-c"}, {ArtifactID: uuid.New(), ObjectKey: "d.map", UploadID: "u-d"}},
	}
	storage := &fakeCleanupStorage{state: sourcemap.StorageReady, deleteErr: statusStorageError(403), abortErr: statusStorageError(403)}
	summary, err := NewSourceMapCleanupJob(store, storage).RunOnce(t.Context())
	if err != nil {
		t.Fatalf("missing permissions must not fail the sweep: %v", err)
	}
	// Rows of expired artifacts go even though their maps stay in the bucket.
	if summary.DeletedPendingArtifacts != 2 || !slices.Equal(summary.RetainedObjects, []string{"a.map", "b.map"}) {
		t.Fatalf("summary=%+v", summary)
	}
	// Uploads that could not be aborted stay recorded, to be retried next sweep.
	if !slices.Equal(summary.AbortForbidden, []string{"c.map", "d.map"}) || len(store.deletedUploads) != 0 {
		t.Fatalf("summary=%+v deletedUploads=%v", summary, store.deletedUploads)
	}
}

func TestSourceMapCleanupForgetsUploadsStorageNoLongerKnows(t *testing.T) {
	id := uuid.New()
	store := &fakeSourceMapCleanupStore{uploads: []CleanupUploadRef{{ArtifactID: id, ObjectKey: "a.map", UploadID: "u"}}}
	storage := &fakeCleanupStorage{state: sourcemap.StorageReady, abortErr: statusStorageError(404)}
	summary, err := NewSourceMapCleanupJob(store, storage).RunOnce(t.Context())
	if err != nil || summary.AbortedUploads != 0 || !slices.Equal(store.deletedUploads, []uuid.UUID{id}) {
		t.Fatalf("summary=%+v err=%v deletedUploads=%v", summary, err, store.deletedUploads)
	}
}

func TestSourceMapCleanupSkipsUnavailableStorageAndStopsOnOutages(t *testing.T) {
	store := &fakeSourceMapCleanupStore{
		pending: []CleanupArtifactRef{{ID: uuid.New(), OSSKey: "a.map"}},
		uploads: []CleanupUploadRef{{ArtifactID: uuid.New(), ObjectKey: "b.map", UploadID: "u"}},
	}
	unconfigured := &fakeCleanupStorage{state: sourcemap.StorageNotConfigured}
	summary, err := NewSourceMapCleanupJob(store, unconfigured).RunOnce(t.Context())
	if err != nil || summary.DeletedPendingArtifacts != 0 || len(store.deletedPending) != 0 || len(unconfigured.aborted) != 0 {
		t.Fatalf("unconfigured summary=%+v err=%v", summary, err)
	}

	transient := &fakeCleanupStorage{state: sourcemap.StorageReady, deleteErr: errors.New("network down")}
	if _, err := NewSourceMapCleanupJob(store, transient).RunOnce(t.Context()); err == nil || len(store.deletedPending) != 0 {
		t.Fatalf("expected error without deleting catalog rows, err=%v deleted=%v", err, store.deletedPending)
	}

	store.pending = nil
	transient = &fakeCleanupStorage{state: sourcemap.StorageReady, abortErr: errors.New("network down")}
	if _, err := NewSourceMapCleanupJob(store, transient).RunOnce(t.Context()); err == nil || len(store.deletedUploads) != 0 {
		t.Fatalf("expected error without forgetting uploads, err=%v deleted=%v", err, store.deletedUploads)
	}
}
