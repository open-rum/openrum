package internal

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"

	"openrum/internal/metadata"
)

type AlertWindow struct {
	StartedAt time.Time
	EndedAt   time.Time
}

type AlertEvaluation struct {
	RuleID    uuid.UUID
	Window    AlertWindow
	Value     *float64
	Status    string
	ErrorCode string
}

type AlertRuleSource interface {
	ListEnabled(context.Context) ([]metadata.AlertRule, error)
}

// ErrInsufficientAlertSamples means a window cannot provide a usable metric.
// The window is recorded as ok without a value and never fires.
var ErrInsufficientAlertSamples = errors.New("too few samples to evaluate the alert")

type AlertMetricReader interface {
	Read(context.Context, metadata.AlertRule, AlertWindow) (float64, error)
}

type AlertEvaluationStore interface {
	Record(context.Context, metadata.AlertRule, AlertEvaluation) (bool, error)
	MarkNotified(context.Context, uuid.UUID, AlertWindow, time.Time) error
}

type AlertDispatcher interface {
	Dispatch(context.Context, metadata.AlertRule, AlertWindow, float64) error
}

type AlertEvaluator struct {
	rules      AlertRuleSource
	metrics    AlertMetricReader
	history    AlertEvaluationStore
	dispatcher AlertDispatcher
	now        func() time.Time
}

func NewAlertEvaluator(rules AlertRuleSource, metrics AlertMetricReader, history AlertEvaluationStore, dispatcher AlertDispatcher) *AlertEvaluator {
	return &AlertEvaluator{rules: rules, metrics: metrics, history: history, dispatcher: dispatcher, now: time.Now}
}

// Lower-bound rules wait for late telemetry before treating a low reading as a breach.
const lowerBoundAlertGrace = 2 * time.Minute

func (evaluator *AlertEvaluator) Evaluate(ctx context.Context) error {
	rules, err := evaluator.rules.ListEnabled(ctx)
	if err != nil {
		return fmt.Errorf("list alert rules: %w", err)
	}
	var result error
	for _, rule := range rules {
		windowTime := evaluator.now().UTC()
		if rule.Comparator == "lt" || rule.Comparator == "lte" {
			windowTime = windowTime.Add(-lowerBoundAlertGrace)
		}
		window := fixedAlertWindow(windowTime, time.Duration(rule.WindowMinutes)*time.Minute)
		value, readErr := evaluator.metrics.Read(ctx, rule, window)
		if errors.Is(readErr, ErrInsufficientAlertSamples) || (readErr == nil && !finiteAlertValue(value)) {
			_, recordErr := evaluator.history.Record(ctx, rule, AlertEvaluation{RuleID: rule.ID, Window: window, Status: "ok", ErrorCode: "insufficient_samples"})
			result = errors.Join(result, recordErr)
			continue
		}
		if readErr != nil {
			code := "metric_unavailable"
			_, recordErr := evaluator.history.Record(ctx, rule, AlertEvaluation{RuleID: rule.ID, Window: window, Status: "failed", ErrorCode: code})
			result = errors.Join(result, readErr, recordErr)
			continue
		}
		status := "ok"
		if alertBreached(rule.Comparator, value, rule.Threshold) {
			status = "breached"
		}
		shouldNotify, recordErr := evaluator.history.Record(ctx, rule, AlertEvaluation{RuleID: rule.ID, Window: window, Value: &value, Status: status})
		if recordErr != nil {
			result = errors.Join(result, recordErr)
			continue
		}
		if !shouldNotify || evaluator.dispatcher == nil {
			continue
		}
		if err := evaluator.dispatcher.Dispatch(ctx, rule, window, value); err != nil {
			result = errors.Join(result, err)
			continue
		}
		result = errors.Join(result, evaluator.history.MarkNotified(ctx, rule.ID, window, evaluator.now().UTC()))
	}
	return result
}

func fixedAlertWindow(now time.Time, duration time.Duration) AlertWindow {
	if duration <= 0 {
		duration = 5 * time.Minute
	}
	endedAt := now.Truncate(duration)
	return AlertWindow{StartedAt: endedAt.Add(-duration), EndedAt: endedAt}
}

func alertBreached(comparator string, value, threshold float64) bool {
	if !finiteAlertValue(value) {
		return false
	}
	switch comparator {
	case "gt":
		return value > threshold
	case "gte":
		return value >= threshold
	case "lt":
		return value < threshold
	case "lte":
		return value <= threshold
	default:
		return false
	}
}

func finiteAlertValue(value float64) bool { return !math.IsNaN(value) && !math.IsInf(value, 0) }

type PostgresAlertStore struct{ database *sql.DB }

