package internal

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/metadata"
)

type fakeReplayCleanupStore struct {
	expired []metadata.ExpiredReplay
	deleted []uuid.UUID
}

func (f *fakeReplayCleanupStore) ListExpired(context.Context, time.Time, int) ([]metadata.ExpiredReplay, error) {
	return f.expired, nil
}

func (f *fakeReplayCleanupStore) Delete(_ context.Context, _ uuid.UUID, sessionID uuid.UUID) error {
	f.deleted = append(f.deleted, sessionID)
	return nil
}

type fakeReplayObjectDeleter struct {
	errs    map[string]error
	deleted []string
}

func (f *fakeReplayObjectDeleter) Delete(_ context.Context, key string) error {
	f.deleted = append(f.deleted, key)
	return f.errs[key]
}

type httpStatusError struct{ code int }

func (e httpStatusError) Error() string       { return "storage error" }
func (e httpStatusError) HTTPStatusCode() int { return e.code }

func TestReplayCleanupJobHandlesMissingAndForbiddenObjects(t *testing.T) {
	projectID := uuid.New()
	session1 := uuid.New()
	session2 := uuid.New()
	store := &fakeReplayCleanupStore{
		expired: []metadata.ExpiredReplay{
			{ProjectID: projectID, SessionID: session1, ObjectKeys: []string{"replays/a/000000.json.gz", "replays/a/000001.json.gz"}},
			{ProjectID: projectID, SessionID: session2, ObjectKeys: []string{"replays/b/000000.json.gz"}},
		},
	}
	deleter := &fakeReplayObjectDeleter{
		errs: map[string]error{
			"replays/a/000001.json.gz": httpStatusError{code: 404},
			"replays/b/000000.json.gz": httpStatusError{code: 403},
		},
	}

	job := NewReplayCleanupJob(store, deleter)
	summary, err := job.RunOnce(context.Background())
	if err != nil {
		t.Fatalf("RunOnce() unexpected error: %v", err)
	}
	if summary.DeletedReplays != 2 || summary.DeletedObjects != 1 || len(summary.RetainedObjects) != 1 {
		t.Fatalf("unexpected summary: %+v", summary)
	}
	if len(store.deleted) != 2 {
		t.Fatalf("deleted metadata rows = %d, want 2", len(store.deleted))
	}
}

func TestReplayCleanupJobStopsOnTransientDeleteError(t *testing.T) {
	projectID := uuid.New()
	sessionID := uuid.New()
	store := &fakeReplayCleanupStore{
		expired: []metadata.ExpiredReplay{
			{ProjectID: projectID, SessionID: sessionID, ObjectKeys: []string{"replays/x/000000.json.gz"}},
		},
	}
	deleter := &fakeReplayObjectDeleter{
		errs: map[string]error{"replays/x/000000.json.gz": errors.New("network timeout")},
	}
	job := NewReplayCleanupJob(store, deleter)
	if _, err := job.RunOnce(context.Background()); err == nil {
		t.Fatal("expected error on transient failure")
	}
	if len(store.deleted) != 0 {
		t.Fatal("metadata row must not be deleted on transient object storage error")
	}
}
