package handlers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/sourcemap"
)

type releaseArtifacts interface {
	CreateReleaseForActor(context.Context, uuid.UUID, metadata.Release) (metadata.Release, bool, error)
	GetRelease(context.Context, uuid.UUID, uuid.UUID) (metadata.Release, error)
	ListReleases(context.Context, uuid.UUID, metadata.ReleaseListOptions) (metadata.ReleasePage, error)
	DeleteRelease(context.Context, uuid.UUID, uuid.UUID, uuid.UUID) error
	CreateArtifact(context.Context, metadata.SourceMapArtifact) (metadata.SourceMapArtifact, error)
	GetArtifact(context.Context, uuid.UUID, uuid.UUID, uuid.UUID) (metadata.SourceMapArtifact, error)
	GetArtifactByName(context.Context, uuid.UUID, uuid.UUID, string) (metadata.SourceMapArtifact, error)
	ListArtifacts(context.Context, uuid.UUID, uuid.UUID) ([]metadata.SourceMapArtifact, error)
	SetArtifactStatus(context.Context, uuid.UUID, uuid.UUID, uuid.UUID, metadata.SourceMapArtifactStatus, *string) (metadata.SourceMapArtifact, error)
	DeleteArtifact(context.Context, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID) error
	RemoveArtifact(context.Context, uuid.UUID, uuid.UUID, uuid.UUID) error
	StartArtifactUpload(context.Context, uuid.UUID, string, string) error
	GetArtifactUpload(context.Context, uuid.UUID) (metadata.SourceMapUpload, error)
	PutArtifactUploadPart(context.Context, uuid.UUID, metadata.SourceMapUploadPart) error
	FinishArtifactUpload(context.Context, uuid.UUID) error
}

// remapQueue asks the Worker to map recent events of a release again once a
// late artifact becomes ready.
type remapQueue interface {
	Queue(context.Context, uuid.UUID, string, string) error
}

type storageStateReporter interface {
	State() sourcemap.StorageState
}

const (
	defaultReleasePageSize = 20
	maxReleasePageSize     = 100
	// RemapWindowDays is how far back a late upload re-maps error events.
	RemapWindowDays = 7
	// maxConcurrentUploads is how many upload parts one API replica holds in memory at
	// once, UploadPartSize bytes each.
	maxConcurrentUploads = 8
)

type ReleaseHandler struct {
	projects overviewProjects
	repo     releaseArtifacts
	storage  sourcemap.UploadStorage
	remaps   remapQueue
	logger   zerolog.Logger
	uploads  chan struct{}
}

func NewReleaseHandler(projects overviewProjects, repo releaseArtifacts, storage sourcemap.UploadStorage, remaps remapQueue, logger zerolog.Logger) *ReleaseHandler {
	return &ReleaseHandler{
		projects: projects, repo: repo, storage: storage, remaps: remaps, logger: logger,
		uploads: make(chan struct{}, maxConcurrentUploads),
	}
}

// releaseCaller is who performs a release request: a Console user, or an
// upload token attributed to the user who created it (uuid.Nil once deleted).
type releaseCaller struct {
	userID uuid.UUID
	token  bool
}

func (handler *ReleaseHandler) ListReleases(writer http.ResponseWriter, request *http.Request) {
	_, projectID, ok := handler.authorize(writer, request)
	if !ok {
		return
	}
	query := request.URL.Query()
	options := metadata.ReleaseListOptions{Limit: defaultReleasePageSize, Cursor: query.Get("cursor"), Query: strings.TrimSpace(query.Get("q"))}
	if raw := query.Get("limit"); raw != "" {
		limit, err := strconv.Atoi(raw)
		if err != nil || limit < 1 {
			writeReleaseValidationError(writer, request)
			return
		}
		options.Limit = min(limit, maxReleasePageSize)
	}
	if len(options.Query) > 128 || hasControl(options.Query) || len(options.Cursor) > 256 {
		writeReleaseValidationError(writer, request)
		return
	}
	page, err := handler.repo.ListReleases(request.Context(), projectID, options)
	if errors.Is(err, metadata.ErrInvalidReleaseCursor) {
		writeReleaseValidationError(writer, request)
		return
	}
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writeJSON(writer, http.StatusOK, page)
}

type createReleaseRequest struct {
	Version    string     `json:"version"`
	Dist       string     `json:"dist"`
	CommitSHA  string     `json:"commitSha"`
	DeployedAt *time.Time `json:"deployedAt"`
}

