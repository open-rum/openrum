package sourcemap

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aliyun/alibabacloud-oss-go-sdk-v2/oss"
	"github.com/aws/smithy-go"
)

type fakeOSSObjectClient struct {
	lastPut   *oss.PutObjectRequest
	putErr    error
	getErr    error
	deleteErr error
	body      []byte
	deleted   bool
	// Multipart upload behaviour.
	initiateErr error
	abortErr    error
	aborted     []string
	completed   *oss.CompleteMultipartUploadRequest
	parts       map[int32][]byte
}

func (client *fakeOSSObjectClient) InitiateMultipartUpload(_ context.Context, request *oss.InitiateMultipartUploadRequest, _ ...func(*oss.Options)) (*oss.InitiateMultipartUploadResult, error) {
	if client.initiateErr != nil {
		return nil, client.initiateErr
	}
	return &oss.InitiateMultipartUploadResult{UploadId: oss.Ptr("upload-" + *request.Key)}, nil
}

func (client *fakeOSSObjectClient) UploadPart(_ context.Context, request *oss.UploadPartRequest, _ ...func(*oss.Options)) (*oss.UploadPartResult, error) {
	if client.parts == nil {
		client.parts = map[int32][]byte{}
	}
	client.parts[request.PartNumber], _ = io.ReadAll(request.Body)
	return &oss.UploadPartResult{ETag: oss.Ptr(fmt.Sprintf(`"etag-%d"`, request.PartNumber))}, nil
}

func (client *fakeOSSObjectClient) CompleteMultipartUpload(_ context.Context, request *oss.CompleteMultipartUploadRequest, _ ...func(*oss.Options)) (*oss.CompleteMultipartUploadResult, error) {
	client.completed = request
	return &oss.CompleteMultipartUploadResult{}, nil
}

func (client *fakeOSSObjectClient) AbortMultipartUpload(_ context.Context, request *oss.AbortMultipartUploadRequest, _ ...func(*oss.Options)) (*oss.AbortMultipartUploadResult, error) {
	client.aborted = append(client.aborted, *request.UploadId)
	return &oss.AbortMultipartUploadResult{}, client.abortErr
}

func (client *fakeOSSObjectClient) PutObject(_ context.Context, request *oss.PutObjectRequest, _ ...func(*oss.Options)) (*oss.PutObjectResult, error) {
	client.lastPut = request
	client.body, _ = io.ReadAll(request.Body)
	return &oss.PutObjectResult{}, client.putErr
}

func (client *fakeOSSObjectClient) GetObject(context.Context, *oss.GetObjectRequest, ...func(*oss.Options)) (*oss.GetObjectResult, error) {
	if client.getErr != nil {
		return nil, client.getErr
	}
	return &oss.GetObjectResult{Body: io.NopCloser(bytes.NewReader(client.body))}, nil
}

func (client *fakeOSSObjectClient) DeleteObject(context.Context, *oss.DeleteObjectRequest, ...func(*oss.Options)) (*oss.DeleteObjectResult, error) {
	client.deleted = true
	return &oss.DeleteObjectResult{}, client.deleteErr
}

func TestStorageProbeWritesReadsAndAlwaysDeletesDiagnosticObject(t *testing.T) {
	client := &fakeOSSObjectClient{}
	storage := &OSSStorage{probeClient: client, bucket: "openrum-test"}
	result := storage.Probe(t.Context())
	if !result.Success || !client.deleted || len(result.Steps) != 5 || result.DurationMS < 0 || len(result.Warnings) != 0 {
		t.Fatalf("result=%+v deleted=%v", result, client.deleted)
	}
	// The multipart check creates an upload and aborts it at once, storing no part.
	if result.Steps[3].Name != "multipart_create" || result.Steps[4].Name != "multipart_abort" || len(client.aborted) != 1 || len(client.parts) != 0 {
		t.Fatalf("steps=%+v aborted=%v", result.Steps, client.aborted)
	}

	// When PutObject fails with a credential or network error, nothing reached
	// the bucket so the probe skips the redundant cleanup delete.
	client = &fakeOSSObjectClient{putErr: errors.New("credentials unavailable")}
	storage = &OSSStorage{probeClient: client, bucket: "openrum-test"}
	result = storage.Probe(t.Context())
	if result.Success || result.ErrorCode != "credentials" || client.deleted || len(result.Steps) != 1 {
		t.Fatalf("result=%+v deleted=%v", result, client.deleted)
	}

	// When PutObject times out, the object may have landed, so cleanup still runs.
	client = &fakeOSSObjectClient{putErr: context.DeadlineExceeded}
	storage = &OSSStorage{probeClient: client, bucket: "openrum-test"}
	result = storage.Probe(t.Context())
	if result.Success || result.ErrorCode != "timeout" || !client.deleted || len(result.Steps) != 2 {
		t.Fatalf("result=%+v deleted=%v", result, client.deleted)
	}
}

