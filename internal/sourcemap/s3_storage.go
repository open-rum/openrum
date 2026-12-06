package sourcemap

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	awscredentials "github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	s3types "github.com/aws/aws-sdk-go-v2/service/s3/types"
)

type s3ObjectClient interface {
	PutObject(context.Context, *s3.PutObjectInput, ...func(*s3.Options)) (*s3.PutObjectOutput, error)
	GetObject(context.Context, *s3.GetObjectInput, ...func(*s3.Options)) (*s3.GetObjectOutput, error)
	DeleteObject(context.Context, *s3.DeleteObjectInput, ...func(*s3.Options)) (*s3.DeleteObjectOutput, error)
	CreateMultipartUpload(context.Context, *s3.CreateMultipartUploadInput, ...func(*s3.Options)) (*s3.CreateMultipartUploadOutput, error)
	UploadPart(context.Context, *s3.UploadPartInput, ...func(*s3.Options)) (*s3.UploadPartOutput, error)
	CompleteMultipartUpload(context.Context, *s3.CompleteMultipartUploadInput, ...func(*s3.Options)) (*s3.CompleteMultipartUploadOutput, error)
	AbortMultipartUpload(context.Context, *s3.AbortMultipartUploadInput, ...func(*s3.Options)) (*s3.AbortMultipartUploadOutput, error)
}

type S3Storage struct {
	client s3ObjectClient
	bucket string
}

func NewS3Storage(ctx context.Context, region, endpoint, bucket string, forcePathStyle bool) (*S3Storage, error) {
	return newS3Storage(ctx, region, endpoint, bucket, forcePathStyle, "", "")
}

func NewS3StorageWithCredentials(ctx context.Context, region, endpoint, bucket string, forcePathStyle bool, accessKeyID, secretAccessKey string) (*S3Storage, error) {
	return newS3Storage(ctx, region, endpoint, bucket, forcePathStyle, accessKeyID, secretAccessKey)
}

func newS3Storage(ctx context.Context, region, endpoint, bucket string, forcePathStyle bool, accessKeyID, secretAccessKey string) (*S3Storage, error) {
	region, endpoint, bucket = strings.TrimSpace(region), strings.TrimSpace(endpoint), strings.TrimSpace(bucket)
	if region == "" || bucket == "" {
		return nil, ErrInvalidStorage
	}
	// Checksums only where the API requires them: the SDK default adds CRC32 trailers to
	// every Put and part, which some S3-compatible stores (older MinIO, R2 for
	// full-object multipart checksums) reject. Completion is verified by SHA-256 instead.
	options := []func(*awsconfig.LoadOptions) error{
		awsconfig.WithRegion(region),
		awsconfig.WithRequestChecksumCalculation(aws.RequestChecksumCalculationWhenRequired),
		awsconfig.WithResponseChecksumValidation(aws.ResponseChecksumValidationWhenRequired),
	}
	if accessKeyID != "" && secretAccessKey != "" {
		options = append(options, awsconfig.WithCredentialsProvider(awscredentials.NewStaticCredentialsProvider(accessKeyID, secretAccessKey, "")))
	}
	configuration, err := awsconfig.LoadDefaultConfig(ctx, options...)
	if err != nil {
		return nil, fmt.Errorf("load S3 configuration: %w", err)
	}
	client := s3.NewFromConfig(configuration, func(options *s3.Options) {
		options.UsePathStyle = forcePathStyle
		if endpoint != "" {
			options.BaseEndpoint = aws.String(endpoint)
		}
	})
	return &S3Storage{client: client, bucket: bucket}, nil
}

func (storage *S3Storage) Probe(ctx context.Context) (result StorageProbeResult) {
	startedAt := time.Now().UTC()
	result = StorageProbeResult{StartedAt: startedAt, Steps: make([]StorageProbeStep, 0, 3)}
	defer func() { result.DurationMS = time.Since(startedAt).Milliseconds() }()
	if storage == nil || storage.client == nil || strings.TrimSpace(storage.bucket) == "" {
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
	_, writeErr := storage.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket: aws.String(storage.bucket), Key: aws.String(key), Body: bytes.NewReader(body),
		ContentLength: aws.Int64(int64(len(body))), ContentType: &contentType, IfNoneMatch: aws.String("*"),
	})
	result.Steps = append(result.Steps, probeStep(ctx, "write", writeErr, stepStarted))
	if writeErr != nil {
		result.ErrorCode = classifyS3ProbeError(ctx, writeErr)
		result.Detail = probeErrorDetail(writeErr)
		if !shouldSkipProbeCleanup(result.ErrorCode) {
			result.Steps = append(result.Steps, storage.cleanupProbeObject(ctx, key))
		}
		return result
	}

	stepStarted = time.Now()
	readResult, readErr := storage.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(storage.bucket), Key: aws.String(key)})
	if readErr == nil {
		contents, err := io.ReadAll(io.LimitReader(readResult.Body, int64(len(body)+1)))
		_ = readResult.Body.Close()
		readErr = err
		if readErr == nil && !bytes.Equal(contents, body) {
			readErr = ErrObjectMismatch
		}
	}
	result.Steps = append(result.Steps, probeStep(ctx, "read", readErr, stepStarted))
	cleanup := storage.cleanupProbeObject(ctx, key)
	result.Steps = append(result.Steps, cleanup)
	if readErr != nil {
		result.ErrorCode = classifyS3ProbeError(ctx, readErr)
		result.Detail = probeErrorDetail(readErr)
		return result
	}
	finishProbe(&result, cleanup)
	probeMultipart(ctx, &result, key+".multipart", storage.CreateMultipartUpload, storage.AbortMultipartUpload)
	return result
}

