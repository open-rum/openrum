package handlers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"openrum/internal/auth"
	"openrum/internal/httpx"
	"openrum/internal/metadata"
	"openrum/internal/sourcemap"
)

type fakeReleaseRepo struct {
	release         metadata.Release
	existingRelease bool
	artifact        metadata.SourceMapArtifact
	byName          *metadata.SourceMapArtifact
	artifacts       []metadata.SourceMapArtifact
	status          metadata.SourceMapArtifactStatus
	listOptions     metadata.ReleaseListOptions
	listErr         error
	removed         []uuid.UUID
	deletedRelease  uuid.UUID
	calls           int
	uploads         map[uuid.UUID]*metadata.SourceMapUpload
}

func (repo *fakeReleaseRepo) CreateReleaseForActor(_ context.Context, _ uuid.UUID, release metadata.Release) (metadata.Release, bool, error) {
	if repo.existingRelease {
		return repo.release, false, nil
	}
	release.ID = uuid.New()
	repo.release, repo.existingRelease = release, true
	return release, true, nil
}
func (repo *fakeReleaseRepo) GetRelease(_ context.Context, projectID, releaseID uuid.UUID) (metadata.Release, error) {
	return metadata.Release{ID: releaseID, ProjectID: projectID, Version: "web@1.0.0", Dist: "browser"}, nil
}
func (repo *fakeReleaseRepo) ListReleases(_ context.Context, projectID uuid.UUID, options metadata.ReleaseListOptions) (metadata.ReleasePage, error) {
	repo.listOptions = options
	if repo.listErr != nil {
		return metadata.ReleasePage{}, repo.listErr
	}
	return metadata.ReleasePage{Releases: []metadata.Release{{ID: uuid.New(), ProjectID: projectID, Version: "web@1.0.0"}}}, nil
}
func (repo *fakeReleaseRepo) DeleteRelease(_ context.Context, _, _, releaseID uuid.UUID) error {
	repo.deletedRelease = releaseID
	return nil
}
func (repo *fakeReleaseRepo) CreateArtifact(_ context.Context, artifact metadata.SourceMapArtifact) (metadata.SourceMapArtifact, error) {
	repo.artifact = artifact
	return artifact, nil
}
func (repo *fakeReleaseRepo) GetArtifact(context.Context, uuid.UUID, uuid.UUID, uuid.UUID) (metadata.SourceMapArtifact, error) {
	return repo.artifact, nil
}
func (repo *fakeReleaseRepo) GetArtifactByName(context.Context, uuid.UUID, uuid.UUID, string) (metadata.SourceMapArtifact, error) {
	if repo.byName == nil {
		return metadata.SourceMapArtifact{}, metadata.ErrNotFound
	}
	return *repo.byName, nil
}
func (repo *fakeReleaseRepo) ListArtifacts(context.Context, uuid.UUID, uuid.UUID) ([]metadata.SourceMapArtifact, error) {
	if repo.artifacts != nil {
		return repo.artifacts, nil
	}
	return []metadata.SourceMapArtifact{repo.artifact}, nil
}
func (repo *fakeReleaseRepo) SetArtifactStatus(_ context.Context, _, _, _ uuid.UUID, status metadata.SourceMapArtifactStatus, _ *string) (metadata.SourceMapArtifact, error) {
	repo.status = status
	repo.artifact.Status = status
	return repo.artifact, nil
}
func (repo *fakeReleaseRepo) DeleteArtifact(context.Context, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID) error {
	repo.calls++
	return nil
}
func (repo *fakeReleaseRepo) RemoveArtifact(_ context.Context, _, _, artifactID uuid.UUID) error {
	repo.removed = append(repo.removed, artifactID)
	return nil
}
func (repo *fakeReleaseRepo) StartArtifactUpload(_ context.Context, artifactID uuid.UUID, key, uploadID string) error {
	if repo.uploads == nil {
		repo.uploads = map[uuid.UUID]*metadata.SourceMapUpload{}
	}
	repo.uploads[artifactID] = &metadata.SourceMapUpload{ArtifactID: artifactID, ObjectKey: key, UploadID: uploadID}
	return nil
}
func (repo *fakeReleaseRepo) GetArtifactUpload(_ context.Context, artifactID uuid.UUID) (metadata.SourceMapUpload, error) {
	upload, ok := repo.uploads[artifactID]
	if !ok {
		return metadata.SourceMapUpload{}, metadata.ErrNotFound
	}
	copied := *upload
	copied.Parts = slices.Clone(upload.Parts)
	slices.SortFunc(copied.Parts, func(a, b metadata.SourceMapUploadPart) int { return a.Number - b.Number })
	return copied, nil
}
func (repo *fakeReleaseRepo) PutArtifactUploadPart(_ context.Context, artifactID uuid.UUID, part metadata.SourceMapUploadPart) error {
	upload, ok := repo.uploads[artifactID]
	if !ok {
		return metadata.ErrNotFound
	}
	upload.Parts = slices.DeleteFunc(upload.Parts, func(stored metadata.SourceMapUploadPart) bool { return stored.Number == part.Number })
	upload.Parts = append(upload.Parts, part)
	return nil
}
func (repo *fakeReleaseRepo) FinishArtifactUpload(_ context.Context, artifactID uuid.UUID) error {
	delete(repo.uploads, artifactID)
	return nil
}