func TestStorageProbeReportsReadIntegrityAndCleanupFailures(t *testing.T) {
	// Storage that writes and reads but cannot delete still works; the probe
	// passes with a warning instead of blocking the configuration.
	client := &fakeOSSObjectClient{deleteErr: errors.New("delete timed out")}
	storage := &OSSStorage{probeClient: client, bucket: "openrum-test"}
	result := storage.Probe(t.Context())
	if !result.Success || result.ErrorCode != "" || len(result.Warnings) != 1 || result.Warnings[0] != "cleanup_failed" || !client.deleted {
		t.Fatalf("result=%+v", result)
	}

	client = &fakeOSSObjectClient{deleteErr: statusError{status: 403}}
	storage = &OSSStorage{probeClient: client, bucket: "openrum-test"}
	result = storage.Probe(t.Context())
	if !result.Success || len(result.Warnings) != 1 || result.Warnings[0] != "delete_forbidden" {
		t.Fatalf("result=%+v", result)
	}

	client = &fakeOSSObjectClient{getErr: ErrObjectMismatch}
	storage = &OSSStorage{probeClient: client, bucket: "openrum-test"}
	result = storage.Probe(t.Context())
	if result.Success || result.ErrorCode != "integrity" || !client.deleted {
		t.Fatalf("result=%+v", result)
	}
}

func TestOSSStorageProbeRoundTripUsesIsolatedPathAndDeletes(t *testing.T) {
	t.Setenv("OSS_ACCESS_KEY_ID", "test-access-key")
	t.Setenv("OSS_ACCESS_KEY_SECRET", "test-secret")
	objects := make(map[string][]byte)
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if !strings.HasPrefix(request.URL.Path, "/openrum-test/openrum-diagnostics/connectivity/") {
			http.Error(writer, "unexpected path", http.StatusBadRequest)
			return
		}
		switch request.Method {
		case http.MethodPut:
			objects[request.URL.Path], _ = io.ReadAll(request.Body)
			writer.Header().Set("ETag", `"probe"`)
		case http.MethodGet:
			contents, ok := objects[request.URL.Path]
			if !ok {
				http.NotFound(writer, request)
				return
			}
			_, _ = writer.Write(contents)
		case http.MethodDelete:
			delete(objects, request.URL.Path)
		case http.MethodPost:
			writeInitiateMultipartUpload(writer, request)
		default:
			http.Error(writer, "unexpected method", http.StatusMethodNotAllowed)
		}
	}))
	defer server.Close()
	storage, err := NewOSSStorage("cn-hangzhou", server.URL, "openrum-test")
	if err != nil {
		t.Fatal(err)
	}
	result := storage.Probe(t.Context())
	if !result.Success || len(result.Steps) != 5 || len(result.Warnings) != 0 || len(objects) != 0 {
		t.Fatalf("result=%+v remaining=%d", result, len(objects))
	}
}

func TestClassifyStorageProbeErrorUsesSafeFiniteCodes(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		want       string
		wantDetail string
	}{
		{name: "invalid request", err: &oss.ServiceError{StatusCode: http.StatusBadRequest, Code: "InvalidRequest"}, want: "incompatible_endpoint", wantDetail: "InvalidRequest"},
		{name: "unauthorized", err: &oss.ServiceError{StatusCode: http.StatusUnauthorized}, want: "credentials"},
		{name: "forbidden", err: &oss.ServiceError{StatusCode: http.StatusForbidden}, want: "forbidden"},
		{name: "missing bucket", err: &oss.ServiceError{StatusCode: http.StatusNotFound}, want: "bucket_not_found"},
		{name: "s3 invalid access key", err: &smithy.GenericAPIError{Code: "InvalidAccessKeyId", Message: "bad key"}, want: "credentials", wantDetail: "InvalidAccessKeyId"},
		{name: "s3 signature mismatch", err: &smithy.GenericAPIError{Code: "SignatureDoesNotMatch", Message: "bad secret"}, want: "credentials", wantDetail: "SignatureDoesNotMatch"},
		{name: "s3 no such bucket", err: &smithy.GenericAPIError{Code: "NoSuchBucket", Message: "missing"}, want: "bucket_not_found", wantDetail: "NoSuchBucket"},
		{name: "s3 access denied", err: &smithy.GenericAPIError{Code: "AccessDenied", Message: "denied"}, want: "forbidden", wantDetail: "AccessDenied"},
		{name: "s3 invalid bucket name", err: &smithy.GenericAPIError{Code: "InvalidBucketName", Message: "bad"}, want: "invalid_config", wantDetail: "InvalidBucketName"},
		{name: "connection refused", err: errors.New("dial tcp 127.0.0.1:9199: connect: connection refused"), want: "network", wantDetail: "connection refused"},
		{name: "http to https", err: errors.New("http: server gave HTTP response to HTTPS client"), want: "network", wantDetail: "TLS handshake failed (server gave HTTP response to HTTPS client)"},
		{name: "unknown", err: errors.New("dial failed with private details"), want: "network"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := classifyStorageProbeError(t.Context(), test.err); got != test.want {
				t.Fatalf("got %q, want %q", got, test.want)
			}
			if got := probeErrorDetail(test.err); got != test.wantDetail {
				t.Fatalf("detail=%q, want %q", got, test.wantDetail)
			}
		})
	}
}

