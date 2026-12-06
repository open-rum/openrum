package sourcemap

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/aliyun/alibabacloud-oss-go-sdk-v2/oss"
	"github.com/aliyun/alibabacloud-oss-go-sdk-v2/oss/credentials"
	"github.com/aws/smithy-go"
)

var (
	ErrObjectMismatch = errors.New("uploaded object does not match declared metadata")
	ErrInvalidStorage = errors.New("invalid object storage configuration")
)

type Storage interface {
	ObjectWriter
	Delete(context.Context, string) error
	Read(context.Context, string, int64) ([]byte, error)
}

// ObjectWriter stores an object the API has received and checked itself: profile pictures,
// and Source Maps, which reach the bucket only through the API in parts of UploadPartSize.
type ObjectWriter interface {
	Put(ctx context.Context, key, contentType string, body []byte) error
}

type Prober interface {
	Probe(context.Context) StorageProbeResult
}

type OSSStorage struct {
	client      *oss.Client
	probeClient ossObjectClient
	bucket      string
}

type ossObjectClient interface {
	PutObject(context.Context, *oss.PutObjectRequest, ...func(*oss.Options)) (*oss.PutObjectResult, error)
	GetObject(context.Context, *oss.GetObjectRequest, ...func(*oss.Options)) (*oss.GetObjectResult, error)
	DeleteObject(context.Context, *oss.DeleteObjectRequest, ...func(*oss.Options)) (*oss.DeleteObjectResult, error)
	InitiateMultipartUpload(context.Context, *oss.InitiateMultipartUploadRequest, ...func(*oss.Options)) (*oss.InitiateMultipartUploadResult, error)
	UploadPart(context.Context, *oss.UploadPartRequest, ...func(*oss.Options)) (*oss.UploadPartResult, error)
	CompleteMultipartUpload(context.Context, *oss.CompleteMultipartUploadRequest, ...func(*oss.Options)) (*oss.CompleteMultipartUploadResult, error)
	AbortMultipartUpload(context.Context, *oss.AbortMultipartUploadRequest, ...func(*oss.Options)) (*oss.AbortMultipartUploadResult, error)
}

type StorageProbeStep struct {
	Name      string `json:"name"`
	Status    string `json:"status"`
	ErrorCode string `json:"errorCode,omitempty"`
	Detail    string `json:"detail,omitempty"`
	LatencyMS int64  `json:"latencyMs"`
}

type StorageProbeResult struct {
	Success    bool               `json:"success"`
	ErrorCode  string             `json:"errorCode,omitempty"`
	Detail     string             `json:"detail,omitempty"`
	StartedAt  time.Time          `json:"startedAt"`
	DurationMS int64              `json:"durationMs"`
	Steps      []StorageProbeStep `json:"steps"`
	// Warnings describe limits that do not stop storage from working:
	//   - "delete_forbidden": uploads and symbolication work; deleting a Release or
	//     project leaves its Source Maps in the bucket.
	//   - "multipart_forbidden" / "multipart_failed": maps larger than UploadPartSize
	//     cannot be uploaded; smaller ones still can.
	//   - "abort_forbidden" / "abort_failed": interrupted multipart uploads cannot be
	//     cancelled and keep their stored parts until a bucket lifecycle rule removes them.
	Warnings []string `json:"warnings,omitempty"`
}

func NewOSSStorage(region, endpoint, bucket string) (*OSSStorage, error) {
	return newOSSStorage(region, endpoint, bucket, "", "")
}

func NewOSSStorageWithCredentials(region, endpoint, bucket, accessKeyID, secretAccessKey string) (*OSSStorage, error) {
	return newOSSStorage(region, endpoint, bucket, accessKeyID, secretAccessKey)
}

func newOSSStorage(region, endpoint, bucket, accessKeyID, secretAccessKey string) (*OSSStorage, error) {
	region, endpoint, bucket = strings.TrimSpace(region), strings.TrimSpace(endpoint), strings.TrimSpace(bucket)
	if region == "" || bucket == "" {
		return nil, ErrInvalidStorage
	}
	provider := credentials.NewEcsRoleCredentialsProvider()
	if accessKeyID != "" && secretAccessKey != "" {
		provider = credentials.NewStaticCredentialsProvider(accessKeyID, secretAccessKey)
	} else if strings.TrimSpace(os.Getenv("OSS_ACCESS_KEY_ID")) != "" {
		provider = credentials.NewEnvironmentVariableCredentialsProvider()
	}
	configuration := oss.LoadDefaultConfig().
		WithCredentialsProvider(provider).
		WithRegion(region)
	if endpoint != "" {
		configuration = configuration.WithEndpoint(endpoint)
		if parsed, err := url.Parse(endpoint); err == nil && !isAlibabaOSSEndpoint(parsed.Hostname()) {
			configuration = configuration.WithUsePathStyle(true)
		}
	}
	client := oss.NewClient(configuration)
	return &OSSStorage{client: client, probeClient: client, bucket: bucket}, nil
}