// Create is idempotent per (version, dist): 201 for a new release, 200 with the
// existing one, so a rebuilt or retried pipeline can run the same upload step.
func (handler *ReleaseHandler) Create(writer http.ResponseWriter, request *http.Request) {
	caller, projectID, ok := handler.authorize(writer, request)
	if !ok {
		return
	}
	var payload createReleaseRequest
	if !decodeJSONBody(writer, request, &payload) {
		return
	}
	payload.Version, payload.Dist, payload.CommitSHA = strings.TrimSpace(payload.Version), strings.TrimSpace(payload.Dist), strings.TrimSpace(payload.CommitSHA)
	if len(payload.Version) < 1 || len(payload.Version) > 128 || len(payload.Dist) > 64 || len(payload.CommitSHA) > 64 || hasControl(payload.Version+payload.Dist+payload.CommitSHA) {
		writeReleaseValidationError(writer, request)
		return
	}
	release, created, err := handler.repo.CreateReleaseForActor(request.Context(), caller.userID, metadata.Release{
		ProjectID: projectID, Version: payload.Version, Dist: payload.Dist, CommitSHA: payload.CommitSHA, DeployedAt: payload.DeployedAt,
	})
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	writeJSON(writer, status, release)
}

// DeleteRelease removes every artifact object before the catalog rows, so a
// failure leaves the release visible and retryable instead of orphaning objects.
func (handler *ReleaseHandler) DeleteRelease(writer http.ResponseWriter, request *http.Request) {
	caller, projectID, ok := handler.authorizeSession(writer, request)
	if !ok {
		return
	}
	releaseID, ok := parsePathUUID(writer, request, "releaseId")
	if !ok {
		return
	}
	if _, err := handler.repo.GetRelease(request.Context(), projectID, releaseID); err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	artifacts, err := handler.repo.ListArtifacts(request.Context(), projectID, releaseID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if len(artifacts) > 0 && !handler.requireStorage(writer, request) {
		return
	}
	for _, artifact := range artifacts {
		if err := handler.releaseArtifactObjects(request.Context(), artifact); err != nil {
			handler.writeStorageError(writer, request, err)
			return
		}
	}
	if err := handler.repo.DeleteRelease(request.Context(), caller.userID, projectID, releaseID); err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writer.WriteHeader(http.StatusNoContent)
}

// SourceMapStatus tells any project member whether uploads can work, so the
// Console can explain a missing configuration before an upload fails.
func (handler *ReleaseHandler) SourceMapStatus(writer http.ResponseWriter, request *http.Request) {
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return
	}
	projectID, ok := parsePathUUID(writer, request, "projectId")
	if !ok {
		return
	}
	access, err := handler.projects.GetForUser(request.Context(), principal.UserID, projectID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if err := auth.Authorize(access.Role, auth.ActionReadProject); err != nil {
		writeControlPlaneError(writer, request, handler.logger, errors.Join(metadata.ErrForbidden, err))
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"storage": handler.storageState(), "maxArtifactBytes": sourcemap.MaxMapBytes, "remapWindowDays": RemapWindowDays,
		"deleteAllowed": handler.deleteAllowed(),
	})
}

type createArtifactRequest struct {
	ArtifactName string                     `json:"artifactName"`
	ArtifactType metadata.DebugArtifactType `json:"artifactType"`
	SHA256       string                     `json:"sha256"`
	SizeBytes    int64                      `json:"sizeBytes"`
	Replace      bool                       `json:"replace"`
}

func artifactContentType(kind metadata.DebugArtifactType) string {
	if kind == metadata.ArtifactTypeProGuard {
		return "text/plain; charset=utf-8"
	}
	return "application/json"
}

// Presign answered the upload protocol in which clients wrote to the bucket directly.
// Uploads now pass through the API, so an outdated plugin, CLI or Console page learns
// exactly what to update instead of meeting a bare 404.
func (handler *ReleaseHandler) Presign(writer http.ResponseWriter, request *http.Request) {
	httpx.WriteError(writer, request, http.StatusGone, "UPLOAD_PROTOCOL_CHANGED",
		"This OpenRUM server uploads Source Maps through its API. Update @openrum/sourcemap and @openrum/cli, or reload the Console page.")
}