func NewPostgresAlertStore(database *sql.DB) *PostgresAlertStore {
	return &PostgresAlertStore{database: database}
}

func (store *PostgresAlertStore) ListEnabled(ctx context.Context) ([]metadata.AlertRule, error) {
	rows, err := store.database.QueryContext(ctx, `SELECT r.id,r.project_id,r.name,r.metric,r.comparator,r.threshold,
		r.window_minutes,r.cooldown_minutes,r.environment,r.resource_type,r.resource_host,p.resource_sample_rate,
		r.enabled,r.created_by,r.created_at,r.updated_at
		FROM alert_rules r JOIN projects p ON p.id=r.project_id WHERE r.enabled=true ORDER BY r.id`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	rules := make([]metadata.AlertRule, 0)
	for rows.Next() {
		var rule metadata.AlertRule
		if err := rows.Scan(&rule.ID, &rule.ProjectID, &rule.Name, &rule.Metric, &rule.Comparator,
			&rule.Threshold, &rule.WindowMinutes, &rule.CooldownMinutes, &rule.Environment, &rule.ResourceType,
			&rule.ResourceHost, &rule.ResourceSampleRate, &rule.Enabled, &rule.CreatedBy, &rule.CreatedAt,
			&rule.UpdatedAt); err != nil {
			return nil, err
		}
		rules = append(rules, rule)
	}
	return rules, rows.Err()
}

func (store *PostgresAlertStore) ListIgnoredFingerprints(ctx context.Context, projectID uuid.UUID) (map[string]struct{}, error) {
	rows, err := store.database.QueryContext(ctx, `SELECT fingerprint FROM issue_states WHERE project_id=$1 AND status=$2`,
		projectID, metadata.IssueStatusIgnored)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	ignored := make(map[string]struct{})
	for rows.Next() {
		var fingerprint string
		if err := rows.Scan(&fingerprint); err != nil {
			return nil, err
		}
		ignored[fingerprint] = struct{}{}
	}
	return ignored, rows.Err()
}

func (store *PostgresAlertStore) Record(ctx context.Context, rule metadata.AlertRule, evaluation AlertEvaluation) (bool, error) {
	transaction, err := store.database.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = transaction.Rollback() }()
	if _, err := transaction.ExecContext(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1::text,0))", rule.ID); err != nil {
		return false, err
	}
	// Each window has one record. A failed Issue metric can use a successful
	// reading on a later tick of the same window.
	var existingID uuid.UUID
	var existingStatus string
	var notified sql.NullTime
	err = transaction.QueryRowContext(ctx, `SELECT id, status, notified_at FROM alert_evaluations
		WHERE rule_id=$1 AND window_started_at=$2 AND window_ended_at=$3`, rule.ID, evaluation.Window.StartedAt,
		evaluation.Window.EndedAt).Scan(&existingID, &existingStatus, &notified)
	issueMetric := isIssueErrorMetric(rule.Metric)
	recovered := issueMetric && existingStatus == "failed" && evaluation.Status != "failed"
	if err == nil && !recovered {
		if existingStatus != "breached" || notified.Valid {
			return false, nil
		}
		// An Issue can be ignored between attempts. Retry only if the current
		// Issue State still leaves a breach.
		if issueMetric && evaluation.Status != "breached" {
			return false, nil
		}
		var attempts int
		if err := transaction.QueryRowContext(ctx, `SELECT coalesce(max(attempts), 0) FROM (
			SELECT count(*) AS attempts FROM alert_deliveries WHERE evaluation_id=$1 GROUP BY channel_id) per_channel`,
			existingID).Scan(&attempts); err != nil {
			return false, err
		}
		return attempts < maxDeliveryAttempts, nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	status := evaluation.Status
	if status == "breached" {
		var lastNotified sql.NullTime
		if err := transaction.QueryRowContext(ctx, "SELECT max(notified_at) FROM alert_evaluations WHERE rule_id=$1", rule.ID).Scan(&lastNotified); err != nil {
			return false, err
		}
		if lastNotified.Valid && evaluation.Window.EndedAt.Before(lastNotified.Time.Add(time.Duration(rule.CooldownMinutes)*time.Minute)) {
			status = "suppressed"
		}
	}
	if _, err := transaction.ExecContext(ctx, `INSERT INTO alert_evaluations
		(rule_id,window_started_at,window_ended_at,value,status,error_code) VALUES ($1,$2,$3,$4,$5,$6)
		ON CONFLICT (rule_id,window_started_at,window_ended_at) DO UPDATE
		SET value=EXCLUDED.value,status=EXCLUDED.status,error_code=EXCLUDED.error_code`,
		rule.ID, evaluation.Window.StartedAt, evaluation.Window.EndedAt, evaluation.Value, status, evaluation.ErrorCode); err != nil {
		return false, err
	}
	if err := transaction.Commit(); err != nil {
		return false, err
	}
	return status == "breached", nil
}

