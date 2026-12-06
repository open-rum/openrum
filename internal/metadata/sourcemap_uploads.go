package metadata

import (
	"context"
	"database/sql"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
)

// SourceMapUpload is the object storage multipart upload of one artifact larger than a
// single upload request, with every part stored so far.
type SourceMapUpload struct {
	ArtifactID uuid.UUID
	ObjectKey  string
	UploadID   string
	Parts      []SourceMapUploadPart
}

type SourceMapUploadPart struct {
	Number    int
	ETag      string
	SizeBytes int64
}

// StartArtifactUpload records the multipart upload created for an artifact.
func (repository *IssueRepository) StartArtifactUpload(ctx context.Context, artifactID uuid.UUID, objectKey, uploadID string) error {
	_, err := repository.database.ExecContext(ctx,
		`INSERT INTO sourcemap_uploads (artifact_id, object_key, upload_id) VALUES ($1,$2,$3)`,
		artifactID, objectKey, uploadID)
	return translateConstraintError(err)
}

// GetArtifactUpload returns the active multipart upload of an artifact and its parts in
// part order, or ErrNotFound when it has none (a single-request upload, or one already
// completed or aborted).
func (repository *IssueRepository) GetArtifactUpload(ctx context.Context, artifactID uuid.UUID) (SourceMapUpload, error) {
	upload := SourceMapUpload{ArtifactID: artifactID}
	err := repository.database.QueryRowContext(ctx,
		`SELECT object_key, upload_id FROM sourcemap_uploads WHERE artifact_id=$1`, artifactID,
	).Scan(&upload.ObjectKey, &upload.UploadID)
	if errors.Is(err, sql.ErrNoRows) {
		return SourceMapUpload{}, ErrNotFound
	}
	if err != nil {
		return SourceMapUpload{}, err
	}
	rows, err := repository.database.QueryContext(ctx,
		`SELECT part_number, etag, size_bytes FROM sourcemap_upload_parts WHERE artifact_id=$1 ORDER BY part_number`, artifactID)
	if err != nil {
		return SourceMapUpload{}, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var part SourceMapUploadPart
		if err := rows.Scan(&part.Number, &part.ETag, &part.SizeBytes); err != nil {
			return SourceMapUpload{}, err
		}
		upload.Parts = append(upload.Parts, part)
	}
	return upload, rows.Err()
}

// PutArtifactUploadPart records a stored part. A retried part replaces the earlier
// attempt, just as the object storage keeps only the latest upload of a part number.
func (repository *IssueRepository) PutArtifactUploadPart(ctx context.Context, artifactID uuid.UUID, part SourceMapUploadPart) error {
	_, err := repository.database.ExecContext(ctx,
		`INSERT INTO sourcemap_upload_parts (artifact_id, part_number, etag, size_bytes) VALUES ($1,$2,$3,$4)
		 ON CONFLICT (artifact_id, part_number) DO UPDATE SET etag=EXCLUDED.etag, size_bytes=EXCLUDED.size_bytes, uploaded_at=now()`,
		artifactID, part.Number, part.ETag, part.SizeBytes)
	var postgresError *pgconn.PgError
	if errors.As(err, &postgresError) && postgresError.Code == "23503" {
		// The upload was completed or aborted meanwhile.
		return ErrNotFound
	}
	return err
}

// FinishArtifactUpload forgets a multipart upload once it was completed or aborted.
func (repository *IssueRepository) FinishArtifactUpload(ctx context.Context, artifactID uuid.UUID) error {
	_, err := repository.database.ExecContext(ctx, `DELETE FROM sourcemap_uploads WHERE artifact_id=$1`, artifactID)
	return err
}
