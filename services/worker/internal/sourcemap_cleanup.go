package internal

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/google/uuid"

	"openrum/internal/sourcemap"
)

const (
	// PendingArtifactTTL is how long an unfinished or failed Source Map upload, and an
	// unfinished multipart upload in object storage, is kept before automatic cleanup.
	PendingArtifactTTL = 24 * time.Hour

	// SourceMapCleanupInterval controls how often the background cleaner runs.
	SourceMapCleanupInterval = time.Hour

	sourceMapCleanupBatchLimit = 100
)

type CleanupArtifactRef struct {
	ID     uuid.UUID
	OSSKey string
	// MultipartActive means a multipart upload is still recorded for the artifact, so
	// its map was never written and there is no object to delete.
	MultipartActive bool
}

// CleanupUploadRef is a recorded multipart upload. It may outlive its artifact, and even
// its project, until it is aborted in object storage.
type CleanupUploadRef struct {
	ArtifactID uuid.UUID
	ObjectKey  string
	UploadID   string
}

type SourceMapCleanupStore interface {
	ListExpiredPendingArtifacts(ctx context.Context, olderThan time.Time, limit int) ([]CleanupArtifactRef, error)
	DeletePendingArtifactRow(ctx context.Context, artifactID uuid.UUID) error
	ListExpiredUploads(ctx context.Context, olderThan time.Time, limit int) ([]CleanupUploadRef, error)
	DeleteUploadRow(ctx context.Context, artifactID uuid.UUID) error
}

type cleanupObjectStorage interface {
	Delete(ctx context.Context, key string) error
	AbortMultipartUpload(ctx context.Context, key, uploadID string) error
}

type SourceMapCleanupSummary struct {
	DeletedPendingArtifacts int
	DeletedObjects          int
	AbortedUploads          int
	// RetainedObjects are maps of expired artifacts that storage refused to delete
	// (no DeleteObject permission). The artifact rows are removed anyway.
	RetainedObjects []string
	// AbortForbidden are multipart uploads storage refused to abort (no
	// AbortMultipartUpload permission). They stay recorded and are retried next sweep.
	AbortForbidden []string
}

// SourceMapCleanupJob removes unfinished or failed Source Map uploads after
// PendingArtifactTTL: it aborts their multipart uploads in object storage, deletes a map
// written by a single-request upload, and drops the rows. Missing permissions are
// reported in the summary and never stop the sweep. Completed Releases stay in object
// storage until deleted manually or expired by bucket lifecycle rules.
type SourceMapCleanupJob struct {
	store      SourceMapCleanupStore
	storage    cleanupObjectStorage
	now        func() time.Time
	pendingTTL time.Duration
	batchLimit int
}

func NewSourceMapCleanupJob(store SourceMapCleanupStore, storage cleanupObjectStorage) *SourceMapCleanupJob {
	return &SourceMapCleanupJob{
		store:      store,
		storage:    storage,
		now:        time.Now,
		pendingTTL: PendingArtifactTTL,
		batchLimit: sourceMapCleanupBatchLimit,
	}
}

