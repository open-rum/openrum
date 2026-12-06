package sourcemap

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestS3StorageProbeRoundTripUsesIsolatedPathAndDeletes(t *testing.T) {
	t.Setenv("AWS_ACCESS_KEY_ID", "test-access-key")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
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
	storage, err := NewS3Storage(t.Context(), "us-east-1", server.URL, "openrum-test", true)
	if err != nil {
		t.Fatal(err)
	}
	result := storage.Probe(t.Context())
	if !result.Success || len(result.Steps) != 5 || len(result.Warnings) != 0 || len(objects) != 0 {
		t.Fatalf("result=%+v remaining=%d", result, len(objects))
	}
}

func TestS3StorageRejectsInvalidConfiguration(t *testing.T) {
	if _, err := NewS3Storage(context.Background(), "", "", "bucket", false); !errors.Is(err, ErrInvalidStorage) {
		t.Fatalf("err=%v", err)
	}
}

func TestS3StorageProbeWarnsWhenDeleteIsForbidden(t *testing.T) {
	t.Setenv("AWS_ACCESS_KEY_ID", "test-access-key")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
	objects := make(map[string][]byte)
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch request.Method {
		case http.MethodPut:
			objects[request.URL.Path], _ = io.ReadAll(request.Body)
			writer.Header().Set("ETag", `"probe"`)
		case http.MethodGet:
			_, _ = writer.Write(objects[request.URL.Path])
		case http.MethodDelete:
			writer.Header().Set("Content-Type", "application/xml")
			writer.WriteHeader(http.StatusForbidden)
			_, _ = io.WriteString(writer, `<Error><Code>AccessDenied</Code><Message>denied</Message></Error>`)
		case http.MethodPost:
			writeInitiateMultipartUpload(writer, request)
		}
	}))
	defer server.Close()
	storage, err := NewS3Storage(t.Context(), "us-east-1", server.URL, "openrum-test", true)
	if err != nil {
		t.Fatal(err)
	}
	result := storage.Probe(t.Context())
	// The same key may not abort multipart uploads either; both are warnings.
	if !result.Success || result.ErrorCode != "" || len(result.Warnings) != 2 || result.Warnings[0] != "delete_forbidden" || result.Warnings[1] != "abort_forbidden" {
		t.Fatalf("result=%+v", result)
	}
	if step := result.Steps[2]; step.Name != "delete" || step.Status != "failed" || step.ErrorCode != "forbidden" {
		t.Fatalf("delete step=%+v", step)
	}
}

func TestS3StoragePutWritesTheObjectWithItsContentType(t *testing.T) {
	t.Setenv("AWS_ACCESS_KEY_ID", "test-access-key")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
	var path, contentType string
	var body []byte
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		path, contentType = request.URL.Path, request.Header.Get("Content-Type")
		body, _ = io.ReadAll(request.Body)
		writer.Header().Set("ETag", `"stored"`)
	}))
	defer server.Close()
	storage, err := NewS3Storage(t.Context(), "us-east-1", server.URL, "openrum-test", true)
	if err != nil {
		t.Fatal(err)
	}
	if err := storage.Put(t.Context(), "users/u/avatar/h.png", "image/png", []byte("pixels")); err != nil {
		t.Fatal(err)
	}
	if path != "/openrum-test/users/u/avatar/h.png" || contentType != "image/png" || string(body) != "pixels" {
		t.Fatalf("path=%q type=%q body=%q", path, contentType, body)
	}
}

func writeInitiateMultipartUpload(writer http.ResponseWriter, request *http.Request) {
	if _, ok := request.URL.Query()["uploads"]; !ok {
		http.Error(writer, "unexpected post", http.StatusBadRequest)
		return
	}
	writer.Header().Set("Content-Type", "application/xml")
	_, _ = io.WriteString(writer, `<InitiateMultipartUploadResult><Bucket>openrum-test</Bucket><Key>k</Key><UploadId>upload-1</UploadId></InitiateMultipartUploadResult>`)
}

func TestS3StorageMultipartUploadSendsNoOptionalChecksums(t *testing.T) {
	t.Setenv("AWS_ACCESS_KEY_ID", "test-access-key")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
	var requests []string
	var completion string
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		// Optional checksum headers (CRC32 trailers, x-amz-checksum-algorithm) are
		// rejected by some S3-compatible stores; the SHA-256 check covers integrity.
		for name := range request.Header {
			if strings.HasPrefix(strings.ToLower(name), "x-amz-checksum") || strings.HasPrefix(strings.ToLower(name), "x-amz-sdk-checksum") {
				http.Error(writer, "unexpected checksum header "+name, http.StatusBadRequest)
				return
			}
		}
		if strings.Contains(request.Header.Get("Content-Encoding"), "aws-chunked") {
			http.Error(writer, "unexpected aws-chunked body", http.StatusBadRequest)
			return
		}
		query := request.URL.Query()
		requests = append(requests, request.Method+" "+request.URL.Path+" "+query.Get("partNumber"))
		switch {
		case request.Method == http.MethodPost && query.Has("uploads"):
			writeInitiateMultipartUpload(writer, request)
		case request.Method == http.MethodPut && query.Get("uploadId") == "upload-1":
			writer.Header().Set("ETag", `"etag-`+query.Get("partNumber")+`"`)
		case request.Method == http.MethodPost && query.Get("uploadId") == "upload-1":
			body, _ := io.ReadAll(request.Body)
			completion = string(body)
			writer.Header().Set("Content-Type", "application/xml")
			_, _ = io.WriteString(writer, `<CompleteMultipartUploadResult><Key>a.map</Key><ETag>"x-2"</ETag></CompleteMultipartUploadResult>`)
		case request.Method == http.MethodDelete && query.Get("uploadId") == "upload-1":
			writer.WriteHeader(http.StatusNoContent)
		default:
			http.Error(writer, "unexpected request", http.StatusBadRequest)
		}
	}))
	defer server.Close()
	storage, err := NewS3Storage(t.Context(), "us-east-1", server.URL, "openrum-test", true)
	if err != nil {
		t.Fatal(err)
	}
	uploadID, err := storage.CreateMultipartUpload(t.Context(), "a.map", "application/json")
	if err != nil || uploadID != "upload-1" {
		t.Fatalf("uploadID=%q err=%v", uploadID, err)
	}
	etag, err := storage.UploadPart(t.Context(), "a.map", uploadID, 1, []byte("part one"))
	if err != nil || etag != `"etag-1"` {
		t.Fatalf("etag=%q err=%v", etag, err)
	}
	if err := storage.CompleteMultipartUpload(t.Context(), "a.map", uploadID, []UploadedPart{{Number: 1, ETag: etag}}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(completion, "<PartNumber>1</PartNumber>") || !strings.Contains(completion, "etag-1") {
		t.Fatalf("completion body=%s", completion)
	}
	if err := storage.AbortMultipartUpload(t.Context(), "a.map", uploadID); err != nil {
		t.Fatal(err)
	}
	if len(requests) != 4 {
		t.Fatalf("requests=%v", requests)
	}
}
