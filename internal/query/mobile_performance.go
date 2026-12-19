package query

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

type MobilePerformanceFilters struct {
	ProjectID   uuid.UUID
	From        time.Time
	To          time.Time
	Environment string
	Release     string
	Route       string
	Metric      string
	OSVersion   string
	DeviceType  string
	Country     string
}

type MobileRoutePerformance struct {
	Route           string            `json:"route"`
	ScreenViews     uint64            `json:"screenViews"`
	AppStartCold    PerformanceMetric `json:"appStartCold"`
	AppStartWarm    PerformanceMetric `json:"appStartWarm"`
	TTID            PerformanceMetric `json:"ttid"`
	TTFD            PerformanceMetric `json:"ttfd"`
	SlowFrameRate   PerformanceMetric `json:"slowFrameRate"`
	FrozenFrameRate PerformanceMetric `json:"frozenFrameRate"`
}

type MobilePerformanceTrendPoint struct {
	Bucket          time.Time         `json:"bucket"`
	ScreenViews     uint64            `json:"screenViews"`
	AppStartCold    PerformanceMetric `json:"appStartCold"`
	AppStartWarm    PerformanceMetric `json:"appStartWarm"`
	TTID            PerformanceMetric `json:"ttid"`
	TTFD            PerformanceMetric `json:"ttfd"`
	SlowFrameRate   PerformanceMetric `json:"slowFrameRate"`
	FrozenFrameRate PerformanceMetric `json:"frozenFrameRate"`
}

type MobilePerformanceSample struct {
	EventID    uuid.UUID `json:"eventId"`
	Timestamp  time.Time `json:"timestamp"`
	Value      float64   `json:"value"`
	PageURL    string    `json:"pageUrl"`
	OS         string    `json:"os,omitempty"`
	OSVersion  string    `json:"osVersion,omitempty"`
	DeviceType string    `json:"deviceType,omitempty"`
	Country    string    `json:"country,omitempty"`
	Release    string    `json:"release,omitempty"`
	SessionID  string    `json:"sessionId,omitempty"`
}

type MobilePerformanceDetail struct {
	Route       string                    `json:"route"`
	Metric      string                    `json:"metric"`
	Releases    []PerformanceFacet        `json:"releases"`
	OSVersions  []PerformanceFacet        `json:"osVersions"`
	DeviceTypes []PerformanceFacet        `json:"deviceTypes"`
	Countries   []PerformanceFacet        `json:"countries"`
	Samples     []MobilePerformanceSample `json:"samples"`
}

type MobilePerformanceResult struct {
	From            time.Time                            `json:"from"`
	To              time.Time                            `json:"to"`
	IntervalSeconds int                                  `json:"intervalSeconds"`
	Summary         MobileRoutePerformance               `json:"summary"`
	Trend           []MobilePerformanceTrendPoint        `json:"trend"`
	Routes          []MobileRoutePerformance             `json:"routes"`
	Detail          *MobilePerformanceDetail             `json:"detail,omitempty"`
	Facets          map[string][]PerformanceFilterOption `json:"facets,omitempty"`
}

func mobileMetricColumnPrefix(metric string) (string, bool) {
	switch metric {
	case "APP_START_COLD":
		return "app_start_cold", true
	case "APP_START_WARM":
		return "app_start_warm", true
	case "TTID":
		return "ttid", true
	case "TTFD":
		return "ttfd", true
	case "SLOW_FRAME_RATE":
		return "slow_frame_rate", true
	case "FROZEN_FRAME_RATE":
		return "frozen_frame_rate", true
	default:
		return "", false
	}
}

