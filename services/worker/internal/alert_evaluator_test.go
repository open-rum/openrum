package internal

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"openrum/internal/metadata"
)

type fixtureRules struct{ rules []metadata.AlertRule }

func (fixture fixtureRules) ListEnabled(context.Context) ([]metadata.AlertRule, error) {
	return fixture.rules, nil
}

type fixtureMetric struct{ value float64 }

func (fixture fixtureMetric) Read(context.Context, metadata.AlertRule, AlertWindow) (float64, error) {
	return fixture.value, nil
}

type fixtureHistory struct {
	mutex   sync.Mutex
	windows map[string]bool
}

func (fixture *fixtureHistory) Record(_ context.Context, _ metadata.AlertRule, evaluation AlertEvaluation) (bool, error) {
	fixture.mutex.Lock()
	defer fixture.mutex.Unlock()
	key := evaluation.RuleID.String() + evaluation.Window.StartedAt.String()
	if fixture.windows[key] {
		return false, nil
	}
	fixture.windows[key] = true
	return evaluation.Status == "breached", nil
}

func (*fixtureHistory) MarkNotified(context.Context, uuid.UUID, AlertWindow, time.Time) error {
	return nil
}

type fixtureDispatcher struct{ count atomic.Int32 }

func (fixture *fixtureDispatcher) Dispatch(context.Context, metadata.AlertRule, AlertWindow, float64) error {
	fixture.count.Add(1)
	return nil
}

type sharedLeader struct{ held atomic.Bool }

func (leader *sharedLeader) TryAcquire(context.Context) (AlertLeaderLease, bool, error) {
	if !leader.held.CompareAndSwap(false, true) {
		return nil, false, nil
	}
	return fixtureLease{close: func() { leader.held.Store(false) }}, true, nil
}

type fixtureLease struct{ close func() }

func (fixture fixtureLease) Close() error { fixture.close(); return nil }

func TestTwoAlertSchedulersProduceOneNotificationPerFixedWindow(t *testing.T) {
	rule := metadata.AlertRule{ID: uuid.New(), Comparator: "gte", Threshold: 10, WindowMinutes: 5, CooldownMinutes: 30}
	history := &fixtureHistory{windows: map[string]bool{}}
	dispatcher := &fixtureDispatcher{}
	now := time.Date(2026, 9, 3, 8, 7, 31, 0, time.UTC)
	shared := &sharedLeader{}
	makeScheduler := func() *AlertScheduler {
		evaluator := NewAlertEvaluator(fixtureRules{rules: []metadata.AlertRule{rule}}, fixtureMetric{value: 12}, history, dispatcher)
		evaluator.now = func() time.Time { return now }
		return NewAlertScheduler(shared, evaluator)
	}
	schedulers := []*AlertScheduler{makeScheduler(), makeScheduler()}
	var wait sync.WaitGroup
	for _, scheduler := range schedulers {
		wait.Add(1)
		go func() { defer wait.Done(); _ = scheduler.Tick(context.Background()) }()
	}
	wait.Wait()
	if got := dispatcher.count.Load(); got != 1 {
		t.Fatalf("notifications=%d", got)
	}
	window := fixedAlertWindow(now, 5*time.Minute)
	if !window.StartedAt.Equal(time.Date(2026, 9, 3, 8, 0, 0, 0, time.UTC)) || !window.EndedAt.Equal(time.Date(2026, 9, 3, 8, 5, 0, 0, time.UTC)) {
		t.Fatalf("window=%+v", window)
	}
}

func TestAlertComparatorBoundaries(t *testing.T) {
	for _, test := range []struct {
		comparator string
		value      float64
		breached   bool
	}{
		{"gte", 10, true}, {"gt", 10, false}, {"gt", 11, true},
		{"lt", 9, true}, {"lt", 10, false}, {"lte", 10, true}, {"lte", 11, false},
		{"lt", math.NaN(), false}, {"lte", math.Inf(-1), false},
		{"unknown", 11, false},
	} {
		if got := alertBreached(test.comparator, test.value, 10); got != test.breached {
			t.Errorf("%v %s 10 = %v, want %v", test.value, test.comparator, got, test.breached)
		}
	}
}

