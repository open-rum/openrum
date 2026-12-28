package internal

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"

	"openrum/internal/metadata"
	"openrum/internal/sourcemap"
)

const (
	// ReplayCleanupInterval controls how often expired Session Replays are swept.
	ReplayCleanupInterval = time.Hour

	replayCleanupBatchLimit = 100
)

type ReplayCleanupStore interface {
	ListExpired(ctx context.Context, now time.Time, limit int) ([]metadata.ExpiredReplay, error)
	Delete(ctx context.Context, projectID, sessionID uuid.UUID) error
}

type ReplayCleanupSummary struct {
	DeletedReplays  int
	DeletedObjects  int
	RetainedObjects []string
}

// ReplayCleanupJob deletes expired Session Replay segment objects from object
// storage and drops their Postgres metadata rows. Credentials without
// DeleteObject permission (HTTP 403) do not stall cleanup: metadata rows are
// still removed and bucket lifecycle rules on the replays/ prefix reclaim space.
type ReplayCleanupJob struct {
	store      ReplayCleanupStore
	storage    ObjectDeleter
	now        func() time.Time
	batchLimit int
}

func NewReplayCleanupJob(store ReplayCleanupStore, storage ObjectDeleter) *ReplayCleanupJob {
	return &ReplayCleanupJob{
		store:      store,
		storage:    storage,
		now:        time.Now,
		batchLimit: replayCleanupBatchLimit,
	}
}

func (job *ReplayCleanupJob) RunOnce(ctx context.Context) (ReplayCleanupSummary, error) {
	var summary ReplayCleanupSummary
	if job == nil || job.store == nil || job.storage == nil {
		return summary, nil
	}
	if state, ok := job.storage.(interface{ State() sourcemap.StorageState }); ok && state.State() != sourcemap.StorageReady {
		return summary, nil
	}

	expired, err := job.store.ListExpired(ctx, job.now().UTC(), job.batchLimit)
	if err != nil {
		return summary, fmt.Errorf("list expired replays: %w", err)
	}
	for _, item := range expired {
		for _, key := range item.ObjectKeys {
			err := job.storage.Delete(ctx, key)
			switch {
			case err == nil:
				summary.DeletedObjects++
			case sourcemap.IsObjectNotFound(err):
			case sourcemap.IsForbidden(err):
				summary.RetainedObjects = append(summary.RetainedObjects, key)
			default:
				return summary, fmt.Errorf("delete replay object %s: %w", key, err)
			}
		}
		if err := job.store.Delete(ctx, item.ProjectID, item.SessionID); err != nil {
			return summary, fmt.Errorf("delete expired replay %s/%s: %w", item.ProjectID, item.SessionID, err)
		}
		summary.DeletedReplays++
	}
	return summary, nil
}