// CreateArtifact registers one Source Map and tells the client how to send it: in
// UploadPartSize parts to UploadPart, then Complete. A map larger than one part gets a
// native multipart upload in object storage right away, so every replica that receives
// one of its parts finds the upload id in the database.
func (handler *ReleaseHandler) CreateArtifact(writer http.ResponseWriter, request *http.Request) {
	_, projectID, ok := handler.authorize(writer, request)
	if !ok {
		return
	}
	releaseID, ok := parsePathUUID(writer, request, "releaseId")
	if !ok {
		return
	}
	if _, err := handler.repo.GetRelease(request.Context(), projectID, releaseID); err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	var payload createArtifactRequest
	if !decodeJSONBody(writer, request, &payload) {
		return
	}
	payload.ArtifactName = strings.TrimSpace(payload.ArtifactName)
	if payload.ArtifactType == "" {
		payload.ArtifactType = metadata.ArtifactTypeSourceMap
	}
	if payload.ArtifactType != metadata.ArtifactTypeSourceMap &&
		payload.ArtifactType != metadata.ArtifactTypeProGuard &&
		payload.ArtifactType != metadata.ArtifactTypeDSYM {
		writeReleaseValidationError(writer, request)
		return
	}
	digest, err := hex.DecodeString(strings.TrimSpace(payload.SHA256))
	if err != nil || len(digest) != sha256.Size || payload.SizeBytes < 1 ||
		len(payload.ArtifactName) < 1 || len(payload.ArtifactName) > 1024 || hasControl(payload.ArtifactName) {
		writeReleaseValidationError(writer, request)
		return
	}
	if payload.SizeBytes > sourcemap.MaxMapBytes {
		httpx.WriteError(writer, request, http.StatusBadRequest, "ARTIFACT_TOO_LARGE",
			fmt.Sprintf("Source map artifacts are limited to %d MiB.", sourcemap.MaxMapBytes>>20))
		return
	}
	existing, err := handler.repo.GetArtifactByName(request.Context(), projectID, releaseID, payload.ArtifactName)
	switch {
	case errors.Is(err, metadata.ErrNotFound):
	case err != nil:
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	case existing.Status == metadata.ArtifactStatusReady && bytes.Equal(existing.SHA256, digest):
		// A rebuilt release uploads identical maps again; nothing to transfer.
		writeJSON(writer, http.StatusOK, map[string]any{"artifact": existing, "skipped": true})
		return
	case existing.Status == metadata.ArtifactStatusReady && !payload.Replace:
		httpx.WriteError(writer, request, http.StatusConflict, "ARTIFACT_EXISTS",
			"A ready artifact with this name has different contents. Upload with replace to overwrite it.")
		return
	}
	if !handler.requireStorage(writer, request) {
		return
	}
	if err == nil {
		// Pending and failed uploads are always superseded; a ready one only
		// when the caller asked to replace it.
		if err := handler.releaseArtifactObjects(request.Context(), existing); err != nil {
			handler.writeStorageError(writer, request, err)
			return
		}
		if err := handler.repo.RemoveArtifact(request.Context(), projectID, releaseID, existing.ID); err != nil && !errors.Is(err, metadata.ErrNotFound) {
			writeControlPlaneError(writer, request, handler.logger, err)
			return
		}
	}
	artifactID := uuid.New()
	objectKey := fmt.Sprintf("projects/%s/releases/%s/artifacts/%s/%s", projectID, releaseID, artifactID, safeObjectName(payload.ArtifactName))
	artifact, err := handler.repo.CreateArtifact(request.Context(), metadata.SourceMapArtifact{
		ID: artifactID, ReleaseID: releaseID, ArtifactName: payload.ArtifactName, ArtifactType: payload.ArtifactType, OSSKey: objectKey,
		SHA256: digest, SizeBytes: payload.SizeBytes, Status: metadata.ArtifactStatusPending,
	})
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if sourcemap.IsMultipartUpload(artifact.SizeBytes) && !handler.startMultipartUpload(writer, request, projectID, artifact) {
		return
	}
	writeJSON(writer, http.StatusCreated, map[string]any{
		"artifact": artifact, "skipped": false,
		"partSize": sourcemap.UploadPartSize, "partCount": sourcemap.UploadPartCount(payload.SizeBytes),
	})
}