// fakeSourceMapStorage is a bucket in memory that answers missing keys and unknown
// multipart uploads with a 404, as S3 does.
type fakeSourceMapStorage struct {
	objects   map[string][]byte
	putErr    error
	readErr   error
	puts      []string
	deleted   []string
	deleteErr error
	// uploads holds the parts of each unfinished multipart upload by upload id.
	uploads     map[string]map[int][]byte
	aborted     []string
	abortErr    error
	completeErr error
	nextUpload  int
}

func (storage *fakeSourceMapStorage) CreateMultipartUpload(context.Context, string, string) (string, error) {
	if storage.putErr != nil {
		return "", storage.putErr
	}
	if storage.uploads == nil {
		storage.uploads = map[string]map[int][]byte{}
	}
	storage.nextUpload++
	uploadID := "upload-" + strconv.Itoa(storage.nextUpload)
	storage.uploads[uploadID] = map[int][]byte{}
	return uploadID, nil
}
func (storage *fakeSourceMapStorage) UploadPart(_ context.Context, _, uploadID string, part int, body []byte) (string, error) {
	if storage.putErr != nil {
		return "", storage.putErr
	}
	parts, ok := storage.uploads[uploadID]
	if !ok {
		return "", notFoundStorageError{}
	}
	parts[part] = append([]byte(nil), body...)
	return `"etag-` + strconv.Itoa(part) + `"`, nil
}
func (storage *fakeSourceMapStorage) CompleteMultipartUpload(_ context.Context, key, uploadID string, parts []sourcemap.UploadedPart) error {
	if storage.completeErr != nil {
		return storage.completeErr
	}
	stored, ok := storage.uploads[uploadID]
	if !ok {
		return notFoundStorageError{}
	}
	var contents []byte
	for _, part := range parts {
		if part.ETag != `"etag-`+strconv.Itoa(part.Number)+`"` {
			return errors.New("InvalidPart")
		}
		contents = append(contents, stored[part.Number]...)
	}
	if storage.objects == nil {
		storage.objects = map[string][]byte{}
	}
	storage.objects[key] = contents
	delete(storage.uploads, uploadID)
	return nil
}
func (storage *fakeSourceMapStorage) AbortMultipartUpload(_ context.Context, _, uploadID string) error {
	if storage.abortErr != nil {
		return storage.abortErr
	}
	if _, ok := storage.uploads[uploadID]; !ok {
		return notFoundStorageError{}
	}
	storage.aborted = append(storage.aborted, uploadID)
	delete(storage.uploads, uploadID)
	return nil
}
func (storage *fakeSourceMapStorage) Open(_ context.Context, key string) (io.ReadCloser, error) {
	if storage.readErr != nil {
		return nil, storage.readErr
	}
	contents, ok := storage.objects[key]
	if !ok {
		return nil, notFoundStorageError{}
	}
	return io.NopCloser(bytes.NewReader(contents)), nil
}

func (storage *fakeSourceMapStorage) Put(_ context.Context, key, _ string, body []byte) error {
	if storage.putErr != nil {
		return storage.putErr
	}
	if storage.objects == nil {
		storage.objects = map[string][]byte{}
	}
	storage.puts = append(storage.puts, key)
	storage.objects[key] = append([]byte(nil), body...)
	return nil
}
func (storage *fakeSourceMapStorage) Delete(_ context.Context, key string) error {
	storage.deleted = append(storage.deleted, key)
	if storage.deleteErr == nil {
		delete(storage.objects, key)
	}
	return storage.deleteErr
}

// forbiddenStorageError is a provider 403, as returned for a credential that may
// write and read but not delete.
type forbiddenStorageError struct{}

func (forbiddenStorageError) Error() string       { return "AccessDenied" }
func (forbiddenStorageError) HTTPStatusCode() int { return http.StatusForbidden }
func (storage *fakeSourceMapStorage) Read(_ context.Context, key string, _ int64) ([]byte, error) {
	if storage.readErr != nil {
		return nil, storage.readErr
	}
	contents, ok := storage.objects[key]
	if !ok {
		return nil, notFoundStorageError{}
	}
	return contents, nil
}

type notFoundStorageError struct{}

func (notFoundStorageError) Error() string       { return "NoSuchKey" }
func (notFoundStorageError) HTTPStatusCode() int { return http.StatusNotFound }

type fakeRemapQueue struct{ queued []string }

func (queue *fakeRemapQueue) Queue(_ context.Context, _ uuid.UUID, version, dist string) error {
	queue.queued = append(queue.queued, version+"|"+dist)
	return nil
}

type fakeUploadTokens struct{ access metadata.UploadTokenAccess }

func (tokens fakeUploadTokens) Authenticate(_ context.Context, secret string) (metadata.UploadTokenAccess, error) {
	if secret != "orut_valid" {
		return metadata.UploadTokenAccess{}, metadata.ErrInvalidUploadToken
	}
	return tokens.access, nil
}

type releaseFixture struct {
	userID, projectID, releaseID uuid.UUID
	repo                         *fakeReleaseRepo
	storage                      *fakeSourceMapStorage
	remaps                       *fakeRemapQueue
	handler                      *ReleaseHandler
	router                       http.Handler
}