func isAlibabaOSSEndpoint(host string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	return host == "aliyuncs.com" || strings.HasSuffix(host, ".aliyuncs.com")
}

func (storage *OSSStorage) Probe(ctx context.Context) (result StorageProbeResult) {
	startedAt := time.Now().UTC()
	result = StorageProbeResult{StartedAt: startedAt, Steps: make([]StorageProbeStep, 0, 3)}
	defer func() { result.DurationMS = time.Since(startedAt).Milliseconds() }()
	if storage == nil || storage.probeClient == nil || strings.TrimSpace(storage.bucket) == "" {
		result.ErrorCode = "not_configured"
		return result
	}
	random := make([]byte, 32)
	if _, err := rand.Read(random); err != nil {
		result.ErrorCode = "internal"
		return result
	}
	key := "openrum-diagnostics/connectivity/" + hex.EncodeToString(random[:12])
	body := []byte("openrum-storage-probe:" + hex.EncodeToString(random[12:]))
	contentType := "text/plain"

	stepStarted := time.Now()
	_, writeErr := storage.probeClient.PutObject(ctx, &oss.PutObjectRequest{
		Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key), Body: bytes.NewReader(body),
		ContentLength: oss.Ptr(int64(len(body))), ContentType: &contentType, ForbidOverwrite: oss.Ptr("true"),
	})
	result.Steps = append(result.Steps, probeStep(ctx, "write", writeErr, stepStarted))
	if writeErr != nil {
		result.ErrorCode = classifyStorageProbeError(ctx, writeErr)
		result.Detail = probeErrorDetail(writeErr)
		if !shouldSkipProbeCleanup(result.ErrorCode) {
			result.Steps = append(result.Steps, storage.cleanupProbeObject(ctx, key))
		}
		return result
	}

	stepStarted = time.Now()
	readResult, readErr := storage.probeClient.GetObject(ctx, &oss.GetObjectRequest{Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key)})
	if readErr == nil {
		var contents []byte
		contents, readErr = io.ReadAll(io.LimitReader(readResult.Body, int64(len(body)+1)))
		_ = readResult.Body.Close()
		if readErr == nil && !bytes.Equal(contents, body) {
			readErr = ErrObjectMismatch
		}
	}
	result.Steps = append(result.Steps, probeStep(ctx, "read", readErr, stepStarted))
	cleanup := storage.cleanupProbeObject(ctx, key)
	result.Steps = append(result.Steps, cleanup)
	if readErr != nil {
		result.ErrorCode = classifyStorageProbeError(ctx, readErr)
		result.Detail = probeErrorDetail(readErr)
		return result
	}
	finishProbe(&result, cleanup)
	probeMultipart(ctx, &result, key+".multipart", storage.CreateMultipartUpload, storage.AbortMultipartUpload)
	return result
}

func (storage *OSSStorage) cleanupProbeObject(parent context.Context, key string) StorageProbeStep {
	// The delete must still run when the probe itself was cancelled or timed out.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), 5*time.Second)
	defer cancel()
	started := time.Now()
	_, err := storage.probeClient.DeleteObject(ctx, &oss.DeleteObjectRequest{Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key)})
	return probeStep(ctx, "delete", err, started)
}

func probeStep(ctx context.Context, name string, err error, started time.Time) StorageProbeStep {
	step := StorageProbeStep{Name: name, Status: "passed", LatencyMS: time.Since(started).Milliseconds()}
	if err != nil {
		step.Status = "failed"
		step.ErrorCode = classifyStorageProbeError(ctx, err)
		step.Detail = probeErrorDetail(err)
	}
	return step
}

// shouldSkipProbeCleanup avoids a second multi-second timeout when PutObject
// already failed before writing anything (connection refused, bad credentials,
// missing bucket, forbidden, or invalid configuration).
func shouldSkipProbeCleanup(code string) bool {
	switch code {
	case "network", "credentials", "forbidden", "bucket_not_found", "incompatible_endpoint", "invalid_config":
		return true
	default:
		return false
	}
}