// startMultipartUpload creates the object storage upload of a new artifact and records
// it. On failure the artifact is removed again, so the client can simply retry.
func (handler *ReleaseHandler) startMultipartUpload(writer http.ResponseWriter, request *http.Request, projectID uuid.UUID, artifact metadata.SourceMapArtifact) bool {
	ctx := request.Context()
	uploadID, err := handler.storage.CreateMultipartUpload(ctx, artifact.OSSKey, artifactContentType(artifact.ArtifactType))
	if err == nil {
		if err = handler.repo.StartArtifactUpload(ctx, artifact.ID, artifact.OSSKey, uploadID); err == nil {
			return true
		}
		handler.abortUpload(context.WithoutCancel(ctx), artifact.OSSKey, uploadID)
	}
	if removeErr := handler.repo.RemoveArtifact(context.WithoutCancel(ctx), projectID, artifact.ReleaseID, artifact.ID); removeErr != nil && !errors.Is(removeErr, metadata.ErrNotFound) {
		handler.logger.Warn().Err(removeErr).Str("artifact_id", artifact.ID.String()).Msg("remove artifact after failed multipart start")
	}
	if uploadID == "" {
		handler.writeStorageError(writer, request, err)
	} else {
		writeControlPlaneError(writer, request, handler.logger, err)
	}
	return false
}

// UploadPart stores one part of a pending artifact. Parts may arrive in any order and at
// any replica, and a retried part replaces the earlier attempt; Complete checks the map.
// A single-part map is checked here already and written straight to its final key, so
// a mismatching map never reaches the bucket.
func (handler *ReleaseHandler) UploadPart(writer http.ResponseWriter, request *http.Request) {
	_, projectID, ok := handler.authorize(writer, request)
	if !ok {
		return
	}
	releaseID, artifactID, ok := parseArtifactPath(writer, request)
	if !ok {
		return
	}
	part, err := strconv.Atoi(request.PathValue("part"))
	if err != nil {
		writeReleaseValidationError(writer, request)
		return
	}
	artifact, err := handler.repo.GetArtifact(request.Context(), projectID, releaseID, artifactID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	expected := sourcemap.UploadPartLength(artifact.SizeBytes, part)
	if expected == 0 {
		httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR",
			fmt.Sprintf("This artifact is uploaded in parts 1 to %d.", sourcemap.UploadPartCount(artifact.SizeBytes)))
		return
	}
	if artifact.Status != metadata.ArtifactStatusPending {
		writeArtifactNotPending(writer, request)
		return
	}
	if !handler.requireStorage(writer, request) {
		return
	}
	var upload metadata.SourceMapUpload
	multipart := sourcemap.IsMultipartUpload(artifact.SizeBytes)
	if multipart {
		upload, err = handler.repo.GetArtifactUpload(request.Context(), artifactID)
		if errors.Is(err, metadata.ErrNotFound) {
			// Completed or aborted meanwhile: there is nothing left to add a part to.
			writeArtifactNotPending(writer, request)
			return
		}
		if err != nil {
			writeControlPlaneError(writer, request, handler.logger, err)
			return
		}
	}
	if !handler.acquireUploadSlots(writer, request, 1) {
		return
	}
	defer handler.releaseUploadSlots(1)
	extendUploadDeadlines(writer)
	body, err := io.ReadAll(http.MaxBytesReader(writer, request.Body, sourcemap.UploadPartSize))
	if err != nil || int64(len(body)) != expected {
		httpx.WriteError(writer, request, http.StatusBadRequest, "PART_SIZE_MISMATCH",
			fmt.Sprintf("Part %d must be exactly %d bytes.", part, expected))
		return
	}
	if !multipart {
		if sum := sha256.Sum256(body); !bytes.Equal(sum[:], artifact.SHA256) {
			handler.failArtifact(writer, request, artifact, projectID, mismatchMessage)
			return
		}
		if err := handler.storage.Put(request.Context(), artifact.OSSKey, artifactContentType(artifact.ArtifactType), body); err != nil {
			handler.writeStorageError(writer, request, err)
			return
		}
		writer.WriteHeader(http.StatusNoContent)
		return
	}
	etag, err := handler.storage.UploadPart(request.Context(), upload.ObjectKey, upload.UploadID, part, body)
	if err != nil {
		handler.writeStorageError(writer, request, err)
		return
	}
	err = handler.repo.PutArtifactUploadPart(request.Context(), artifactID, metadata.SourceMapUploadPart{Number: part, ETag: etag, SizeBytes: expected})
	if errors.Is(err, metadata.ErrNotFound) {
		writeArtifactNotPending(writer, request)
		return
	}
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writer.WriteHeader(http.StatusNoContent)
}