func newReleaseFixture(t *testing.T, role metadata.OrganizationRole, storage sourcemap.UploadStorage) *releaseFixture {
	t.Helper()
	fixture := &releaseFixture{userID: uuid.New(), projectID: uuid.New(), releaseID: uuid.New(), repo: &fakeReleaseRepo{}, remaps: &fakeRemapQueue{}}
	if memory, ok := storage.(*fakeSourceMapStorage); ok {
		fixture.storage = memory
	}
	handler := NewReleaseHandler(fakeOverviewProjects{access: metadata.ProjectAccess{Role: role}}, fixture.repo, storage, fixture.remaps, zerolog.Nop())
	fixture.handler = handler
	baseURL, _ := url.Parse("http://openrum.test")
	guard := httpx.RequireSessionOrUploadToken(connectionFixtureAuthenticator{principal: auth.Principal{UserID: fixture.userID}},
		fakeUploadTokens{access: metadata.UploadTokenAccess{TokenID: uuid.New(), ProjectID: fixture.projectID}}, baseURL)
	router := httpx.NewRouter(zerolog.Nop())
	router.Handle("POST /api/v1/projects/{projectId}/releases", guard(http.HandlerFunc(handler.Create)))
	router.Handle("GET /api/v1/projects/{projectId}/releases", guard(http.HandlerFunc(handler.ListReleases)))
	router.Handle("DELETE /api/v1/projects/{projectId}/releases/{releaseId}", guard(http.HandlerFunc(handler.DeleteRelease)))
	router.Handle("POST /api/v1/projects/{projectId}/releases/{releaseId}/artifacts/presign", guard(http.HandlerFunc(handler.Presign)))
	router.Handle("POST /api/v1/projects/{projectId}/releases/{releaseId}/artifacts", guard(http.HandlerFunc(handler.CreateArtifact)))
	router.Handle("PUT /api/v1/projects/{projectId}/releases/{releaseId}/artifacts/{artifactId}/parts/{part}", guard(http.HandlerFunc(handler.UploadPart)))
	router.Handle("POST /api/v1/projects/{projectId}/releases/{releaseId}/artifacts/{artifactId}/complete", guard(http.HandlerFunc(handler.Complete)))
	router.Handle("DELETE /api/v1/projects/{projectId}/releases/{releaseId}/artifacts/{artifactId}", guard(http.HandlerFunc(handler.Delete)))
	router.Handle("GET /api/v1/projects/{projectId}/sourcemaps/status", httpx.RequireSession(connectionFixtureAuthenticator{principal: auth.Principal{UserID: fixture.userID}})(http.HandlerFunc(handler.SourceMapStatus)))
	fixture.router = router
	return fixture
}

// session sends a Console request with the cookies and headers CSRF requires.
func (fixture *releaseFixture) session(method, target, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequestWithContext(context.Background(), method, target, strings.NewReader(body))
	request.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	request.AddCookie(&http.Cookie{Name: auth.CSRFCookieName, Value: "csrf"})
	request.Header.Set(httpx.CSRFHeader, "csrf")
	request.Header.Set("Origin", "http://openrum.test")
	response := httptest.NewRecorder()
	fixture.router.ServeHTTP(response, request)
	return response
}

func (fixture *releaseFixture) token(method, target, body, token string) *httptest.ResponseRecorder {
	request := httptest.NewRequestWithContext(context.Background(), method, target, strings.NewReader(body))
	request.Header.Set("Authorization", "Bearer "+token)
	response := httptest.NewRecorder()
	fixture.router.ServeHTTP(response, request)
	return response
}

func (fixture *releaseFixture) url(suffix string) string {
	return releaseURL(fixture.projectID, fixture.releaseID, suffix)
}

func artifactBody(contents string, extra string) string {
	digest := sha256.Sum256([]byte(contents))
	return `{"artifactName":"assets/app.js.map","sha256":"` + hex.EncodeToString(digest[:]) + `","sizeBytes":321` + extra + `}`
}