func (storage *S3Storage) cleanupProbeObject(parent context.Context, key string) StorageProbeStep {
	// The delete must still run when the probe itself was cancelled or timed out.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), 5*time.Second)
	defer cancel()
	started := time.Now()
	_, err := storage.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: aws.String(storage.bucket), Key: aws.String(key)})
	return probeStep(ctx, "delete", err, started)
}

func classifyS3ProbeError(ctx context.Context, err error) string {
	return classifyStorageProbeError(ctx, err)
}

func (storage *S3Storage) Put(ctx context.Context, key, contentType string, body []byte) error {
	_, err := storage.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket: aws.String(storage.bucket), Key: aws.String(key), Body: bytes.NewReader(body),
		ContentLength: aws.Int64(int64(len(body))), ContentType: &contentType,
	})
	if err != nil {
		return fmt.Errorf("put S3 object: %w", err)
	}
	return nil
}

func (storage *S3Storage) Delete(ctx context.Context, key string) error {
	_, err := storage.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: aws.String(storage.bucket), Key: aws.String(key)})
	if err != nil {
		return fmt.Errorf("delete S3 object: %w", err)
	}
	return nil
}

func (storage *S3Storage) Read(ctx context.Context, key string, maximum int64) ([]byte, error) {
	if maximum <= 0 || maximum > MaxMapBytes {
		return nil, ErrObjectMismatch
	}
	result, err := storage.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(storage.bucket), Key: aws.String(key)})
	if err != nil {
		return nil, fmt.Errorf("get S3 object: %w", err)
	}
	defer func() { _ = result.Body.Close() }()
	if aws.ToInt64(result.ContentLength) > maximum {
		return nil, &ResolveError{Code: FailureResourceLimit, Err: errors.New("source map is too large")}
	}
	contents, err := io.ReadAll(io.LimitReader(result.Body, maximum+1))
	if err != nil {
		return nil, fmt.Errorf("read S3 object: %w", err)
	}
	if int64(len(contents)) > maximum {
		return nil, &ResolveError{Code: FailureResourceLimit, Err: errors.New("source map is too large")}
	}
	return contents, nil
}

func (storage *S3Storage) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	result, err := storage.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(storage.bucket), Key: aws.String(key)})
	if err != nil {
		return nil, fmt.Errorf("get S3 object: %w", err)
	}
	return result.Body, nil
}

func (storage *S3Storage) CreateMultipartUpload(ctx context.Context, key, contentType string) (string, error) {
	result, err := storage.client.CreateMultipartUpload(ctx, &s3.CreateMultipartUploadInput{
		Bucket: aws.String(storage.bucket), Key: aws.String(key), ContentType: aws.String(contentType),
	})
	if err != nil {
		return "", fmt.Errorf("create S3 multipart upload: %w", err)
	}
	if aws.ToString(result.UploadId) == "" {
		return "", errors.New("create S3 multipart upload: empty upload id")
	}
	return aws.ToString(result.UploadId), nil
}

func (storage *S3Storage) UploadPart(ctx context.Context, key, uploadID string, part int, body []byte) (string, error) {
	result, err := storage.client.UploadPart(ctx, &s3.UploadPartInput{
		Bucket: aws.String(storage.bucket), Key: aws.String(key), UploadId: aws.String(uploadID),
		PartNumber: aws.Int32(int32(part)), Body: bytes.NewReader(body), ContentLength: aws.Int64(int64(len(body))),
	})
	if err != nil {
		return "", fmt.Errorf("upload S3 part %d: %w", part, err)
	}
	return aws.ToString(result.ETag), nil
}

func (storage *S3Storage) CompleteMultipartUpload(ctx context.Context, key, uploadID string, parts []UploadedPart) error {
	completed := make([]s3types.CompletedPart, 0, len(parts))
	for _, part := range parts {
		completed = append(completed, s3types.CompletedPart{PartNumber: aws.Int32(int32(part.Number)), ETag: aws.String(part.ETag)})
	}
	_, err := storage.client.CompleteMultipartUpload(ctx, &s3.CompleteMultipartUploadInput{
		Bucket: aws.String(storage.bucket), Key: aws.String(key), UploadId: aws.String(uploadID),
		MultipartUpload: &s3types.CompletedMultipartUpload{Parts: completed},
	})
	if err != nil {
		return fmt.Errorf("complete S3 multipart upload: %w", err)
	}
	return nil
}

func (storage *S3Storage) AbortMultipartUpload(ctx context.Context, key, uploadID string) error {
	_, err := storage.client.AbortMultipartUpload(ctx, &s3.AbortMultipartUploadInput{
		Bucket: aws.String(storage.bucket), Key: aws.String(key), UploadId: aws.String(uploadID),
	})
	if err != nil {
		return fmt.Errorf("abort S3 multipart upload: %w", err)
	}
	return nil
}
