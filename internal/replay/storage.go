package replay

import (
	"context"
	"io"
)

// ObjectStore is the minimal object storage contract Session Replay needs.
// *sourcemap.SwitchableStorage implements it directly so Source Maps, Avatars,
// and Session Replays share one hot-switchable OSS/S3 client per process.
type ObjectStore interface {
	Available() bool
	Put(ctx context.Context, key, contentType string, body []byte) error
	Open(ctx context.Context, key string) (io.ReadCloser, error)
	Delete(ctx context.Context, key string) error
	DeleteAllowed() bool
}