func TestReleasePresignTellsOutdatedClientsToUpdate(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	response := fixture.session(http.MethodPost, fixture.url("/artifacts/presign"), artifactBody("map", ""))
	if response.Code != http.StatusGone || !strings.Contains(response.Body.String(), "UPLOAD_PROTOCOL_CHANGED") ||
		fixture.repo.artifact.ID != uuid.Nil || len(storage.puts) != 0 {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestReleaseCreateArtifactReturnsItsPartPlan(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	digest := sha256.Sum256([]byte("map"))
	body := `{"artifactName":"assets/app.js.map","sha256":"` + hex.EncodeToString(digest[:]) + `","sizeBytes":` + strconv.FormatInt(sourcemap.UploadPartSize*2+1, 10) + `}`
	response := fixture.session(http.MethodPost, fixture.url("/artifacts"), body)
	if response.Code != http.StatusCreated || !strings.Contains(response.Body.String(), `"partCount":3`) ||
		!strings.Contains(response.Body.String(), `"partSize":8388608`) || !strings.Contains(response.Body.String(), `"skipped":false`) ||
		fixture.repo.artifact.Status != metadata.ArtifactStatusPending {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	// A map above one part starts its native multipart upload at once and records it,
	// so whichever replica receives a part can add it.
	upload, err := fixture.repo.GetArtifactUpload(t.Context(), fixture.repo.artifact.ID)
	if err != nil || upload.ObjectKey != fixture.repo.artifact.OSSKey || storage.uploads[upload.UploadID] == nil {
		t.Fatalf("upload=%+v err=%v storage=%v", upload, err, storage.uploads)
	}
}

func TestReleaseCreateArtifactRemovesTheArtifactWhenMultipartCannotStart(t *testing.T) {
	storage := &fakeSourceMapStorage{putErr: forbiddenStorageError{}}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	digest := sha256.Sum256([]byte("map"))
	body := `{"artifactName":"app.js.map","sha256":"` + hex.EncodeToString(digest[:]) + `","sizeBytes":` + strconv.FormatInt(sourcemap.UploadPartSize+1, 10) + `}`
	response := fixture.session(http.MethodPost, fixture.url("/artifacts"), body)
	if response.Code != http.StatusServiceUnavailable || len(fixture.repo.removed) != 1 || fixture.repo.removed[0] != fixture.repo.artifact.ID {
		t.Fatalf("status=%d removed=%v body=%s", response.Code, fixture.repo.removed, response.Body.String())
	}
}

func TestReleaseCreateArtifactRejectsArtifactsAboveParserLimit(t *testing.T) {
	fixture := newReleaseFixture(t, metadata.RoleMember, &fakeSourceMapStorage{})
	digest := sha256.Sum256([]byte("map"))
	body := `{"artifactName":"app.js.map","sha256":"` + hex.EncodeToString(digest[:]) + `","sizeBytes":67108865}`
	response := fixture.session(http.MethodPost, fixture.url("/artifacts"), body)
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "ARTIFACT_TOO_LARGE") || !strings.Contains(response.Body.String(), "64 MiB") ||
		fixture.repo.artifact.ID != uuid.Nil {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestReleaseCreateArtifactSkipsIdenticalReadyArtifact(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	digest := sha256.Sum256([]byte("map"))
	fixture.repo.byName = &metadata.SourceMapArtifact{ID: uuid.New(), Status: metadata.ArtifactStatusReady, SHA256: digest[:], OSSKey: "old"}
	response := fixture.session(http.MethodPost, fixture.url("/artifacts"), artifactBody("map", ""))
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"skipped":true`) || fixture.repo.artifact.ID != uuid.Nil || len(storage.deleted) != 0 {
		t.Fatalf("status=%d deleted=%v body=%s", response.Code, storage.deleted, response.Body.String())
	}
}

func TestReleaseCreateArtifactRequiresReplaceForChangedReadyArtifact(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	oldID := uuid.New()
	fixture.repo.byName = &metadata.SourceMapArtifact{ID: oldID, Status: metadata.ArtifactStatusReady, SHA256: make([]byte, 32), OSSKey: "old-object", SizeBytes: 3}
	response := fixture.session(http.MethodPost, fixture.url("/artifacts"), artifactBody("new", ""))
	if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "ARTIFACT_EXISTS") || fixture.repo.artifact.ID != uuid.Nil {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	response = fixture.session(http.MethodPost, fixture.url("/artifacts"), artifactBody("new", `,"replace":true`))
	if response.Code != http.StatusCreated || len(storage.deleted) != 1 || storage.deleted[0] != "old-object" ||
		len(fixture.repo.removed) != 1 || fixture.repo.removed[0] != oldID {
		t.Fatalf("status=%d deleted=%v removed=%v body=%s", response.Code, storage.deleted, fixture.repo.removed, response.Body.String())
	}
}

func TestReleaseCreateArtifactReplacesUnfinishedArtifacts(t *testing.T) {
	// An unfinished multipart upload is aborted: its map was never written, so nothing
	// is deleted and no DeleteObject permission is needed.
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	stale := metadata.SourceMapArtifact{ID: uuid.New(), Status: metadata.ArtifactStatusPending, SHA256: make([]byte, 32), OSSKey: "stale", SizeBytes: sourcemap.UploadPartSize + 1}
	uploadID, _ := storage.CreateMultipartUpload(t.Context(), "stale", "application/json")
	_ = fixture.repo.StartArtifactUpload(t.Context(), stale.ID, "stale", uploadID)
	fixture.repo.byName = &stale
	response := fixture.session(http.MethodPost, fixture.url("/artifacts"), artifactBody("map", ""))
	if response.Code != http.StatusCreated || len(fixture.repo.removed) != 1 || len(storage.deleted) != 0 ||
		!slices.Equal(storage.aborted, []string{uploadID}) || fixture.repo.uploads[stale.ID] != nil {
		t.Fatalf("status=%d removed=%v deleted=%v aborted=%v body=%s", response.Code, fixture.repo.removed, storage.deleted, storage.aborted, response.Body.String())
	}

	// A failed single-part map may have reached its key, so it is deleted.
	storage = &fakeSourceMapStorage{}
	fixture = newReleaseFixture(t, metadata.RoleMember, storage)
	fixture.repo.byName = &metadata.SourceMapArtifact{ID: uuid.New(), Status: metadata.ArtifactStatusFailed, SHA256: make([]byte, 32), OSSKey: "stale", SizeBytes: 3}
	response = fixture.session(http.MethodPost, fixture.url("/artifacts"), artifactBody("map", ""))
	if response.Code != http.StatusCreated || len(fixture.repo.removed) != 1 || !slices.Equal(storage.deleted, []string{"stale"}) {
		t.Fatalf("status=%d removed=%v deleted=%v body=%s", response.Code, fixture.repo.removed, storage.deleted, response.Body.String())
	}
}

func TestReleaseCreateArtifactReplacesWhenAbortIsForbidden(t *testing.T) {
	storage := &fakeSourceMapStorage{abortErr: forbiddenStorageError{}}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	stale := metadata.SourceMapArtifact{ID: uuid.New(), Status: metadata.ArtifactStatusPending, SHA256: make([]byte, 32), OSSKey: "stale", SizeBytes: sourcemap.UploadPartSize + 1}
	uploadID, _ := storage.CreateMultipartUpload(t.Context(), "stale", "application/json")
	_ = fixture.repo.StartArtifactUpload(t.Context(), stale.ID, "stale", uploadID)
	fixture.repo.byName = &stale
	response := fixture.session(http.MethodPost, fixture.url("/artifacts"), artifactBody("map", ""))
	// The new upload proceeds; the old one stays recorded for the Worker's cleanup.
	if response.Code != http.StatusCreated || len(fixture.repo.removed) != 1 || fixture.repo.uploads[stale.ID] == nil {
		t.Fatalf("status=%d removed=%v uploads=%v body=%s", response.Code, fixture.repo.removed, fixture.repo.uploads, response.Body.String())
	}
}

func TestReleaseCreateArtifactNeedsConfiguredStorage(t *testing.T) {
	for _, storage := range []sourcemap.UploadStorage{nil, sourcemap.NewSwitchableStorage(nil, nil)} {
		fixture := newReleaseFixture(t, metadata.RoleMember, storage)
		response := fixture.session(http.MethodPost, fixture.url("/artifacts"), artifactBody("map", ""))
		if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), "OBJECT_STORAGE_NOT_CONFIGURED") {
			t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
		}
	}
}

// pendingArtifact registers an upload of contents as CreateArtifact would, starting a
// multipart upload for a map above one part.
func (fixture *releaseFixture) pendingArtifact(contents []byte) metadata.SourceMapArtifact {
	digest := sha256.Sum256(contents)
	fixture.repo.artifact = metadata.SourceMapArtifact{
		ID: uuid.New(), ReleaseID: fixture.releaseID, OSSKey: "object", SHA256: digest[:],
		SizeBytes: int64(len(contents)), Status: metadata.ArtifactStatusPending,
	}
	if sourcemap.IsMultipartUpload(int64(len(contents))) && fixture.storage != nil {
		uploadID, err := fixture.storage.CreateMultipartUpload(context.Background(), "object", "application/json")
		if err != nil {
			panic(err)
		}
		_ = fixture.repo.StartArtifactUpload(context.Background(), fixture.repo.artifact.ID, "object", uploadID)
	}
	return fixture.repo.artifact
}

func (fixture *releaseFixture) partURL(artifact metadata.SourceMapArtifact, part string) string {
	return fixture.url("/artifacts/" + artifact.ID.String() + "/parts/" + part)
}

func (fixture *releaseFixture) completeURL(artifact metadata.SourceMapArtifact) string {
	return fixture.url("/artifacts/" + artifact.ID.String() + "/complete")
}

func TestReleaseUploadStoresPartsThenCompletesTheMap(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	contents := []byte(strings.Repeat("m", int(sourcemap.UploadPartSize)+5))
	artifact := fixture.pendingArtifact(contents)
	if response := fixture.token(http.MethodPut, fixture.partURL(artifact, "2"), string(contents[sourcemap.UploadPartSize:]), "orut_valid"); response.Code != http.StatusNoContent {
		t.Fatalf("part 2 status=%d body=%s", response.Code, response.Body.String())
	}
	response := fixture.token(http.MethodPost, fixture.completeURL(artifact), "", "orut_valid")
	if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "ARTIFACT_INCOMPLETE") || fixture.repo.status != "" {
		t.Fatalf("complete before part 1: status=%d body=%s", response.Code, response.Body.String())
	}
	if response := fixture.token(http.MethodPut, fixture.partURL(artifact, "1"), string(contents[:sourcemap.UploadPartSize]), "orut_valid"); response.Code != http.StatusNoContent {
		t.Fatalf("part 1 status=%d body=%s", response.Code, response.Body.String())
	}
	response = fixture.token(http.MethodPost, fixture.completeURL(artifact), "", "orut_valid")
	// Only the final object exists: parts lived inside the storage multipart upload, so
	// there is nothing to delete afterwards.
	if response.Code != http.StatusOK || fixture.repo.status != metadata.ArtifactStatusReady || string(storage.objects["object"]) != string(contents) ||
		len(storage.objects) != 1 || len(storage.puts) != 0 || len(storage.deleted) != 0 || len(storage.uploads) != 0 || len(fixture.repo.uploads) != 0 ||
		len(fixture.remaps.queued) != 1 || fixture.remaps.queued[0] != "web@1.0.0|browser" {
		t.Fatalf("status=%d artifact_status=%s objects=%d queued=%v body=%s", response.Code, fixture.repo.status, len(storage.objects), fixture.remaps.queued, response.Body.String())
	}
	if response := fixture.token(http.MethodPost, fixture.completeURL(artifact), "", "orut_valid"); response.Code != http.StatusOK || len(fixture.remaps.queued) != 1 {
		t.Fatalf("a retried complete must succeed without remapping again: status=%d queued=%v", response.Code, fixture.remaps.queued)
	}
}

func TestReleaseUploadPartChecksItsNumberAndLength(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	artifact := fixture.pendingArtifact([]byte("map"))
	for _, test := range []struct{ part, body, code string }{
		{"0", "map", "VALIDATION_ERROR"},
		{"2", "map", "VALIDATION_ERROR"},
		{"one", "map", "VALIDATION_ERROR"},
		{"1", "ma", "PART_SIZE_MISMATCH"},
		{"1", "maps", "PART_SIZE_MISMATCH"},
	} {
		response := fixture.session(http.MethodPut, fixture.partURL(artifact, test.part), test.body)
		if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), test.code) {
			t.Fatalf("part=%s body=%q status=%d response=%s", test.part, test.body, response.Code, response.Body.String())
		}
	}
	if len(storage.puts) != 0 {
		t.Fatalf("rejected parts reached storage: %v", storage.puts)
	}
	fixture.repo.artifact.Status = metadata.ArtifactStatusReady
	if response := fixture.session(http.MethodPut, fixture.partURL(artifact, "1"), "map"); response.Code != http.StatusConflict ||
		!strings.Contains(response.Body.String(), "ARTIFACT_NOT_PENDING") {
		t.Fatalf("a ready artifact must not accept parts: status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestReleaseUploadStoresASinglePartMapAtItsFinalKey(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	artifact := fixture.pendingArtifact([]byte("map"))
	if response := fixture.session(http.MethodPut, fixture.partURL(artifact, "1"), "map"); response.Code != http.StatusNoContent {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	response := fixture.session(http.MethodPost, fixture.completeURL(artifact), "")
	if response.Code != http.StatusOK || fixture.repo.status != metadata.ArtifactStatusReady || !slices.Equal(storage.puts, []string{"object"}) || len(storage.uploads) != 0 {
		t.Fatalf("status=%d puts=%v body=%s", response.Code, storage.puts, response.Body.String())
	}
}

func TestReleaseUploadRejectsASinglePartMapWithTheWrongChecksum(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	artifact := fixture.pendingArtifact([]byte("map"))
	response := fixture.session(http.MethodPut, fixture.partURL(artifact, "1"), "mop")
	// The mismatching map never reaches the bucket, so nothing needs deleting.
	if response.Code != http.StatusUnprocessableEntity || !strings.Contains(response.Body.String(), "ARTIFACT_MISMATCH") ||
		fixture.repo.status != metadata.ArtifactStatusFailed || len(storage.puts) != 0 {
		t.Fatalf("status=%d artifact_status=%s puts=%v body=%s", response.Code, fixture.repo.status, storage.puts, response.Body.String())
	}
}

func TestReleaseCompleteMarksMismatchedUploadFailed(t *testing.T) {
	for _, deleteErr := range []error{nil, forbiddenStorageError{}} {
		storage := &fakeSourceMapStorage{deleteErr: deleteErr}
		fixture := newReleaseFixture(t, metadata.RoleMember, storage)
		artifact := fixture.pendingArtifact([]byte("map"))
		storage.objects = map[string][]byte{"object": []byte("mop")}
		response := fixture.session(http.MethodPost, fixture.completeURL(artifact), "")
		// The object is deleted when the key may; failed either way, it is never used.
		if response.Code != http.StatusUnprocessableEntity || fixture.repo.status != metadata.ArtifactStatusFailed ||
			!strings.Contains(response.Body.String(), "ARTIFACT_MISMATCH") || len(fixture.remaps.queued) != 0 || !slices.Equal(storage.deleted, []string{"object"}) {
			t.Fatalf("deleteErr=%v status=%d artifact_status=%s deleted=%v body=%s", deleteErr, response.Code, fixture.repo.status, storage.deleted, response.Body.String())
		}
	}
}

func TestReleaseCompleteVerifiesTheJoinedMultipartObject(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	contents := []byte(strings.Repeat("m", int(sourcemap.UploadPartSize)+5))
	artifact := fixture.pendingArtifact(contents)
	corrupt := append([]byte(nil), contents...)
	corrupt[0] = 'x'
	fixture.token(http.MethodPut, fixture.partURL(artifact, "1"), string(corrupt[:sourcemap.UploadPartSize]), "orut_valid")
	fixture.token(http.MethodPut, fixture.partURL(artifact, "2"), string(corrupt[sourcemap.UploadPartSize:]), "orut_valid")
	response := fixture.token(http.MethodPost, fixture.completeURL(artifact), "", "orut_valid")
	if response.Code != http.StatusUnprocessableEntity || fixture.repo.status != metadata.ArtifactStatusFailed || !slices.Equal(storage.deleted, []string{"object"}) {
		t.Fatalf("status=%d artifact_status=%s deleted=%v body=%s", response.Code, fixture.repo.status, storage.deleted, response.Body.String())
	}
}

func TestReleaseCompleteFinishesAnUploadCompletedByAnEarlierAttempt(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	contents := []byte(strings.Repeat("m", int(sourcemap.UploadPartSize)+5))
	artifact := fixture.pendingArtifact(contents)
	fixture.token(http.MethodPut, fixture.partURL(artifact, "1"), string(contents[:sourcemap.UploadPartSize]), "orut_valid")
	fixture.token(http.MethodPut, fixture.partURL(artifact, "2"), string(contents[sourcemap.UploadPartSize:]), "orut_valid")
	// Storage joined the parts, but the replica stopped before recording it.
	upload, _ := fixture.repo.GetArtifactUpload(t.Context(), artifact.ID)
	_ = storage.CompleteMultipartUpload(t.Context(), "object", upload.UploadID, []sourcemap.UploadedPart{{Number: 1, ETag: `"etag-1"`}, {Number: 2, ETag: `"etag-2"`}})
	response := fixture.token(http.MethodPost, fixture.completeURL(artifact), "", "orut_valid")
	if response.Code != http.StatusOK || fixture.repo.status != metadata.ArtifactStatusReady || len(fixture.repo.uploads) != 0 {
		t.Fatalf("status=%d artifact_status=%s body=%s", response.Code, fixture.repo.status, response.Body.String())
	}
}

func TestReleaseCompleteFailsAnAbortedMultipartUpload(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	artifact := fixture.pendingArtifact([]byte(strings.Repeat("m", int(sourcemap.UploadPartSize)+5)))
	delete(fixture.repo.uploads, artifact.ID)
	storage.uploads = nil
	response := fixture.token(http.MethodPost, fixture.completeURL(artifact), "", "orut_valid")
	if response.Code != http.StatusUnprocessableEntity || fixture.repo.status != metadata.ArtifactStatusFailed {
		t.Fatalf("status=%d artifact_status=%s body=%s", response.Code, fixture.repo.status, response.Body.String())
	}
	if response := fixture.token(http.MethodPut, fixture.partURL(artifact, "1"), strings.Repeat("m", int(sourcemap.UploadPartSize)), "orut_valid"); response.Code != http.StatusConflict {
		t.Fatalf("a failed artifact must not accept parts: status=%d", response.Code)
	}
}

func TestReleaseUploadKeepsArtifactPendingWhenStorageFails(t *testing.T) {
	storage := &fakeSourceMapStorage{putErr: errors.New("dial tcp: i/o timeout"), readErr: errors.New("dial tcp: i/o timeout")}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	artifact := fixture.pendingArtifact([]byte("map"))
	for _, response := range []*httptest.ResponseRecorder{
		fixture.session(http.MethodPut, fixture.partURL(artifact, "1"), "map"),
		fixture.session(http.MethodPost, fixture.completeURL(artifact), ""),
	} {
		if response.Code != http.StatusServiceUnavailable || fixture.repo.status != "" || !strings.Contains(response.Body.String(), "OBJECT_STORAGE_UNAVAILABLE") {
			t.Fatalf("status=%d artifact_status=%s body=%s", response.Code, fixture.repo.status, response.Body.String())
		}
	}
}

func TestReleaseUploadAnswersBusyWhenSlotsAreTaken(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	artifact := fixture.pendingArtifact([]byte("map"))
	for range maxConcurrentUploads {
		fixture.handler.uploads <- struct{}{}
	}
	response := fixture.session(http.MethodPut, fixture.partURL(artifact, "1"), "map")
	if response.Code != http.StatusTooManyRequests || response.Header().Get("Retry-After") != "1" || len(storage.puts) != 0 {
		t.Fatalf("status=%d retry=%q body=%s", response.Code, response.Header().Get("Retry-After"), response.Body.String())
	}
	fixture.handler.releaseUploadSlots(maxConcurrentUploads)
	if response := fixture.session(http.MethodPut, fixture.partURL(artifact, "1"), "map"); response.Code != http.StatusNoContent || len(fixture.handler.uploads) != 0 {
		t.Fatalf("status=%d held=%d body=%s", response.Code, len(fixture.handler.uploads), response.Body.String())
	}
}

func TestReleaseUploadRejectsViewerBeforeStorage(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleViewer, storage)
	artifact := fixture.pendingArtifact([]byte("map"))
	for _, response := range []*httptest.ResponseRecorder{
		fixture.session(http.MethodPost, fixture.url("/artifacts"), artifactBody("map", "")),
		fixture.session(http.MethodPut, fixture.partURL(artifact, "1"), "map"),
	} {
		if response.Code != http.StatusForbidden || len(storage.puts) != 0 {
			t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
		}
	}
}

func TestReleaseCreateIsIdempotent(t *testing.T) {
	fixture := newReleaseFixture(t, metadata.RoleMember, &fakeSourceMapStorage{})
	target := "/api/v1/projects/" + fixture.projectID.String() + "/releases"
	first := fixture.session(http.MethodPost, target, `{"version":"web@1.0.0","dist":"browser"}`)
	second := fixture.session(http.MethodPost, target, `{"version":"web@1.0.0","dist":"browser"}`)
	if first.Code != http.StatusCreated || second.Code != http.StatusOK || !strings.Contains(second.Body.String(), `"artifactCount":0`) {
		t.Fatalf("first=%d second=%d body=%s", first.Code, second.Code, second.Body.String())
	}
}

func TestReleaseListPassesPagingAndSearch(t *testing.T) {
	fixture := newReleaseFixture(t, metadata.RoleMember, &fakeSourceMapStorage{})
	target := "/api/v1/projects/" + fixture.projectID.String() + "/releases"
	response := fixture.session(http.MethodGet, target+"?limit=500&q=+web+&cursor=abc", "")
	if response.Code != http.StatusOK || fixture.repo.listOptions.Limit != 100 || fixture.repo.listOptions.Query != "web" ||
		fixture.repo.listOptions.Cursor != "abc" || !strings.Contains(response.Body.String(), `"nextCursor":null`) {
		t.Fatalf("status=%d options=%+v body=%s", response.Code, fixture.repo.listOptions, response.Body.String())
	}
	if response := fixture.session(http.MethodGet, target, ""); fixture.repo.listOptions.Limit != 20 || response.Code != http.StatusOK {
		t.Fatalf("default options=%+v", fixture.repo.listOptions)
	}
	if response := fixture.session(http.MethodGet, target+"?limit=zero", ""); response.Code != http.StatusBadRequest {
		t.Fatalf("invalid limit status=%d", response.Code)
	}
	fixture.repo.listErr = metadata.ErrInvalidReleaseCursor
	if response := fixture.session(http.MethodGet, target+"?cursor=broken", ""); response.Code != http.StatusBadRequest {
		t.Fatalf("invalid cursor status=%d", response.Code)
	}
}

func TestReleaseDeleteRemovesObjectsBeforeRow(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleMember, storage)
	unfinished := metadata.SourceMapArtifact{ID: uuid.New(), OSSKey: "c", SizeBytes: sourcemap.UploadPartSize + 1, Status: metadata.ArtifactStatusPending}
	uploadID, _ := storage.CreateMultipartUpload(t.Context(), "c", "application/json")
	_ = fixture.repo.StartArtifactUpload(t.Context(), unfinished.ID, "c", uploadID)
	fixture.repo.artifacts = []metadata.SourceMapArtifact{
		{OSSKey: "a", SizeBytes: 3, Status: metadata.ArtifactStatusReady},
		{OSSKey: "b", SizeBytes: sourcemap.UploadPartSize + 1, Status: metadata.ArtifactStatusReady},
		unfinished,
	}
	response := fixture.session(http.MethodDelete, fixture.url(""), "")
	// "c" never completed its multipart upload, so it is aborted rather than deleted.
	if response.Code != http.StatusNoContent || strings.Join(storage.deleted, ",") != "a,b" || !slices.Equal(storage.aborted, []string{uploadID}) ||
		fixture.repo.deletedRelease != fixture.releaseID {
		t.Fatalf("status=%d deleted=%v aborted=%v release=%s body=%s", response.Code, storage.deleted, storage.aborted, fixture.repo.deletedRelease, response.Body.String())
	}
}

func TestUploadTokenIsScopedToItsProjectAndCannotDelete(t *testing.T) {
	storage := &fakeSourceMapStorage{}
	fixture := newReleaseFixture(t, metadata.RoleViewer, storage)
	response := fixture.token(http.MethodPost, fixture.url("/artifacts"), artifactBody("map", ""), "orut_valid")
	if response.Code != http.StatusCreated || fixture.repo.artifact.ID == uuid.Nil {
		t.Fatalf("own project status=%d body=%s", response.Code, response.Body.String())
	}
	other := releaseURL(uuid.New(), fixture.releaseID, "/artifacts")
	if response := fixture.token(http.MethodPost, other, artifactBody("map", ""), "orut_valid"); response.Code != http.StatusNotFound {
		t.Fatalf("other project status=%d body=%s", response.Code, response.Body.String())
	}
	if response := fixture.token(http.MethodPost, fixture.url("/artifacts"), artifactBody("map", ""), "orut_revoked"); response.Code != http.StatusUnauthorized ||
		!strings.Contains(response.Body.String(), "INVALID_UPLOAD_TOKEN") {
		t.Fatalf("invalid token status=%d body=%s", response.Code, response.Body.String())
	}
	for _, target := range []string{fixture.url(""), fixture.url("/artifacts/" + uuid.New().String())} {
		if response := fixture.token(http.MethodDelete, target, "", "orut_valid"); response.Code != http.StatusForbidden {
			t.Fatalf("delete %s status=%d body=%s", target, response.Code, response.Body.String())
		}
	}
	if len(storage.deleted) != 0 || fixture.repo.calls != 0 || fixture.repo.deletedRelease != uuid.Nil {
		t.Fatalf("token deleted objects=%v artifacts=%d release=%s", storage.deleted, fixture.repo.calls, fixture.repo.deletedRelease)
	}
}

func TestReleaseSessionWritesStillRequireCSRF(t *testing.T) {
	fixture := newReleaseFixture(t, metadata.RoleMember, &fakeSourceMapStorage{})
	request := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/projects/"+fixture.projectID.String()+"/releases", strings.NewReader(`{"version":"web@1"}`))
	request.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "valid"})
	response := httptest.NewRecorder()
	fixture.router.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden || !strings.Contains(response.Body.String(), "CSRF_FAILED") {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestSourceMapStatusReportsStorageState(t *testing.T) {
	switcher := sourcemap.NewSwitchableStorage(nil, nil)
	fixture := newReleaseFixture(t, metadata.RoleViewer, switcher)
	target := "/api/v1/projects/" + fixture.projectID.String() + "/sourcemaps/status"
	for _, step := range []struct {
		apply func()
		want  string
	}{
		{func() {}, `"storage":"not_configured"`},
		{func() { switcher.Swap(&fakeSourceMapStorage{}, nil) }, `"storage":"ready"`},
		{switcher.SetUnavailable, `"storage":"unavailable"`},
	} {
		step.apply()
		response := fixture.session(http.MethodGet, target, "")
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), step.want) ||
			!strings.Contains(response.Body.String(), `"maxArtifactBytes":67108864`) || !strings.Contains(response.Body.String(), `"remapWindowDays":7`) {
			t.Fatalf("status=%d body=%s want=%s", response.Code, response.Body.String(), step.want)
		}
	}
}

func releaseURL(projectID, releaseID uuid.UUID, suffix string) string {
	return "/api/v1/projects/" + projectID.String() + "/releases/" + releaseID.String() + suffix
}

func TestReleaseDeleteSucceedsWhenStorageForbidsDeletes(t *testing.T) {
	switcher := sourcemap.NewSwitchableStorage(&fakeSourceMapStorage{deleteErr: forbiddenStorageError{}}, nil)
	fixture := newReleaseFixture(t, metadata.RoleMember, switcher)
	fixture.repo.artifacts = []metadata.SourceMapArtifact{{OSSKey: "a"}}
	response := fixture.session(http.MethodDelete, fixture.url(""), "")
	if response.Code != http.StatusNoContent || fixture.repo.deletedRelease != fixture.releaseID {
		t.Fatalf("status=%d release=%s body=%s", response.Code, fixture.repo.deletedRelease, response.Body.String())
	}
	status := fixture.session(http.MethodGet, "/api/v1/projects/"+fixture.projectID.String()+"/sourcemaps/status", "")
	if !strings.Contains(status.Body.String(), `"deleteAllowed":false`) || !strings.Contains(status.Body.String(), `"storage":"ready"`) {
		t.Fatalf("status body=%s", status.Body.String())
	}
}