func NormalizeMobilePerformanceFilters(filters MobilePerformanceFilters) (MobilePerformanceFilters, error) {
	filters.From, filters.To = filters.From.UTC(), filters.To.UTC()
	filters.Environment = strings.TrimSpace(filters.Environment)
	filters.Release = strings.TrimSpace(filters.Release)
	filters.Route = strings.TrimSpace(filters.Route)
	filters.Metric = strings.ToUpper(strings.TrimSpace(filters.Metric))
	if filters.Metric == "" {
		filters.Metric = "APP_START_COLD"
	}
	if _, ok := mobileMetricColumnPrefix(filters.Metric); !ok {
		return MobilePerformanceFilters{}, ErrInvalidPerformanceFilters
	}
	filters.OSVersion = strings.TrimSpace(filters.OSVersion)
	filters.DeviceType = strings.ToLower(strings.TrimSpace(filters.DeviceType))
	filters.Country = strings.ToUpper(strings.TrimSpace(filters.Country))
	if filters.ProjectID == uuid.Nil || !filters.To.After(filters.From) || filters.To.Sub(filters.From) > 30*24*time.Hour {
		return MobilePerformanceFilters{}, ErrInvalidPerformanceFilters
	}
	if len(filters.Environment) > 64 || len(filters.Release) > 128 || len(filters.Route) > 1024 ||
		len(filters.OSVersion) > 64 || len(filters.DeviceType) > 32 ||
		(filters.Country != "" && len(filters.Country) != 2) ||
		containsControl(filters.Environment) || containsControl(filters.Release) ||
		containsControl(filters.Route) || containsControl(filters.OSVersion) {
		return MobilePerformanceFilters{}, ErrInvalidPerformanceFilters
	}
	return filters, nil
}

func (repository *PerformanceRepository) GetMobile(ctx context.Context, raw MobilePerformanceFilters) (MobilePerformanceResult, error) {
	filters, err := NormalizeMobilePerformanceFilters(raw)
	if err != nil {
		return MobilePerformanceResult{}, err
	}
	interval := ConsoleSeriesInterval(filters.To.Sub(filters.From), time.Minute)
	result := MobilePerformanceResult{
		From:            filters.From,
		To:              filters.To,
		IntervalSeconds: int(interval / time.Second),
		Trend:           []MobilePerformanceTrendPoint{},
		Routes:          []MobileRoutePerformance{},
	}

	summary, err := repository.mobileSummary(ctx, filters)
	if err != nil {
		return MobilePerformanceResult{}, err
	}
	result.Summary = summary

	trend, err := repository.mobileTrend(ctx, filters, interval)
	if err != nil {
		return MobilePerformanceResult{}, err
	}
	result.Trend = trend

	if filters.Route != "" {
		detail, err := repository.mobileRouteDetail(ctx, filters)
		if err != nil {
			return MobilePerformanceResult{}, err
		}
		result.Detail = detail
	} else {
		routes, err := repository.mobileRoutes(ctx, filters)
		if err != nil {
			return MobilePerformanceResult{}, err
		}
		result.Routes = routes
	}

	facets, err := repository.mobileFacets(ctx, filters)
	if err != nil {
		return MobilePerformanceResult{}, err
	}
	result.Facets = facets

	return result, nil
}

func mobileMetricSelect(prefix string) string {
	return fmt.Sprintf(
		"quantilesTDigestIfMerge(0.5, 0.75, 0.9, 0.95, 0.99)(%s_quantiles)[1],"+
			"quantilesTDigestIfMerge(0.5, 0.75, 0.9, 0.95, 0.99)(%s_quantiles)[2],"+
			"quantilesTDigestIfMerge(0.5, 0.75, 0.9, 0.95, 0.99)(%s_quantiles)[3],"+
			"quantilesTDigestIfMerge(0.5, 0.75, 0.9, 0.95, 0.99)(%s_quantiles)[4],"+
			"quantilesTDigestIfMerge(0.5, 0.75, 0.9, 0.95, 0.99)(%s_quantiles)[5],"+
			"uniqCombined64IfMerge(%s_samples)",
		prefix, prefix, prefix, prefix, prefix, prefix,
	)
}

var mobileAllMetricsSelect = strings.Join([]string{
	mobileMetricSelect("app_start_cold"),
	mobileMetricSelect("app_start_warm"),
	mobileMetricSelect("ttid"),
	mobileMetricSelect("ttfd"),
	mobileMetricSelect("slow_frame_rate"),
	mobileMetricSelect("frozen_frame_rate"),
}, ",")