func (store *PostgresAlertStore) MarkNotified(ctx context.Context, ruleID uuid.UUID, window AlertWindow, at time.Time) error {
	result, err := store.database.ExecContext(ctx, `UPDATE alert_evaluations SET notified_at=$1
		WHERE rule_id=$2 AND window_started_at=$3 AND window_ended_at=$4 AND status='breached' AND notified_at IS NULL`,
		at, ruleID, window.StartedAt, window.EndedAt)
	if err != nil {
		return err
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if rows != 1 {
		return errors.New("alert evaluation notification was not claimable")
	}
	return nil
}

type ignoredAlertIssues interface {
	ListIgnoredFingerprints(context.Context, uuid.UUID) (map[string]struct{}, error)
}

type ClickHouseAlertMetrics struct {
	database    *sql.DB
	issueStates ignoredAlertIssues
}

func NewClickHouseAlertMetrics(database *sql.DB, issueStates ignoredAlertIssues) *ClickHouseAlertMetrics {
	return &ClickHouseAlertMetrics{database: database, issueStates: issueStates}
}

func isIssueErrorMetric(metric metadata.AlertMetric) bool {
	return metric == metadata.AlertErrorCount || metric == metadata.AlertErrorRate
}

func (metrics *ClickHouseAlertMetrics) Read(ctx context.Context, rule metadata.AlertRule, window AlertWindow) (float64, error) {
	query, err := alertMetricQuery(rule)
	if err != nil {
		return 0, err
	}
	where := "project_id=? AND bucket>=? AND bucket<?"
	arguments := []any{rule.ProjectID, window.StartedAt, window.EndedAt}
	for _, filter := range []struct{ column, value string }{
		{"environment", rule.Environment}, {"resource_type", rule.ResourceType}, {"host", rule.ResourceHost},
	} {
		if filter.value != "" {
			where += " AND " + filter.column + "=?"
			arguments = append(arguments, filter.value)
		}
	}
	if isIssueErrorMetric(rule.Metric) {
		if metrics.issueStates == nil {
			return 0, errors.New("issue state source is required for error alerts")
		}
		ignored, err := metrics.issueStates.ListIgnoredFingerprints(ctx, rule.ProjectID)
		if err != nil {
			return 0, fmt.Errorf("read ignored Issues for Project %s: %w", rule.ProjectID, err)
		}
		if len(ignored) != 0 {
			return metrics.readFilteredErrors(ctx, rule.Metric, where, arguments, ignored)
		}
	}
	var value sql.NullFloat64
	var samples sql.NullFloat64
	err = metrics.database.QueryRowContext(ctx, "SELECT "+query.value+","+query.samples+" FROM "+query.table+" WHERE "+where, arguments...).
		Scan(&value, &samples)
	if err != nil {
		return 0, err
	}
	// Merge of a Nullable input state can return NULL when it saw no events.
	return query.result(value, samples.Float64)
}

func (metrics *ClickHouseAlertMetrics) readFilteredErrors(ctx context.Context, metric metadata.AlertMetric, where string, arguments []any, ignored map[string]struct{}) (float64, error) {
	var total, pageViews float64
	var byFingerprint map[string]float64
	err := metrics.database.QueryRowContext(ctx, `SELECT sumMerge(error_estimated),sumMerge(page_view_estimated),sumMap(errors_by_fingerprint)
		FROM project_metrics_1m WHERE `+where, arguments...).Scan(&total, &pageViews, &byFingerprint)
	if err != nil {
		return 0, err
	}
	var covered, eligible float64
	for fingerprint, weight := range byFingerprint {
		covered += weight
		if _, excluded := ignored[fingerprint]; !excluded {
			eligible += weight
		}
	}
	// Older rollup parts contain an overall estimate but no per-fingerprint
	// weights. Ignore rounding differences between the two aggregation orders.
	if math.Abs(covered-total) > 1e-12*math.Max(total, 1) {
		return 0, errors.New("error fingerprints do not cover the alert window yet")
	}
	if metric == metadata.AlertErrorRate {
		if pageViews < 1 {
			return 0, ErrInsufficientAlertSamples
		}
		return eligible / pageViews * 100, nil
	}
	if pageViews+eligible < 1 {
		return 0, ErrInsufficientAlertSamples
	}
	return eligible, nil
}

type alertRollupQuery struct {
	table, value, samples string
	minimum               float64
}

func (query alertRollupQuery) result(value sql.NullFloat64, samples float64) (float64, error) {
	if samples < query.minimum || !value.Valid || !finiteAlertValue(value.Float64) {
		return 0, ErrInsufficientAlertSamples
	}
	return value.Float64, nil
}

// All expressions are fixed by the metric. A rate's denominator also counts
// its usable samples, and quantiles count the same events as their digest.
func alertMetricQuery(rule metadata.AlertRule) (alertRollupQuery, error) {
	const (
		project        = "project_metrics_1m"
		api            = "api_metrics_1m"
		performance    = "performance_metrics_1m"
		resources      = "resource_metrics_1m"
		pv             = "sumMerge(page_view_estimated)"
		apiRequests    = "uniqCombined64Merge(requests)"
		projectAPI     = "uniqCombined64Merge(api_requests)"
		resourceLoads  = "uniqCombined64Merge(requests)"
		resourceFailed = "uniqCombined64IfMerge(failures)"
		resourceSized  = "uniqCombined64IfMerge(sized_loads)"
		resourceMin    = metadata.MinimumResourceAlertSamples
	)
	switch rule.Metric {
	case metadata.AlertPageViewCount:
		// A window without rows has zero traffic, a meaningful observation.
		return alertRollupQuery{project, "coalesce(" + pv + ",0)", "0", 0}, nil
	case metadata.AlertErrorCount:
		return alertRollupQuery{project, "sumMerge(error_estimated)", pv + "+sumMerge(error_estimated)", 1}, nil
	case metadata.AlertErrorRate:
		return alertRollupQuery{project, "sumMerge(error_estimated)/nullIf(" + pv + ",0)*100", pv, 1}, nil
	case metadata.AlertAPIFailureRate:
		return alertRollupQuery{project, "coalesce(uniqCombined64Merge(api_failures),0)/nullIf(" + projectAPI + ",0)*100", projectAPI, 1}, nil
	case metadata.AlertAPI4xxRate:
		return alertRollupQuery{api, "coalesce(uniqCombined64Merge(client_errors),0)/nullIf(" + apiRequests + ",0)*100", apiRequests, 1}, nil
	case metadata.AlertAPIDurationP95:
		return alertRollupQuery{api, "quantileTDigestMerge(0.95)(duration_p95)", apiRequests, 1}, nil
	case metadata.AlertLCPP75:
		return alertRollupQuery{project, "quantileTDigestMerge(0.75)(lcp_p75)", "uniqCombined64Merge(lcp_samples)", 1}, nil
	case metadata.AlertINPP75:
		return alertRollupQuery{project, "quantileTDigestMerge(0.75)(inp_p75)", "uniqCombined64Merge(inp_samples)", 1}, nil
	case metadata.AlertCLSP75:
		return alertRollupQuery{project, "quantileTDigestMerge(0.75)(cls_p75)", "uniqCombined64Merge(cls_samples)", 1}, nil
	case metadata.AlertTTFBP75:
		return alertRollupQuery{performance, "quantilesTDigestIfMerge(0.5,0.75,0.9,0.95,0.99)(ttfb_quantiles)[2]", "uniqCombined64IfMerge(ttfb_samples)", 1}, nil
	case metadata.AlertFCPP75:
		return alertRollupQuery{performance, "quantilesTDigestIfMerge(0.5,0.75,0.9,0.95,0.99)(fcp_quantiles)[2]", "uniqCombined64IfMerge(fcp_samples)", 1}, nil
	case metadata.AlertResourceFailureRate:
		if rule.ResourceSampleRate <= 0 {
			// With successful loads disabled the SDK sends only failures.
			return alertRollupQuery{}, ErrInsufficientAlertSamples
		}
		return alertRollupQuery{resources, "if(sumMerge(estimated)>0,least(" + resourceFailed + "/sumMerge(estimated),1)*100,NULL)", resourceLoads, resourceMin}, nil
	case metadata.AlertResourceP95:
		return alertRollupQuery{resources, "quantilesTDigestIfMerge(0.5,0.75,0.9,0.95,0.99)(duration_quantiles)[4]",
			"toFloat64(" + resourceLoads + ")-toFloat64(" + resourceFailed + ")", resourceMin}, nil
	case metadata.AlertResourceCacheHitRate:
		return alertRollupQuery{resources, "least(uniqCombined64IfMerge(cache_hits)/nullIf(" + resourceSized + ",0),1)*100", resourceSized, resourceMin}, nil
	default:
		return alertRollupQuery{}, errors.New("unsupported alert metric")
	}
}