const (
	mismatchMessage = "uploaded object failed size or checksum verification"
	expiredMessage  = "upload is no longer in object storage; upload the artifact again"
)

func writeArtifactNotPending(writer http.ResponseWriter, request *http.Request) {
	httpx.WriteError(writer, request, http.StatusConflict, "ARTIFACT_NOT_PENDING",
		"This artifact is no longer accepting parts. Create it again to upload new contents.")
}

func writeArtifactIncomplete(writer http.ResponseWriter, request *http.Request) {
	httpx.WriteError(writer, request, http.StatusConflict, "ARTIFACT_INCOMPLETE",
		"Not every part of this artifact has been uploaded. Upload the missing parts and complete again.")
}

// Complete joins a multipart upload in object storage, then reads the final object back
// and checks its size and SHA-256 before the map becomes usable.
func (handler *ReleaseHandler) Complete(writer http.ResponseWriter, request *http.Request) {
	_, projectID, ok := handler.authorize(writer, request)
	if !ok {
		return
	}
	releaseID, artifactID, ok := parseArtifactPath(writer, request)
	if !ok {
		return
	}
	artifact, err := handler.repo.GetArtifact(request.Context(), projectID, releaseID, artifactID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if artifact.Status == metadata.ArtifactStatusReady {
		// A client that retries after a lost response finds the work already done.
		writeJSON(writer, http.StatusOK, artifact)
		return
	}
	if artifact.Status != metadata.ArtifactStatusPending {
		writeArtifactNotPending(writer, request)
		return
	}
	if !handler.requireStorage(writer, request) {
		return
	}
	extendUploadDeadlines(writer)
	multipart := sourcemap.IsMultipartUpload(artifact.SizeBytes)
	if multipart && !handler.completeMultipartUpload(writer, request, artifact, projectID) {
		return
	}
	err = sourcemap.VerifyObject(request.Context(), handler.storage, artifact.OSSKey, artifact.SizeBytes, artifact.SHA256)
	switch {
	case err == nil:
	case sourcemap.IsObjectNotFound(err) && !multipart:
		writeArtifactIncomplete(writer, request)
		return
	case sourcemap.IsObjectNotFound(err):
		// The multipart upload is gone and no object took its place: it was aborted.
		handler.failArtifact(writer, request, artifact, projectID, expiredMessage)
		return
	case errors.Is(err, sourcemap.ErrObjectMismatch):
		handler.discardMismatchedObject(request, artifact)
		handler.failArtifact(writer, request, artifact, projectID, mismatchMessage)
		return
	default:
		// Keep the artifact pending: the object may be fine and completing
		// again after storage recovers should still succeed.
		handler.writeStorageError(writer, request, err)
		return
	}
	updated, err := handler.repo.SetArtifactStatus(request.Context(), projectID, releaseID, artifactID, metadata.ArtifactStatusReady, nil)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	handler.queueRemap(request, projectID, releaseID)
	writeJSON(writer, http.StatusOK, updated)
}

// completeMultipartUpload asks object storage to join the recorded parts, and reports
// false once it has answered the request itself. An upload that is no longer recorded,
// or no longer known to storage, was completed by an earlier or concurrent request;
// the final object check that follows confirms it.
func (handler *ReleaseHandler) completeMultipartUpload(writer http.ResponseWriter, request *http.Request, artifact metadata.SourceMapArtifact, projectID uuid.UUID) bool {
	ctx := request.Context()
	upload, err := handler.repo.GetArtifactUpload(ctx, artifact.ID)
	if errors.Is(err, metadata.ErrNotFound) {
		return true
	}
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return false
	}
	count := sourcemap.UploadPartCount(artifact.SizeBytes)
	if len(upload.Parts) != count {
		writeArtifactIncomplete(writer, request)
		return false
	}
	parts := make([]sourcemap.UploadedPart, 0, count)
	for index, part := range upload.Parts {
		if part.Number != index+1 || part.SizeBytes != sourcemap.UploadPartLength(artifact.SizeBytes, part.Number) {
			writeArtifactIncomplete(writer, request)
			return false
		}
		parts = append(parts, sourcemap.UploadedPart{Number: part.Number, ETag: part.ETag})
	}
	err = handler.storage.CompleteMultipartUpload(ctx, upload.ObjectKey, upload.UploadID, parts)
	switch {
	case err == nil || sourcemap.IsObjectNotFound(err):
	case sourcemap.IsAvailabilityError(err):
		handler.writeStorageError(writer, request, err)
		return false
	default:
		// Storage refused the parts themselves (for example an ETag that no longer
		// matches). The upload cannot be completed; abort it and let the client start over.
		handler.logger.Warn().Err(err).Str("artifact_id", artifact.ID.String()).Msg("object storage rejected source map multipart completion")
		if handler.abortUpload(context.WithoutCancel(ctx), upload.ObjectKey, upload.UploadID) {
			handler.finishUpload(ctx, artifact.ID)
		}
		handler.failArtifact(writer, request, artifact, projectID, mismatchMessage)
		return false
	}
	handler.finishUpload(ctx, artifact.ID)
	return true
}

