//go:build integration

package metadata

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestSourceMapUploadRecordsPartsAcrossReplicasAndOutlivesItsArtifact(t *testing.T) {
	database := integrationDatabase(t)
	ctx := context.Background()
	ownerID, projectID := seedIssueProject(t, database)
	repository := NewIssueRepository(database)
	release, _, err := repository.CreateReleaseForActor(ctx, ownerID, Release{ProjectID: projectID, Version: "web@" + uuid.NewString()})
	if err != nil {
		t.Fatal(err)
	}
	artifact, err := repository.CreateArtifact(ctx, SourceMapArtifact{ReleaseID: release.ID, ArtifactName: "app.js.map",
		OSSKey: uuid.NewString(), SHA256: make([]byte, 32), SizeBytes: 20 << 20})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = repository.FinishArtifactUpload(context.Background(), artifact.ID) })
	if _, err := repository.GetArtifactUpload(ctx, artifact.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("no upload yet: err=%v", err)
	}
	if err := repository.StartArtifactUpload(ctx, artifact.ID, artifact.OSSKey, "upload-1"); err != nil {
		t.Fatal(err)
	}
	// Parts arrive out of order, and a retried part replaces the earlier attempt.
	for _, part := range []SourceMapUploadPart{{Number: 3, ETag: `"c"`, SizeBytes: 4 << 20}, {Number: 1, ETag: `"a"`, SizeBytes: 8 << 20},
		{Number: 2, ETag: `"stale"`, SizeBytes: 8 << 20}, {Number: 2, ETag: `"b"`, SizeBytes: 8 << 20}} {
		if err := repository.PutArtifactUploadPart(ctx, artifact.ID, part); err != nil {
			t.Fatal(err)
		}
	}
	upload, err := repository.GetArtifactUpload(ctx, artifact.ID)
	if err != nil || upload.UploadID != "upload-1" || upload.ObjectKey != artifact.OSSKey || len(upload.Parts) != 3 ||
		upload.Parts[0].Number != 1 || upload.Parts[1].ETag != `"b"` || upload.Parts[2].SizeBytes != 4<<20 {
		t.Fatalf("upload=%+v err=%v", upload, err)
	}
	// Deleting the artifact keeps the upload listed until it is aborted in storage.
	if err := repository.RemoveArtifact(ctx, projectID, release.ID, artifact.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.GetArtifactUpload(ctx, artifact.ID); err != nil {
		t.Fatalf("upload must outlive its artifact: err=%v", err)
	}
	if err := repository.FinishArtifactUpload(ctx, artifact.ID); err != nil {
		t.Fatal(err)
	}
	if err := repository.PutArtifactUploadPart(ctx, artifact.ID, SourceMapUploadPart{Number: 1, ETag: `"late"`, SizeBytes: 1}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("a part after completion must be refused: err=%v", err)
	}
}
