package handlers

import (
	"context"
	"errors"
	"fmt"
	"runtime/debug"
	"sync"
	"time"

	"github.com/google/uuid"
)

const (
	rawReportLimit        = 4
	rawReportProjectLimit = 2
	rawReportQueueLimit   = 8
	rawReportQueueTimeout = time.Second
)

var errReportBusy = errors.New("report queue busy")

// One gate per API process. Share only in-flight reads, after project authorization.
// A caller leaving must neither cancel other readers nor leave abandoned SQL running.
type reportGate struct {
	mu               sync.Mutex
	calls            map[string]*reportCall
	running, waiting int
	projects         map[uuid.UUID]int
	changed          chan struct{}
}

type reportCall struct {
	readers int
	cancel  context.CancelFunc
	done    chan struct{}
	data    any
	err     error
}

func (g *reportGate) do(ctx context.Context, key string, project uuid.UUID, raw bool, run func(context.Context) (any, error)) (any, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	g.mu.Lock()
	if g.calls == nil {
		g.calls = make(map[string]*reportCall)
		g.projects = make(map[uuid.UUID]int)
	}
	c := g.calls[key]
	if c == nil {
		shared, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		c = &reportCall{done: make(chan struct{}), cancel: cancel}
		g.calls[key] = c
		go func() {
			defer cancel()
			defer func() {
				// This worker runs outside net/http's request recovery.
				if recover() != nil {
					c.err = fmt.Errorf("report query panicked: %s", debug.Stack())
				}
				g.mu.Lock()
				if g.calls[key] == c {
					delete(g.calls, key)
				}
				close(c.done)
				g.mu.Unlock()
			}()
			if raw {
				if c.err = g.acquire(shared, project); c.err != nil {
					return
				}
				defer g.release(project)
			}
			c.data, c.err = run(shared)
			if shared.Err() != nil {
				c.err = shared.Err()
			}
		}()
	}
	c.readers++
	g.mu.Unlock()
	select {
	case <-c.done:
		return c.data, c.err
	case <-ctx.Done():
		g.mu.Lock()
		c.readers--
		if c.readers == 0 && g.calls[key] == c {
			delete(g.calls, key)
			c.cancel()
		}
		g.mu.Unlock()
		return nil, ctx.Err()
	}
}

// Allow a short burst (e.g. six pinned cards) without building an unbounded
// backlog. Waiting for a project slot never reserves a global execution slot.
func (g *reportGate) acquire(ctx context.Context, project uuid.UUID) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	full := func() bool { return g.running >= rawReportLimit || g.projects[project] >= rawReportProjectLimit }
	if full() {
		if g.waiting >= rawReportQueueLimit {
			return errReportBusy
		}
		g.waiting++
		defer func() { g.waiting-- }()
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeoutCause(ctx, rawReportQueueTimeout, errReportBusy)
		defer cancel()
		for full() && ctx.Err() == nil {
			if g.changed == nil {
				g.changed = make(chan struct{})
			}
			changed := g.changed
			g.mu.Unlock()
			select {
			case <-ctx.Done():
			case <-changed:
			}
			g.mu.Lock()
		}
	}
	if err := context.Cause(ctx); err != nil {
		return err
	}
	g.running++
	g.projects[project]++
	return nil
}

func (g *reportGate) release(project uuid.UUID) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.running--
	g.projects[project]--
	if g.projects[project] == 0 {
		delete(g.projects, project)
	}
	if g.changed != nil {
		close(g.changed)
		g.changed = nil
	}
}