// failArtifact marks an artifact failed, so it is never used for symbolication, and
// answers the request with the reason.
func (handler *ReleaseHandler) failArtifact(writer http.ResponseWriter, request *http.Request, artifact metadata.SourceMapArtifact, projectID uuid.UUID, message string) {
	if _, err := handler.repo.SetArtifactStatus(request.Context(), projectID, artifact.ReleaseID, artifact.ID, metadata.ArtifactStatusFailed, &message); err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	httpx.WriteError(writer, request, http.StatusUnprocessableEntity, "ARTIFACT_MISMATCH", message)
}

// discardMismatchedObject removes a completed object whose contents differ from the
// declared map. A credential without delete permission leaves it in the bucket; the
// artifact is failed either way and the object key is logged for manual removal.
func (handler *ReleaseHandler) discardMismatchedObject(request *http.Request, artifact metadata.SourceMapArtifact) {
	err := handler.storage.Delete(context.WithoutCancel(request.Context()), artifact.OSSKey)
	if err == nil || sourcemap.IsObjectNotFound(err) {
		return
	}
	handler.logger.Warn().Err(err).Str("object_key", artifact.OSSKey).Str("artifact_id", artifact.ID.String()).
		Msg("source map failed verification and could not be deleted; object retained in bucket")
}

// abortUpload cancels a multipart upload and reports whether it is gone. Without abort
// permission the stored parts stay until a later abort or a bucket lifecycle rule
// removes them, which is logged rather than returned.
func (handler *ReleaseHandler) abortUpload(ctx context.Context, key, uploadID string) bool {
	err := handler.storage.AbortMultipartUpload(ctx, key, uploadID)
	if err == nil || sourcemap.IsObjectNotFound(err) {
		return true
	}
	event := handler.logger.Error()
	if sourcemap.IsForbidden(err) {
		event = handler.logger.Warn()
	}
	event.Err(err).Str("object_key", key).Msg("abort source map multipart upload failed; parts retained until aborted")
	return false
}

func (handler *ReleaseHandler) finishUpload(ctx context.Context, artifactID uuid.UUID) {
	if err := handler.repo.FinishArtifactUpload(context.WithoutCancel(ctx), artifactID); err != nil {
		// The Worker's cleanup finds the record later and settles it.
		handler.logger.Warn().Err(err).Str("artifact_id", artifactID.String()).Msg("forget source map multipart upload failed")
	}
}

// acquireUploadSlots bounds the upload bytes one API replica holds in memory to
// maxConcurrentUploads parts, so a burst of CI builds cannot exhaust it. A busy replica
// answers 429, which clients retry after Retry-After.
func (handler *ReleaseHandler) acquireUploadSlots(writer http.ResponseWriter, request *http.Request, count int) bool {
	for acquired := 0; acquired < count; acquired++ {
		select {
		case handler.uploads <- struct{}{}:
		default:
			handler.releaseUploadSlots(acquired)
			writer.Header().Set("Retry-After", "1")
			httpx.WriteError(writer, request, http.StatusTooManyRequests, "UPLOAD_BUSY",
				"The server is handling other Source Map uploads. Retry shortly.")
			return false
		}
	}
	return true
}

// uploadDeadline replaces the server-wide read and write timeouts, which suit small JSON
// requests, for one part on a slow CI uplink or for verifying a 64 MiB map.
const uploadDeadline = 2 * time.Minute

