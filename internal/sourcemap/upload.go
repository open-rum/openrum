package sourcemap

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
)

// UploadPartSize is the most one upload request carries. Clients never reach the bucket
// themselves: a map no larger than this goes straight to its final key with one Put, and
// a larger one becomes a native multipart upload of the object storage, one storage part
// per request, which the provider joins on completion. Every proxy in front of the API
// must accept a request body of this size, and it must stay at least the 5 MiB minimum
// part size of S3, MinIO and R2; R2 also requires every part but the last to be equal.
const UploadPartSize int64 = 8 << 20

// ErrUploadIncomplete means a part of an upload has not reached storage yet, so the
// client should upload the missing part and complete again.
var ErrUploadIncomplete = errors.New("source map upload is missing parts")

// UploadedPart identifies one stored part of a multipart upload for its completion.
type UploadedPart struct {
	Number int
	ETag   string
}

// MultipartUploader is the native multipart upload of the object storage. Creating,
// uploading and completing need only write permission; aborting is a separate permission
// (s3:AbortMultipartUpload, oss:AbortMultipartUpload) and never needs DeleteObject.
type MultipartUploader interface {
	CreateMultipartUpload(ctx context.Context, key, contentType string) (string, error)
	UploadPart(ctx context.Context, key, uploadID string, part int, body []byte) (string, error)
	CompleteMultipartUpload(ctx context.Context, key, uploadID string, parts []UploadedPart) error
	AbortMultipartUpload(ctx context.Context, key, uploadID string) error
}

// ObjectOpener streams an object, so a completed map can be verified without holding it.
type ObjectOpener interface {
	Open(ctx context.Context, key string) (io.ReadCloser, error)
}

// UploadStorage is what the API needs to receive Source Maps.
type UploadStorage interface {
	Storage
	MultipartUploader
	ObjectOpener
}

// UploadPartCount is how many parts an upload of size bytes is sent in.
func UploadPartCount(size int64) int {
	if size <= 0 {
		return 0
	}
	return int((size + UploadPartSize - 1) / UploadPartSize)
}

// UploadPartLength is the exact byte length of the 1-based part of an upload of size
// bytes, or 0 when there is no such part. Only the last part may be shorter.
func UploadPartLength(size int64, part int) int64 {
	count := UploadPartCount(size)
	if part < 1 || part > count {
		return 0
	}
	if part < count {
		return UploadPartSize
	}
	return size - int64(count-1)*UploadPartSize
}

// IsMultipartUpload reports whether an artifact of size bytes needs a native multipart
// upload rather than a single Put.
func IsMultipartUpload(size int64) bool {
	return UploadPartCount(size) > 1
}

// VerifyObject streams the object at key and checks it against the declared size and
// SHA-256. It returns ErrObjectMismatch when the contents differ and the provider's
// not-found error when there is no object.
func VerifyObject(ctx context.Context, storage ObjectOpener, key string, size int64, digest []byte) error {
	if size <= 0 || size > MaxMapBytes || len(digest) != sha256.Size {
		return ErrObjectMismatch
	}
	body, err := storage.Open(ctx, key)
	if err != nil {
		return err
	}
	defer func() { _ = body.Close() }()
	hash := sha256.New()
	read, err := io.Copy(hash, io.LimitReader(body, size+1))
	if err != nil {
		return fmt.Errorf("read uploaded object: %w", err)
	}
	if read != size || !bytes.Equal(hash.Sum(nil), digest) {
		return ErrObjectMismatch
	}
	return nil
}