// finishProbe settles a probe whose write and read passed. A failed delete does
// not make storage unusable — uploads and symbolication only write and read — so
// it is a warning: deletions will leave objects behind and the probe object
// itself may remain under openrum-diagnostics/.
func finishProbe(result *StorageProbeResult, cleanup StorageProbeStep) {
	result.Success = true
	if cleanup.Status == "passed" {
		return
	}
	if cleanup.ErrorCode == "forbidden" || cleanup.ErrorCode == "credentials" {
		result.Warnings = append(result.Warnings, "delete_forbidden")
		return
	}
	result.Warnings = append(result.Warnings, "cleanup_failed")
}

// probeMultipart checks the native multipart upload that maps larger than
// UploadPartSize need: it creates an upload under the probe key and aborts it at
// once, so no part is ever stored. Both outcomes are warnings, because small maps,
// profile pictures and symbolication keep working without them.
func probeMultipart(ctx context.Context, result *StorageProbeResult, key string,
	create func(context.Context, string, string) (string, error), abort func(context.Context, string, string) error) {
	started := time.Now()
	uploadID, err := create(ctx, key, "application/octet-stream")
	step := probeStep(ctx, "multipart_create", err, started)
	result.Steps = append(result.Steps, step)
	if err != nil {
		result.Warnings = append(result.Warnings, probeWarning(step, "multipart"))
		return
	}
	// The abort must still run when the probe itself was cancelled or timed out.
	abortCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	started = time.Now()
	err = abort(abortCtx, key, uploadID)
	step = probeStep(abortCtx, "multipart_abort", err, started)
	result.Steps = append(result.Steps, step)
	if err != nil {
		result.Warnings = append(result.Warnings, probeWarning(step, "abort"))
	}
}

func probeWarning(step StorageProbeStep, prefix string) string {
	if step.ErrorCode == "forbidden" || step.ErrorCode == "credentials" {
		return prefix + "_forbidden"
	}
	return prefix + "_failed"
}

// IsForbidden reports a provider refusal (HTTP 403), for example a credential
// that may write and read objects but not delete them.
func IsForbidden(err error) bool {
	return storageHTTPStatus(err) == 403
}

func classifyStorageProbeError(ctx context.Context, err error) string {
	if errors.Is(err, ErrObjectMismatch) {
		return "integrity"
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
		return "timeout"
	}
	code := storageErrorCode(err)
	if mapped := classifyProviderErrorCode(code); mapped != "" {
		return mapped
	}
	switch storageHTTPStatus(err) {
	case 401:
		return "credentials"
	case 403:
		return "forbidden"
	case 404:
		return "bucket_not_found"
	}
	message := strings.ToLower(err.Error())
	if strings.Contains(message, "credential") || strings.Contains(message, "access key") || strings.Contains(message, "accesskey") {
		return "credentials"
	}
	if strings.Contains(message, "invalid bucket") || strings.Contains(message, "invalid endpoint") {
		return "invalid_config"
	}
	return "network"
}

func storageErrorCode(err error) string {
	var apiError smithy.APIError
	if errors.As(err, &apiError) && strings.TrimSpace(apiError.ErrorCode()) != "" {
		return strings.TrimSpace(apiError.ErrorCode())
	}
	var serviceError interface{ ErrorCode() string }
	if errors.As(err, &serviceError) && strings.TrimSpace(serviceError.ErrorCode()) != "" {
		return strings.TrimSpace(serviceError.ErrorCode())
	}
	return ""
}

func classifyProviderErrorCode(code string) string {
	switch strings.ToLower(strings.TrimSpace(code)) {
	case "invalidaccesskeyid", "signaturedoesnotmatch", "invalidtoken", "expiredtoken", "invalidsecuritytoken", "incompletesignature":
		return "credentials"
	case "nosuchbucket":
		return "bucket_not_found"
	case "accessdenied", "allaccessdisabled":
		return "forbidden"
	case "invalidrequest", "authorizationheadermalformed", "malformedxml":
		return "incompatible_endpoint"
	case "invalidbucketname", "invalidargument":
		return "invalid_config"
	default:
		return ""
	}
}

// probeErrorDetail returns a short, secret-free diagnostic token (provider error
// code or transport reason) so operators can tell connection refused, TLS
// mismatch, DNS lookup failure and specific S3/OSS error codes apart.
func probeErrorDetail(err error) string {
	if err == nil {
		return ""
	}
	if code := storageErrorCode(err); code != "" {
		return code
	}
	message := strings.ToLower(err.Error())
	switch {
	case strings.Contains(message, "connection refused"):
		return "connection refused"
	case strings.Contains(message, "no such host"):
		return "DNS lookup failed (no such host)"
	case strings.Contains(message, "http response to https client"):
		return "TLS handshake failed (server gave HTTP response to HTTPS client)"
	case strings.Contains(message, "tls:") || strings.Contains(message, "x509:"):
		return "TLS handshake failed"
	case strings.Contains(message, "i/o timeout") || strings.Contains(message, "context deadline exceeded"):
		return "timeout"
	case strings.Contains(message, "network is unreachable") || strings.Contains(message, "no route to host"):
		return "network unreachable"
	default:
		return ""
	}
}