func extendUploadDeadlines(writer http.ResponseWriter) {
	controller := http.NewResponseController(writer)
	deadline := time.Now().Add(uploadDeadline)
	_ = controller.SetReadDeadline(deadline)
	_ = controller.SetWriteDeadline(deadline)
}

func (handler *ReleaseHandler) releaseUploadSlots(count int) {
	for range count {
		<-handler.uploads
	}
}

// queueRemap is best effort: the artifact is ready either way and new events
// map immediately; only already-failed recent events depend on the remap.
func (handler *ReleaseHandler) queueRemap(request *http.Request, projectID, releaseID uuid.UUID) {
	if handler.remaps == nil {
		return
	}
	release, err := handler.repo.GetRelease(request.Context(), projectID, releaseID)
	if err == nil {
		err = handler.remaps.Queue(request.Context(), projectID, release.Version, release.Dist)
	}
	if err != nil {
		handler.logger.Error().Err(err).Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("queue source map remap failed")
	}
}

func (handler *ReleaseHandler) List(writer http.ResponseWriter, request *http.Request) {
	_, projectID, ok := handler.authorize(writer, request)
	if !ok {
		return
	}
	releaseID, ok := parsePathUUID(writer, request, "releaseId")
	if !ok {
		return
	}
	artifacts, err := handler.repo.ListArtifacts(request.Context(), projectID, releaseID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writeJSON(writer, http.StatusOK, map[string]any{"artifacts": artifacts})
}

func (handler *ReleaseHandler) Delete(writer http.ResponseWriter, request *http.Request) {
	caller, projectID, ok := handler.authorizeSession(writer, request)
	if !ok {
		return
	}
	releaseID, artifactID, ok := parseArtifactPath(writer, request)
	if !ok {
		return
	}
	artifact, err := handler.repo.GetArtifact(request.Context(), projectID, releaseID, artifactID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	if !handler.requireStorage(writer, request) {
		return
	}
	if err := handler.releaseArtifactObjects(request.Context(), artifact); err != nil {
		handler.writeStorageError(writer, request, err)
		return
	}
	if err := handler.repo.DeleteArtifact(request.Context(), caller.userID, projectID, releaseID, artifactID); err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return
	}
	writer.WriteHeader(http.StatusNoContent)
}

// authorize admits a Console user allowed to manage releases, or an upload
// token of this very project. A token for another project is answered as not
// found so tokens cannot probe which project IDs exist.
func (handler *ReleaseHandler) authorize(writer http.ResponseWriter, request *http.Request) (releaseCaller, uuid.UUID, bool) {
	if token, ok := httpx.UploadTokenFromContext(request.Context()); ok {
		projectID, ok := parsePathUUID(writer, request, "projectId")
		if !ok {
			return releaseCaller{}, uuid.Nil, false
		}
		if token.ProjectID != projectID {
			writeControlPlaneError(writer, request, handler.logger, metadata.ErrNotFound)
			return releaseCaller{}, uuid.Nil, false
		}
		caller := releaseCaller{token: true}
		if token.CreatedBy != nil {
			caller.userID = *token.CreatedBy
		}
		return caller, projectID, true
	}
	principal, ok := httpx.PrincipalFromContext(request.Context())
	if !ok {
		httpx.WriteError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return releaseCaller{}, uuid.Nil, false
	}
	projectID, ok := parsePathUUID(writer, request, "projectId")
	if !ok {
		return releaseCaller{}, uuid.Nil, false
	}
	access, err := handler.projects.GetForUser(request.Context(), principal.UserID, projectID)
	if err != nil {
		writeControlPlaneError(writer, request, handler.logger, err)
		return releaseCaller{}, uuid.Nil, false
	}
	if err := auth.Authorize(access.Role, auth.ActionManageReleases); err != nil {
		writeControlPlaneError(writer, request, handler.logger, errors.Join(metadata.ErrForbidden, err))
		return releaseCaller{}, uuid.Nil, false
	}
	return releaseCaller{userID: principal.UserID}, projectID, true
}

// authorizeSession guards destructive endpoints, which upload tokens may never
// reach: a leaked CI token must not be able to erase a project's artifacts.
func (handler *ReleaseHandler) authorizeSession(writer http.ResponseWriter, request *http.Request) (releaseCaller, uuid.UUID, bool) {
	if _, ok := httpx.UploadTokenFromContext(request.Context()); ok {
		writeControlPlaneError(writer, request, handler.logger, metadata.ErrForbidden)
		return releaseCaller{}, uuid.Nil, false
	}
	return handler.authorize(writer, request)
}

func parseArtifactPath(writer http.ResponseWriter, request *http.Request) (uuid.UUID, uuid.UUID, bool) {
	releaseID, ok := parsePathUUID(writer, request, "releaseId")
	if !ok {
		return uuid.Nil, uuid.Nil, false
	}
	artifactID, ok := parsePathUUID(writer, request, "artifactId")
	return releaseID, artifactID, ok
}

func (handler *ReleaseHandler) storageState() sourcemap.StorageState {
	if handler.storage == nil {
		return sourcemap.StorageNotConfigured
	}
	if reporter, ok := handler.storage.(storageStateReporter); ok {
		return reporter.State()
	}
	return sourcemap.StorageReady
}

// requireStorage rejects requests that need object storage when none is
// configured at all. A configured but failing backend is still attempted, so
// recovery is noticed by the next request rather than a background probe.
func (handler *ReleaseHandler) requireStorage(writer http.ResponseWriter, request *http.Request) bool {
	if handler.storageState() == sourcemap.StorageNotConfigured {
		httpx.WriteError(writer, request, http.StatusServiceUnavailable, "OBJECT_STORAGE_NOT_CONFIGURED",
			"Source map storage is not configured. An Instance Administrator must configure object storage.")
		return false
	}
	return true
}

// deleteObject treats an already absent object as deleted, which is the
// normal case for a pending artifact whose upload never happened. A credential
// without delete permission (403) does not block the deletion either: the row
// goes and the object stays in the bucket, which the Console warns about.
func (handler *ReleaseHandler) deleteObject(ctx context.Context, key string) error {
	err := handler.storage.Delete(ctx, key)
	switch {
	case err == nil || sourcemap.IsObjectNotFound(err):
		return nil
	case sourcemap.IsForbidden(err):
		handler.logger.Warn().Str("object_key", key).Msg("object storage refused delete; object retained in bucket")
		return nil
	}
	return err
}

// releaseArtifactObjects removes what an artifact holds in object storage: an unfinished
// multipart upload is aborted (its map was never written, so nothing needs deleting),
// otherwise the map itself is deleted. An upload that cannot be aborted stays recorded
// for the Worker's cleanup.
func (handler *ReleaseHandler) releaseArtifactObjects(ctx context.Context, artifact metadata.SourceMapArtifact) error {
	if sourcemap.IsMultipartUpload(artifact.SizeBytes) && artifact.Status != metadata.ArtifactStatusReady {
		upload, err := handler.repo.GetArtifactUpload(ctx, artifact.ID)
		switch {
		case err == nil:
			if handler.abortUpload(ctx, upload.ObjectKey, upload.UploadID) {
				handler.finishUpload(ctx, artifact.ID)
			}
			return nil
		case !errors.Is(err, metadata.ErrNotFound):
			return err
		}
	}
	return handler.deleteObject(ctx, artifact.OSSKey)
}

func (handler *ReleaseHandler) deleteAllowed() bool {
	if capability, ok := handler.storage.(interface{ DeleteAllowed() bool }); ok {
		return capability.DeleteAllowed()
	}
	return true
}

func (handler *ReleaseHandler) writeStorageError(writer http.ResponseWriter, request *http.Request, err error) {
	handler.logger.Error().Err(err).Str("request_id", httpx.RequestIDFromContext(request.Context())).Msg("source map object storage failed")
	httpx.WriteError(writer, request, http.StatusServiceUnavailable, "OBJECT_STORAGE_UNAVAILABLE", "Source map storage is temporarily unavailable.")
}

func writeReleaseValidationError(writer http.ResponseWriter, request *http.Request) {
	httpx.WriteError(writer, request, http.StatusBadRequest, "VALIDATION_ERROR", "Release or source map metadata is invalid.")
}

func hasControl(value string) bool {
	for _, character := range value {
		if character < 0x20 || character == 0x7f {
			return true
		}
	}
	return false
}

func safeObjectName(value string) string {
	name := path.Base(strings.ReplaceAll(value, "\\", "/"))
	if name == "." || name == "/" || name == "" {
		return "artifact.map"
	}
	return name
}