func TestOSSStorageRejectsInvalidConfig(t *testing.T) {
	if _, err := NewOSSStorage("", "", "bucket"); !errors.Is(err, ErrInvalidStorage) {
		t.Fatalf("err=%v", err)
	}
}

func TestOSSStoragePutWritesTheObjectWithItsContentType(t *testing.T) {
	client := &fakeOSSObjectClient{}
	storage := &OSSStorage{probeClient: client, bucket: "openrum-test"}
	if err := storage.Put(t.Context(), "users/u/avatar/h.png", "image/png", []byte("pixels")); err != nil {
		t.Fatal(err)
	}
	request := client.lastPut
	if request == nil || *request.Bucket != "openrum-test" || *request.Key != "users/u/avatar/h.png" ||
		*request.ContentType != "image/png" || *request.ContentLength != 6 || string(client.body) != "pixels" {
		t.Fatalf("request=%+v body=%q", request, client.body)
	}
	client.putErr = errors.New("denied")
	if err := storage.Put(t.Context(), "k", "image/png", []byte("x")); err == nil || !strings.Contains(err.Error(), "put OSS object") {
		t.Fatalf("err=%v", err)
	}
}

func TestStorageProbeWarnsAboutMissingMultipartPermissions(t *testing.T) {
	// Without multipart permission maps above one part cannot be uploaded, but storage
	// still works for everything else, so the probe passes with a warning.
	client := &fakeOSSObjectClient{initiateErr: statusError{status: 403}}
	result := (&OSSStorage{probeClient: client, bucket: "openrum-test"}).Probe(t.Context())
	if !result.Success || len(result.Warnings) != 1 || result.Warnings[0] != "multipart_forbidden" || len(result.Steps) != 4 || len(client.aborted) != 0 {
		t.Fatalf("result=%+v", result)
	}

	// A key that may write but not abort: interrupted uploads would keep their parts.
	client = &fakeOSSObjectClient{abortErr: statusError{status: 403}}
	result = (&OSSStorage{probeClient: client, bucket: "openrum-test"}).Probe(t.Context())
	if !result.Success || len(result.Warnings) != 1 || result.Warnings[0] != "abort_forbidden" {
		t.Fatalf("result=%+v", result)
	}

	client = &fakeOSSObjectClient{initiateErr: errors.New("not implemented")}
	result = (&OSSStorage{probeClient: client, bucket: "openrum-test"}).Probe(t.Context())
	if !result.Success || len(result.Warnings) != 1 || result.Warnings[0] != "multipart_failed" {
		t.Fatalf("result=%+v", result)
	}
}

func TestOSSStorageMultipartUploadPassesPartsAndETags(t *testing.T) {
	client := &fakeOSSObjectClient{}
	storage := &OSSStorage{probeClient: client, bucket: "openrum-test"}
	uploadID, err := storage.CreateMultipartUpload(t.Context(), "a.map", "application/json")
	if err != nil || uploadID != "upload-a.map" {
		t.Fatalf("uploadID=%q err=%v", uploadID, err)
	}
	etag, err := storage.UploadPart(t.Context(), "a.map", uploadID, 2, []byte("tail"))
	if err != nil || etag != `"etag-2"` || string(client.parts[2]) != "tail" {
		t.Fatalf("etag=%q err=%v parts=%v", etag, err, client.parts)
	}
	if err := storage.CompleteMultipartUpload(t.Context(), "a.map", uploadID, []UploadedPart{{Number: 1, ETag: `"etag-1"`}, {Number: 2, ETag: etag}}); err != nil {
		t.Fatal(err)
	}
	parts := client.completed.CompleteMultipartUpload.Parts
	if *client.completed.UploadId != uploadID || len(parts) != 2 || parts[1].PartNumber != 2 || *parts[1].ETag != `"etag-2"` {
		t.Fatalf("completed=%+v", client.completed)
	}
}