func mobileAggregateWhere(filters MobilePerformanceFilters) (string, []any) {
	clauses := []string{"project_id = ?", "bucket >= ?", "bucket < ?"}
	args := []any{filters.ProjectID, filters.From.Truncate(time.Minute), filters.To}
	if filters.Environment != "" {
		clauses = append(clauses, "environment = ?")
		args = append(args, filters.Environment)
	}
	if filters.Release != "" {
		clauses = append(clauses, "release = ?")
		args = append(args, filters.Release)
	}
	if filters.Route != "" {
		clauses = append(clauses, "route = ?")
		args = append(args, filters.Route)
	}
	if filters.OSVersion != "" {
		clauses = append(clauses, "os_version = ?")
		args = append(args, filters.OSVersion)
	}
	if filters.DeviceType != "" {
		clauses = append(clauses, "device_type = ?")
		args = append(args, filters.DeviceType)
	}
	if filters.Country != "" {
		clauses = append(clauses, "country = ?")
		args = append(args, filters.Country)
	}
	return strings.Join(clauses, " AND "), args
}

func (repository *PerformanceRepository) mobileSummary(ctx context.Context, filters MobilePerformanceFilters) (MobileRoutePerformance, error) {
	where, args := mobileAggregateWhere(filters)
	var out MobileRoutePerformance
	var cold, warm, ttid, ttfd, slow, frozen performanceMetricScan
	sqlText := `SELECT uniqCombined64IfMerge(screen_views),` + mobileAllMetricsSelect +
		` FROM mobile_performance_metrics_1m WHERE ` + where
	targets := append([]any{&out.ScreenViews}, performanceScanTargets(&cold, &warm, &ttid, &ttfd, &slow, &frozen)...)
	if err := repository.database.QueryRowContext(ctx, sqlText, args...).Scan(targets...); err != nil {
		return out, fmt.Errorf("query mobile performance summary: %w", err)
	}
	out.Route = filters.Route
	out.AppStartCold = cold.metric()
	out.AppStartWarm = warm.metric()
	out.TTID = ttid.metric()
	out.TTFD = ttfd.metric()
	out.SlowFrameRate = slow.metric()
	out.FrozenFrameRate = frozen.metric()
	return out, nil
}

func (repository *PerformanceRepository) mobileTrend(ctx context.Context, filters MobilePerformanceFilters, interval time.Duration) ([]MobilePerformanceTrendPoint, error) {
	where, args := mobileAggregateWhere(filters)
	stepSeconds := int(interval / time.Second)
	sqlText := fmt.Sprintf(
		`SELECT toStartOfInterval(bucket, INTERVAL %d SECOND) AS step_bucket, uniqCombined64IfMerge(screen_views), `+mobileAllMetricsSelect+
			` FROM mobile_performance_metrics_1m WHERE `+where+
			` GROUP BY step_bucket ORDER BY step_bucket ASC`,
		stepSeconds,
	)
	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, fmt.Errorf("query mobile performance trend: %w", err)
	}
	defer func() { _ = rows.Close() }()

	points := make([]MobilePerformanceTrendPoint, 0)
	for rows.Next() {
		var point MobilePerformanceTrendPoint
		var cold, warm, ttid, ttfd, slow, frozen performanceMetricScan
		targets := append([]any{&point.Bucket, &point.ScreenViews}, performanceScanTargets(&cold, &warm, &ttid, &ttfd, &slow, &frozen)...)
		if err := rows.Scan(targets...); err != nil {
			return nil, fmt.Errorf("scan mobile performance trend: %w", err)
		}
		point.Bucket = point.Bucket.UTC()
		point.AppStartCold = cold.metric()
		point.AppStartWarm = warm.metric()
		point.TTID = ttid.metric()
		point.TTFD = ttfd.metric()
		point.SlowFrameRate = slow.metric()
		point.FrozenFrameRate = frozen.metric()
		points = append(points, point)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return points, nil
}