func (storage *OSSStorage) Put(ctx context.Context, key, contentType string, body []byte) error {
	_, err := storage.probeClient.PutObject(ctx, &oss.PutObjectRequest{
		Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key), Body: bytes.NewReader(body),
		ContentLength: oss.Ptr(int64(len(body))), ContentType: &contentType,
	})
	if err != nil {
		return fmt.Errorf("put OSS object: %w", err)
	}
	return nil
}

func (storage *OSSStorage) Delete(ctx context.Context, key string) error {
	_, err := storage.client.DeleteObject(ctx, &oss.DeleteObjectRequest{Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key)})
	if err != nil {
		return fmt.Errorf("delete OSS object: %w", err)
	}
	return nil
}

func (storage *OSSStorage) Read(ctx context.Context, key string, maximum int64) ([]byte, error) {
	if maximum <= 0 || maximum > MaxMapBytes {
		return nil, ErrObjectMismatch
	}
	result, err := storage.client.GetObject(ctx, &oss.GetObjectRequest{Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key)})
	if err != nil {
		return nil, fmt.Errorf("get OSS object: %w", err)
	}
	defer func() { _ = result.Body.Close() }()
	if result.ContentLength > maximum {
		return nil, &ResolveError{Code: FailureResourceLimit, Err: errors.New("source map is too large")}
	}
	contents, err := io.ReadAll(io.LimitReader(result.Body, maximum+1))
	if err != nil {
		return nil, fmt.Errorf("read OSS object: %w", err)
	}
	if int64(len(contents)) > maximum {
		return nil, &ResolveError{Code: FailureResourceLimit, Err: errors.New("source map is too large")}
	}
	return contents, nil
}

func (storage *OSSStorage) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	result, err := storage.probeClient.GetObject(ctx, &oss.GetObjectRequest{Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key)})
	if err != nil {
		return nil, fmt.Errorf("get OSS object: %w", err)
	}
	return result.Body, nil
}

func (storage *OSSStorage) CreateMultipartUpload(ctx context.Context, key, contentType string) (string, error) {
	result, err := storage.probeClient.InitiateMultipartUpload(ctx, &oss.InitiateMultipartUploadRequest{
		Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key), ContentType: oss.Ptr(contentType),
	})
	if err != nil {
		return "", fmt.Errorf("initiate OSS multipart upload: %w", err)
	}
	if oss.ToString(result.UploadId) == "" {
		return "", errors.New("initiate OSS multipart upload: empty upload id")
	}
	return oss.ToString(result.UploadId), nil
}

func (storage *OSSStorage) UploadPart(ctx context.Context, key, uploadID string, part int, body []byte) (string, error) {
	result, err := storage.probeClient.UploadPart(ctx, &oss.UploadPartRequest{
		Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key), UploadId: oss.Ptr(uploadID),
		PartNumber: int32(part), Body: bytes.NewReader(body), ContentLength: oss.Ptr(int64(len(body))),
	})
	if err != nil {
		return "", fmt.Errorf("upload OSS part %d: %w", part, err)
	}
	return oss.ToString(result.ETag), nil
}

func (storage *OSSStorage) CompleteMultipartUpload(ctx context.Context, key, uploadID string, parts []UploadedPart) error {
	completed := make([]oss.UploadPart, 0, len(parts))
	for _, part := range parts {
		completed = append(completed, oss.UploadPart{PartNumber: int32(part.Number), ETag: oss.Ptr(part.ETag)})
	}
	_, err := storage.probeClient.CompleteMultipartUpload(ctx, &oss.CompleteMultipartUploadRequest{
		Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key), UploadId: oss.Ptr(uploadID),
		CompleteMultipartUpload: &oss.CompleteMultipartUpload{Parts: completed},
	})
	if err != nil {
		return fmt.Errorf("complete OSS multipart upload: %w", err)
	}
	return nil
}

func (storage *OSSStorage) AbortMultipartUpload(ctx context.Context, key, uploadID string) error {
	_, err := storage.probeClient.AbortMultipartUpload(ctx, &oss.AbortMultipartUploadRequest{
		Bucket: oss.Ptr(storage.bucket), Key: oss.Ptr(key), UploadId: oss.Ptr(uploadID),
	})
	if err != nil {
		return fmt.Errorf("abort OSS multipart upload: %w", err)
	}
	return nil
}