func (job *SourceMapCleanupJob) RunOnce(ctx context.Context) (SourceMapCleanupSummary, error) {
	var summary SourceMapCleanupSummary
	if job == nil || job.store == nil || job.storage == nil {
		return summary, nil
	}
	if state, ok := job.storage.(interface{ State() sourcemap.StorageState }); ok && state.State() != sourcemap.StorageReady {
		return summary, nil
	}
	cutoff := job.now().UTC().Add(-job.pendingTTL)

	// Artifacts first: whether a multipart upload is still recorded decides whether a
	// map object can exist at all, and aborting below forgets that record.
	pending, err := job.store.ListExpiredPendingArtifacts(ctx, cutoff, job.batchLimit)
	if err != nil {
		return summary, fmt.Errorf("list expired pending artifacts: %w", err)
	}
	for _, artifact := range pending {
		if !artifact.MultipartActive {
			err := job.storage.Delete(ctx, artifact.OSSKey)
			switch {
			case err == nil:
				summary.DeletedObjects++
			case sourcemap.IsObjectNotFound(err):
			case sourcemap.IsForbidden(err):
				summary.RetainedObjects = append(summary.RetainedObjects, artifact.OSSKey)
			default:
				return summary, fmt.Errorf("delete object %s: %w", artifact.OSSKey, err)
			}
		}
		if err := job.store.DeletePendingArtifactRow(ctx, artifact.ID); err != nil {
			return summary, fmt.Errorf("delete expired pending artifact %s: %w", artifact.ID, err)
		}
		summary.DeletedPendingArtifacts++
	}

	uploads, err := job.store.ListExpiredUploads(ctx, cutoff, job.batchLimit)
	if err != nil {
		return summary, fmt.Errorf("list expired multipart uploads: %w", err)
	}
	for _, upload := range uploads {
		err := job.storage.AbortMultipartUpload(ctx, upload.ObjectKey, upload.UploadID)
		switch {
		case err == nil:
			summary.AbortedUploads++
		case sourcemap.IsObjectNotFound(err):
			// Already completed or aborted; only the record is left.
		case sourcemap.IsForbidden(err):
			summary.AbortForbidden = append(summary.AbortForbidden, upload.ObjectKey)
			continue
		default:
			return summary, fmt.Errorf("abort multipart upload of %s: %w", upload.ObjectKey, err)
		}
		if err := job.store.DeleteUploadRow(ctx, upload.ArtifactID); err != nil {
			return summary, fmt.Errorf("forget multipart upload %s: %w", upload.ArtifactID, err)
		}
	}
	return summary, nil
}

type PostgresSourceMapCleanupStore struct {
	database *sql.DB
}

func NewPostgresSourceMapCleanupStore(database *sql.DB) *PostgresSourceMapCleanupStore {
	return &PostgresSourceMapCleanupStore{database: database}
}

func (store *PostgresSourceMapCleanupStore) ListExpiredPendingArtifacts(ctx context.Context, olderThan time.Time, limit int) ([]CleanupArtifactRef, error) {
	rows, err := store.database.QueryContext(ctx,
		`SELECT a.id, a.oss_key, EXISTS (SELECT 1 FROM sourcemap_uploads u WHERE u.artifact_id=a.id)
		 FROM sourcemap_artifacts a
		 WHERE a.status IN ('pending', 'failed') AND a.updated_at < $1
		 ORDER BY a.updated_at ASC
		 LIMIT $2`, olderThan, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var artifacts []CleanupArtifactRef
	for rows.Next() {
		var item CleanupArtifactRef
		if err := rows.Scan(&item.ID, &item.OSSKey, &item.MultipartActive); err != nil {
			return nil, err
		}
		artifacts = append(artifacts, item)
	}
	return artifacts, rows.Err()
}

func (store *PostgresSourceMapCleanupStore) DeletePendingArtifactRow(ctx context.Context, artifactID uuid.UUID) error {
	_, err := store.database.ExecContext(ctx,
		`DELETE FROM sourcemap_artifacts WHERE id=$1 AND status IN ('pending', 'failed')`, artifactID)
	return err
}

func (store *PostgresSourceMapCleanupStore) ListExpiredUploads(ctx context.Context, olderThan time.Time, limit int) ([]CleanupUploadRef, error) {
	rows, err := store.database.QueryContext(ctx,
		`SELECT artifact_id, object_key, upload_id FROM sourcemap_uploads
		 WHERE created_at < $1 ORDER BY created_at ASC LIMIT $2`, olderThan, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var uploads []CleanupUploadRef
	for rows.Next() {
		var item CleanupUploadRef
		if err := rows.Scan(&item.ArtifactID, &item.ObjectKey, &item.UploadID); err != nil {
			return nil, err
		}
		uploads = append(uploads, item)
	}
	return uploads, rows.Err()
}

func (store *PostgresSourceMapCleanupStore) DeleteUploadRow(ctx context.Context, artifactID uuid.UUID) error {
	_, err := store.database.ExecContext(ctx, `DELETE FROM sourcemap_uploads WHERE artifact_id=$1`, artifactID)
	return err
}