func (repository *PerformanceRepository) mobileRoutes(ctx context.Context, filters MobilePerformanceFilters) ([]MobileRoutePerformance, error) {
	where, args := mobileAggregateWhere(filters)
	sqlText := `SELECT route, uniqCombined64IfMerge(screen_views) AS views,` + mobileAllMetricsSelect +
		` FROM mobile_performance_metrics_1m WHERE ` + where + ` AND route != ''` +
		` GROUP BY route ORDER BY views DESC, route ASC LIMIT 50`
	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, fmt.Errorf("query mobile performance routes: %w", err)
	}
	defer func() { _ = rows.Close() }()

	routes := make([]MobileRoutePerformance, 0)
	for rows.Next() {
		var row MobileRoutePerformance
		var cold, warm, ttid, ttfd, slow, frozen performanceMetricScan
		targets := append([]any{&row.Route, &row.ScreenViews}, performanceScanTargets(&cold, &warm, &ttid, &ttfd, &slow, &frozen)...)
		if err := rows.Scan(targets...); err != nil {
			return nil, fmt.Errorf("scan mobile performance route: %w", err)
		}
		row.AppStartCold = cold.metric()
		row.AppStartWarm = warm.metric()
		row.TTID = ttid.metric()
		row.TTFD = ttfd.metric()
		row.SlowFrameRate = slow.metric()
		row.FrozenFrameRate = frozen.metric()
		routes = append(routes, row)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return routes, nil
}

func (repository *PerformanceRepository) mobileRouteDetail(ctx context.Context, filters MobilePerformanceFilters) (*MobilePerformanceDetail, error) {
	prefix, ok := mobileMetricColumnPrefix(filters.Metric)
	if !ok {
		return nil, ErrInvalidPerformanceFilters
	}
	detail := &MobilePerformanceDetail{
		Route:       filters.Route,
		Metric:      filters.Metric,
		Releases:    []PerformanceFacet{},
		OSVersions:  []PerformanceFacet{},
		DeviceTypes: []PerformanceFacet{},
		Countries:   []PerformanceFacet{},
		Samples:     []MobilePerformanceSample{},
	}

	var err error
	if detail.Releases, err = repository.mobileBreakdown(ctx, filters, "release", prefix); err != nil {
		return nil, err
	}
	if detail.OSVersions, err = repository.mobileBreakdown(ctx, filters, "os_version", prefix); err != nil {
		return nil, err
	}
	if detail.DeviceTypes, err = repository.mobileBreakdown(ctx, filters, "device_type", prefix); err != nil {
		return nil, err
	}
	if detail.Countries, err = repository.mobileBreakdown(ctx, filters, "country", prefix); err != nil {
		return nil, err
	}
	if detail.Samples, err = repository.mobileSamples(ctx, filters); err != nil {
		return nil, err
	}
	return detail, nil
}

func (repository *PerformanceRepository) mobileBreakdown(ctx context.Context, filters MobilePerformanceFilters, column, prefix string) ([]PerformanceFacet, error) {
	where, args := mobileAggregateWhere(filters)
	sqlText := fmt.Sprintf(
		`SELECT %s, %s FROM mobile_performance_metrics_1m WHERE %s AND %s != '' GROUP BY %s HAVING uniqCombined64IfMerge(%s_samples) > 0 ORDER BY uniqCombined64IfMerge(%s_samples) DESC, %s ASC LIMIT 20`,
		column, mobileMetricSelect(prefix), where, column, column, prefix, prefix, column,
	)
	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, fmt.Errorf("query mobile performance breakdown (%s): %w", column, err)
	}
	defer func() { _ = rows.Close() }()

	facets := make([]PerformanceFacet, 0)
	for rows.Next() {
		var value string
		var scan performanceMetricScan
		targets := append([]any{&value}, performanceScanTargets(&scan)...)
		if err := rows.Scan(targets...); err != nil {
			return nil, fmt.Errorf("scan mobile performance breakdown (%s): %w", column, err)
		}
		facets = append(facets, PerformanceFacet{Value: value, Metric: scan.metric()})
	}
	return facets, rows.Err()
}