func TestAlertRollupsRequireUsableSamples(t *testing.T) {
	for _, test := range []struct {
		metric  metadata.AlertMetric
		minimum float64
	}{
		{metadata.AlertINPP75, 1}, {metadata.AlertCLSP75, 1},
		{metadata.AlertTTFBP75, 1}, {metadata.AlertFCPP75, 1},
		{metadata.AlertAPI4xxRate, 1}, {metadata.AlertAPIDurationP95, 1},
		{metadata.AlertResourceCacheHitRate, 20}, {metadata.AlertResourceP95, 20},
		{metadata.AlertResourceFailureRate, 20}, {metadata.AlertPageViewCount, 0},
	} {
		t.Run(string(test.metric), func(t *testing.T) {
			query, err := alertMetricQuery(metadata.AlertRule{Metric: test.metric, ResourceSampleRate: 0.1})
			if err != nil {
				t.Fatal(err)
			}
			for _, invalid := range []sql.NullFloat64{
				{}, {Valid: true, Float64: math.NaN()}, {Valid: true, Float64: math.Inf(1)},
			} {
				if _, err := query.result(invalid, test.minimum); !errors.Is(err, ErrInsufficientAlertSamples) {
					t.Fatalf("accepted invalid value %+v: %v", invalid, err)
				}
			}
			zero := sql.NullFloat64{Valid: true}
			if test.minimum > 0 {
				if _, err := query.result(zero, test.minimum-1); !errors.Is(err, ErrInsufficientAlertSamples) {
					t.Fatalf("accepted fewer than %.0f samples: %v", test.minimum, err)
				}
			}
			value, err := query.result(zero, test.minimum)
			if err != nil || !alertBreached("lt", value, 10) {
				t.Fatalf("an observed zero at minimum samples must be comparable: %v, %v", value, err)
			}
		})
	}
}

type insufficientMetric struct{}

func (insufficientMetric) Read(context.Context, metadata.AlertRule, AlertWindow) (float64, error) {
	return 0, ErrInsufficientAlertSamples
}

type recordingHistory struct{ evaluations []AlertEvaluation }

func (history *recordingHistory) Record(_ context.Context, _ metadata.AlertRule, evaluation AlertEvaluation) (bool, error) {
	history.evaluations = append(history.evaluations, evaluation)
	return evaluation.Status == "breached", nil
}

func (*recordingHistory) MarkNotified(context.Context, uuid.UUID, AlertWindow, time.Time) error {
	return nil
}

type unavailableAlertIssueStates struct{ err error }

func (states unavailableAlertIssueStates) ListIgnoredFingerprints(context.Context, uuid.UUID) (map[string]struct{}, error) {
	return nil, states.err
}

func TestIssueStateReadFailureIsRecordedAndReturned(t *testing.T) {
	stateErr := errors.New("issue states unavailable")
	rules := fixtureRules{rules: []metadata.AlertRule{
		{ID: uuid.New(), ProjectID: uuid.New(), Metric: metadata.AlertErrorCount, Comparator: "gte", WindowMinutes: 5},
		{ID: uuid.New(), ProjectID: uuid.New(), Metric: metadata.AlertErrorRate, Comparator: "gte", WindowMinutes: 5},
	}}
	history := &recordingHistory{}
	dispatcher := &fixtureDispatcher{}
	metrics := NewClickHouseAlertMetrics(nil, unavailableAlertIssueStates{stateErr})
	evaluator := NewAlertEvaluator(rules, metrics, history, dispatcher)
	if err := evaluator.Evaluate(t.Context()); !errors.Is(err, stateErr) {
		t.Fatalf("Evaluate error = %v, want %v", err, stateErr)
	}
	if len(history.evaluations) != len(rules.rules) || dispatcher.count.Load() != 0 {
		t.Fatalf("evaluations=%+v dispatched=%d", history.evaluations, dispatcher.count.Load())
	}
	for _, evaluation := range history.evaluations {
		if evaluation.Status != "failed" || evaluation.ErrorCode != "metric_unavailable" || evaluation.Value != nil {
			t.Errorf("expected a recorded metric failure, got %+v", evaluation)
		}
	}
}

type fixtureWindowMetrics map[time.Time]float64

func (metrics fixtureWindowMetrics) Read(_ context.Context, _ metadata.AlertRule, window AlertWindow) (float64, error) {
	return metrics[window.EndedAt], nil
}

