package consumerservice

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/capture"
	"openrum/internal/config"
	"openrum/internal/filter"
	"openrum/internal/metadata"
	"openrum/internal/processing"
)

// gatedLoad counts repository loads and holds each one until released, so a
// test can line every worker up on the same expired entry.
type gatedLoad struct {
	calls   atomic.Int32
	started chan struct{}
	release chan struct{}
}

func newGatedLoad() *gatedLoad {
	return &gatedLoad{started: make(chan struct{}, 64), release: make(chan struct{})}
}

func (load *gatedLoad) wait() {
	load.calls.Add(1)
	load.started <- struct{}{}
	<-load.release
}

type gatedFilterRepository struct{ *gatedLoad }

func (repository gatedFilterRepository) Get(context.Context, uuid.UUID) (filter.Settings, error) {
	repository.wait()
	return filter.Settings{}, nil
}

type gatedProcessingRepository struct{ *gatedLoad }

func (repository gatedProcessingRepository) Get(context.Context, uuid.UUID) (processing.Settings, error) {
	repository.wait()
	return processing.Settings{}, nil
}

type gatedCaptureRepository struct{ *gatedLoad }

func (repository gatedCaptureRepository) Get(context.Context, uuid.UUID) (capture.Settings, error) {
	repository.wait()
	return capture.Settings{}, nil
}

type gatedRetentionRepository struct{ *gatedLoad }

func (repository gatedRetentionRepository) GetRetentionPolicy(context.Context, uuid.UUID, []config.SystemSettingDefinition) (metadata.ProjectRetentionPolicy, error) {
	repository.wait()
	return metadata.ProjectRetentionPolicy{RawDays: 14, AggregateDays: 90}, nil
}

// When a cached entry expires every worker misses it at once; only one of them
// may reach PostgreSQL and the others must share its answer.
func TestSettingsCachesLoadAnExpiredEntryOnce(t *testing.T) {
	for _, test := range []struct {
		name string
		get  func(*gatedLoad) func(context.Context, uuid.UUID) error
	}{
		{"filters", func(load *gatedLoad) func(context.Context, uuid.UUID) error {
			provider := NewCachedFilterSettingsProvider(gatedFilterRepository{load}, time.Minute)
			return func(ctx context.Context, id uuid.UUID) error { _, err := provider.Get(ctx, id); return err }
		}},
		{"processing", func(load *gatedLoad) func(context.Context, uuid.UUID) error {
			provider := NewCachedProcessingSettingsProvider(gatedProcessingRepository{load}, time.Minute)
			return func(ctx context.Context, id uuid.UUID) error { _, err := provider.Get(ctx, id); return err }
		}},
		{"capture", func(load *gatedLoad) func(context.Context, uuid.UUID) error {
			provider := NewCachedAPICaptureSettingsProvider(gatedCaptureRepository{load}, time.Minute)
			return func(ctx context.Context, id uuid.UUID) error { _, err := provider.Get(ctx, id); return err }
		}},
		{"retention", func(load *gatedLoad) func(context.Context, uuid.UUID) error {
			provider := NewCachedRetentionPolicyProvider(gatedRetentionRepository{load}, nil, time.Minute)
			return func(ctx context.Context, id uuid.UUID) error { _, err := provider.Get(ctx, id); return err }
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			load := newGatedLoad()
			get := test.get(load)
			projectID := uuid.New()
			var callers sync.WaitGroup
			errs := make(chan error, 12)
			for range 12 {
				callers.Add(1)
				go func() {
					defer callers.Done()
					errs <- get(context.Background(), projectID)
				}()
			}
			<-load.started
			// Give the other callers time to queue behind the first load.
			time.Sleep(20 * time.Millisecond)
			close(load.release)
			callers.Wait()
			close(errs)
			for err := range errs {
				if err != nil {
					t.Fatal(err)
				}
			}
			if calls := load.calls.Load(); calls != 1 {
				t.Fatalf("repository loads=%d, want 1", calls)
			}
		})
	}
}