func (repository *PerformanceRepository) mobileSamples(ctx context.Context, filters MobilePerformanceFilters) ([]MobilePerformanceSample, error) {
	// Single-route drill-down against rum_events with full (project_id, event_type, timestamp) sort-key pruning and strict LIMIT.
	clauses := []string{
		"project_id = ?",
		"event_type = 'mobile_vital'",
		"timestamp >= ?",
		"timestamp < ?",
		"metric_name = ?",
		"route = ?",
		"NOT has(ingest_flags, 'synthetic')",
		"isFinite(metric_value)",
		"metric_value >= 0",
	}
	args := []any{filters.ProjectID, filters.From, filters.To, filters.Metric, filters.Route}
	if filters.Environment != "" {
		clauses = append(clauses, "environment = ?")
		args = append(args, filters.Environment)
	}
	if filters.Release != "" {
		clauses = append(clauses, "release = ?")
		args = append(args, filters.Release)
	}
	if filters.OSVersion != "" {
		clauses = append(clauses, "os_version = ?")
		args = append(args, filters.OSVersion)
	}
	if filters.DeviceType != "" {
		clauses = append(clauses, "device_type = ?")
		args = append(args, filters.DeviceType)
	}
	if filters.Country != "" {
		clauses = append(clauses, "country = ?")
		args = append(args, filters.Country)
	}
	sqlText := `SELECT event_id, timestamp, metric_value, page_url_normalized, os, os_version, device_type, country, release, session_id
		FROM rum_events WHERE ` + strings.Join(clauses, " AND ") + `
		ORDER BY metric_value DESC, timestamp DESC LIMIT 20`
	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, fmt.Errorf("query mobile performance samples: %w", err)
	}
	defer func() { _ = rows.Close() }()

	samples := make([]MobilePerformanceSample, 0)
	for rows.Next() {
		var sample MobilePerformanceSample
		var sessionID uuid.UUID
		if err := rows.Scan(
			&sample.EventID,
			&sample.Timestamp,
			&sample.Value,
			&sample.PageURL,
			&sample.OS,
			&sample.OSVersion,
			&sample.DeviceType,
			&sample.Country,
			&sample.Release,
			&sessionID,
		); err != nil {
			return nil, err
		}
		if sessionID != uuid.Nil {
			sample.SessionID = sessionID.String()
		}
		sample.Timestamp = sample.Timestamp.UTC()
		samples = append(samples, sample)
	}
	return samples, rows.Err()
}

func (repository *PerformanceRepository) mobileFacets(ctx context.Context, filters MobilePerformanceFilters) (map[string][]PerformanceFilterOption, error) {
	// Single-pass facet aggregation over mobile_performance_metrics_1m (per docs/agents/clickhouse-queries.md).
	base := filters
	base.Release, base.OSVersion, base.DeviceType, base.Country, base.Route = "", "", "", "", ""
	where, args := mobileAggregateWhere(base)
	sqlText := `SELECT dim, val, sum(cnt) AS total FROM (
		SELECT
			arrayJoin([
				('releases', release),
				('osVersions', os_version),
				('deviceTypes', device_type),
				('countries', country),
				('routes', route)
			]) AS pair,
			pair.1 AS dim,
			pair.2 AS val,
			uniqCombined64IfMerge(screen_views) + uniqCombined64IfMerge(app_start_cold_samples) + uniqCombined64IfMerge(ttid_samples) AS cnt
		FROM mobile_performance_metrics_1m
		WHERE ` + where + `
		GROUP BY release, os_version, device_type, country, route
	) WHERE val != '' GROUP BY dim, val HAVING total > 0 ORDER BY dim ASC, total DESC, val ASC LIMIT 50 BY dim`

	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, fmt.Errorf("query mobile performance facets: %w", err)
	}
	defer func() { _ = rows.Close() }()

	facets := map[string][]PerformanceFilterOption{
		"releases":    {},
		"osVersions":  {},
		"deviceTypes": {},
		"countries":   {},
		"routes":      {},
	}
	for rows.Next() {
		var dim, val string
		var samples uint64
		if err := rows.Scan(&dim, &val, &samples); err != nil {
			return nil, fmt.Errorf("scan mobile performance facet: %w", err)
		}
		facets[dim] = append(facets[dim], PerformanceFilterOption{Value: val, Samples: samples})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return facets, nil
}