func TestLowerBoundAlertsWaitTwoMinutesForTheClosedWindow(t *testing.T) {
	closed := time.Date(2026, 9, 3, 8, 5, 0, 0, time.UTC)
	previous := closed.Add(-5 * time.Minute)
	for _, comparator := range []string{"lt", "lte"} {
		t.Run(comparator, func(t *testing.T) {
			rule := metadata.AlertRule{ID: uuid.New(), Metric: metadata.AlertPageViewCount, Comparator: comparator, Threshold: 10, WindowMinutes: 5}
			history := &recordingHistory{}
			dispatcher := &fixtureDispatcher{}
			evaluator := NewAlertEvaluator(fixtureRules{rules: []metadata.AlertRule{rule}},
				fixtureWindowMetrics{previous: 20, closed: 0}, history, dispatcher)
			now := closed.Add(2*time.Minute - time.Second)
			evaluator.now = func() time.Time { return now }

			if err := evaluator.Evaluate(t.Context()); err != nil {
				t.Fatal(err)
			}
			if len(history.evaluations) != 1 {
				t.Fatalf("before grace expired: evaluations=%+v", history.evaluations)
			}
			early := history.evaluations[0]
			if early.Window.EndedAt != previous || early.Status != "ok" || dispatcher.count.Load() != 0 {
				t.Fatalf("before grace expired: evaluation=%+v, sent=%d", early, dispatcher.count.Load())
			}

			now = closed.Add(2 * time.Minute)
			if err := evaluator.Evaluate(t.Context()); err != nil {
				t.Fatal(err)
			}
			if len(history.evaluations) != 2 {
				t.Fatalf("after grace expired: evaluations=%+v", history.evaluations)
			}
			mature := history.evaluations[1]
			if mature.Window.StartedAt != previous || mature.Window.EndedAt != closed ||
				mature.Status != "breached" || mature.Value == nil || *mature.Value != 0 || dispatcher.count.Load() != 1 {
				t.Fatalf("after grace expired: evaluation=%+v, sent=%d", mature, dispatcher.count.Load())
			}
		})
	}
}

func TestUpperBoundAlertsEvaluateTheWindowAsSoonAsItCloses(t *testing.T) {
	closed := time.Date(2026, 9, 3, 8, 5, 0, 0, time.UTC)
	for _, comparator := range []string{"gt", "gte"} {
		t.Run(comparator, func(t *testing.T) {
			rule := metadata.AlertRule{ID: uuid.New(), Comparator: comparator, Threshold: 10, WindowMinutes: 5}
			history := &recordingHistory{}
			dispatcher := &fixtureDispatcher{}
			evaluator := NewAlertEvaluator(fixtureRules{rules: []metadata.AlertRule{rule}},
				fixtureWindowMetrics{closed: 11}, history, dispatcher)
			evaluator.now = func() time.Time { return closed }
			if err := evaluator.Evaluate(t.Context()); err != nil {
				t.Fatal(err)
			}
			if len(history.evaluations) != 1 {
				t.Fatalf("immediately after window close: evaluations=%+v", history.evaluations)
			}
			if evaluation := history.evaluations[0]; evaluation.Window.EndedAt != closed || evaluation.Status != "breached" || dispatcher.count.Load() != 1 {
				t.Fatalf("immediately after window close: evaluation=%+v, sent=%d", evaluation, dispatcher.count.Load())
			}
		})
	}
}

// A window too thin to judge is recorded as ok without a value, never as a
// failure or a breach, so a quiet site neither alerts nor shows as broken.
func TestAnInsufficientWindowIsRecordedOkWithoutAValue(t *testing.T) {
	rule := metadata.AlertRule{ID: uuid.New(), Metric: metadata.AlertResourceFailureRate, Comparator: "gte", WindowMinutes: 5}
	history := &recordingHistory{}
	dispatcher := &fixtureDispatcher{}
	evaluator := NewAlertEvaluator(fixtureRules{rules: []metadata.AlertRule{rule}}, insufficientMetric{}, history, dispatcher)
	if err := evaluator.Evaluate(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(history.evaluations) != 1 || history.evaluations[0].Status != "ok" || history.evaluations[0].Value != nil ||
		history.evaluations[0].ErrorCode != "insufficient_samples" || dispatcher.count.Load() != 0 {
		t.Fatalf("evaluations=%+v dispatched=%d", history.evaluations, dispatcher.count.Load())
	}
}
