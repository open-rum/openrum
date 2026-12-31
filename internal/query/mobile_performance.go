package query

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

type MobilePerformanceFilters struct {
	ProjectID     uuid.UUID
	From          time.Time
	To            time.Time
	View          string
	WeChatVersion string
	BaseLibrary   string
	Scene         string
	Environment   string
	Release       string
	Route         string
	Metric        string
	OS            string
	OSVersion     string
	DeviceType    string
	Country       string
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
	EventID     uuid.UUID `json:"eventId"`
	Timestamp   time.Time `json:"timestamp"`
	Value       float64   `json:"value"`
	PageURL     string    `json:"pageUrl"`
	OS          string    `json:"os,omitempty"`
	OSVersion   string    `json:"osVersion,omitempty"`
	DeviceModel string    `json:"deviceModel,omitempty"`
	DeviceType  string    `json:"deviceType,omitempty"`
	Country     string    `json:"country,omitempty"`
	Release     string    `json:"release,omitempty"`
	SessionID   string    `json:"sessionId,omitempty"`
}

type MobilePerformanceDetail struct {
	Route        string                    `json:"route"`
	Metric       string                    `json:"metric"`
	Distribution []PerformanceDistribution `json:"distribution"`
	Releases     []PerformanceFacet        `json:"releases"`
	OSVersions   []PerformanceFacet        `json:"osVersions"`
	DeviceModels []PerformanceFacet        `json:"deviceModels"`
	DeviceTypes  []PerformanceFacet        `json:"deviceTypes"`
	Countries    []PerformanceFacet        `json:"countries"`
	Samples      []MobilePerformanceSample `json:"samples"`
}

type MobileReleaseHealth struct {
	Release       string                 `json:"release"`
	Metrics       MobileRoutePerformance `json:"metrics"`
	Sessions      *uint64                `json:"sessions,omitempty"`
	ErrorSessions *uint64                `json:"errorSessions,omitempty"`
	Visitors      *uint64                `json:"visitors,omitempty"`
}

type NativeBuildHealth struct {
	Release         string `json:"release"`
	Dist            string `json:"dist"`
	OS              string `json:"os"`
	Sessions        uint64 `json:"sessions"`
	CrashedSessions uint64 `json:"crashedSessions"`
	Users           uint64 `json:"users"`
	CrashedUsers    uint64 `json:"crashedUsers"`
}

type MobilePerformanceResult struct {
	WeChat          []WeChatExperience                   `json:"wechat,omitempty"`
	NativeMarker    *time.Time                           `json:"nativeMarker,omitempty"`
	Native          *NativeOverview                      `json:"native,omitempty"`
	NativeBuilds    []NativeBuildHealth                  `json:"nativeBuilds,omitempty"`
	Releases        []MobileReleaseHealth                `json:"releases,omitempty"`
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

func mobileMetricBucketWidth(metric string) float64 {
	switch metric {
	case "APP_START_COLD":
		return 250
	case "APP_START_WARM":
		return 100
	case "TTID":
		return 150
	case "TTFD":
		return 250
	case "SLOW_FRAME_RATE":
		return 2
	case "FROZEN_FRAME_RATE":
		return 0.5
	default:
		return 250
	}
}

func NormalizeMobilePerformanceFilters(filters MobilePerformanceFilters) (MobilePerformanceFilters, error) {
	filters.From, filters.To = filters.From.UTC(), filters.To.UTC()
	filters.View = strings.ToLower(strings.TrimSpace(filters.View))
	if filters.View != "" && filters.View != "comparison" && filters.View != "native" && filters.View != "native-marker" && filters.View != "wechat" {
		return MobilePerformanceFilters{}, ErrInvalidPerformanceFilters
	}
	if !validWeChatFilters(filters) {
		return MobilePerformanceFilters{}, ErrInvalidPerformanceFilters
	}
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
	filters.OS = strings.TrimSpace(filters.OS)
	filters.OSVersion = strings.TrimSpace(filters.OSVersion)
	filters.DeviceType = strings.ToLower(strings.TrimSpace(filters.DeviceType))
	filters.Country = strings.ToUpper(strings.TrimSpace(filters.Country))
	if filters.ProjectID == uuid.Nil || !filters.To.After(filters.From) || filters.To.Sub(filters.From) > 30*24*time.Hour {
		return MobilePerformanceFilters{}, ErrInvalidPerformanceFilters
	}
	if len(filters.Environment) > 64 || len(filters.Release) > 128 || len(filters.Route) > 1024 ||
		len(filters.OS) > 32 || len(filters.OSVersion) > 64 || len(filters.DeviceType) > 32 ||
		(filters.Country != "" && len(filters.Country) != 2) ||
		containsControl(filters.Environment) || containsControl(filters.Release) ||
		containsControl(filters.Route) || containsControl(filters.OS) || containsControl(filters.OSVersion) {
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

	if filters.View == "wechat" {
		result.WeChat, err = repository.wechatExperience(ctx, filters)
		return result, err
	}
	if filters.View == "native-marker" {
		if filters.Release != "" || filters.Route != "" || filters.OS != "" || filters.OSVersion != "" || filters.DeviceType != "" || filters.Country != "" {
			return MobilePerformanceResult{}, ErrInvalidPerformanceFilters
		}
		last, err := repository.nativeMarker(ctx, filters)
		if last.UnixMilli() > 0 {
			result.NativeMarker = &last
		}
		return result, err
	}
	if filters.View == "native" {
		result.Native, err = repository.nativeOverview(ctx, filters)
		result.IntervalSeconds = int(ConsoleSeriesInterval(filters.To.Sub(filters.From), time.Hour) / time.Second)
		return result, err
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

	if filters.View == "comparison" {
		return result, nil
	}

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
		result.NativeBuilds, err = repository.nativeBuilds(ctx, filters)
		if err != nil {
			return MobilePerformanceResult{}, err
		}
		result.Releases, err = repository.mobileReleases(ctx, filters)
		if err != nil {
			return MobilePerformanceResult{}, err
		}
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
	if filters.OS != "" {
		clauses = append(clauses, "os = ?")
		args = append(args, filters.OS)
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

// Rank the ten most viewed releases for this window. Merge quantile states
// directly, never average route percentiles.
func (repository *PerformanceRepository) mobileReleases(ctx context.Context, filters MobilePerformanceFilters) ([]MobileReleaseHealth, error) {
	where, args := mobileAggregateWhere(filters)
	rows, err := repository.database.QueryContext(ctx, `SELECT release, uniqCombined64IfMerge(screen_views) AS views,`+mobileAllMetricsSelect+
		` FROM mobile_performance_metrics_1m WHERE `+where+` AND release != ''
 GROUP BY release ORDER BY views DESC, release ASC LIMIT 10`, args...)
	if err != nil {
		return nil, fmt.Errorf("query mobile releases: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var results []MobileReleaseHealth
	var versions []string
	for rows.Next() {
		var row MobileReleaseHealth
		var cold, warm, ttid, ttfd, slow, frozen performanceMetricScan
		targets := append([]any{&row.Release, &row.Metrics.ScreenViews}, performanceScanTargets(&cold, &warm, &ttid, &ttfd, &slow, &frozen)...)
		if err := rows.Scan(targets...); err != nil {
			return nil, err
		}
		row.Metrics.AppStartCold = cold.metric()
		row.Metrics.AppStartWarm = warm.metric()
		row.Metrics.TTID = ttid.metric()
		row.Metrics.TTFD = ttfd.metric()
		row.Metrics.SlowFrameRate = slow.metric()
		row.Metrics.FrozenFrameRate = frozen.metric()
		results = append(results, row)
		versions = append(versions, row.Release)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// The session rollup cannot match OS versions. Never substitute unfiltered totals.
	if len(results) == 0 || filters.OSVersion != "" || filters.DeviceType != "" || filters.Country != "" {
		return results, nil
	}
	sqlText, params := mobileReleaseSessionsSQL(filters, versions)
	stats, err := repository.database.QueryContext(ctx, sqlText, params...)
	if err != nil {
		return nil, fmt.Errorf("query mobile release sessions: %w", err)
	}
	defer func() { _ = stats.Close() }()
	for stats.Next() {
		var release string
		var sessions, errors, visitors uint64
		if err := stats.Scan(&release, &sessions, &errors, &visitors); err != nil {
			return nil, err
		}
		for i := range results {
			if results[i].Release == release {
				results[i].Sessions = &sessions
				results[i].ErrorSessions = &errors
				results[i].Visitors = &visitors
			}
		}
	}
	return results, stats.Err()
}

func mobileReleaseSessionsSQL(filters MobilePerformanceFilters, versions []string) (string, []any) {
	f := SessionFilters{ProjectID: filters.ProjectID, Environment: filters.Environment, From: filters.From, To: filters.To}
	where, args := sessionRollupWhere(f)
	having, hargs := sessionRollupLightHaving(f)
	args = append(args, hargs...)
	if filters.OS != "" {
		having += " AND session_os=?"
		args = append(args, filters.OS)
	}
	having += " AND session_release IN (" + strings.TrimSuffix(strings.Repeat("?,", len(versions)), ",") + ")"
	for _, v := range versions {
		args = append(args, v)
	}
	return `SELECT session_release, count(), countIf(error_count>0), uniqCombined64If(visitor,visitor!='') FROM (
 SELECT session_id, argMaxMerge(release) AS session_release, toString(argMaxMerge(os)) AS session_os,
 argMinMerge(visitor_id) AS visitor, sum(errors) AS error_count
 FROM session_metrics_1h WHERE ` + where + ` GROUP BY session_id` + having + `
 ) GROUP BY session_release LIMIT 10`, args
}

func (repository *PerformanceRepository) mobileRouteDetail(ctx context.Context, filters MobilePerformanceFilters) (*MobilePerformanceDetail, error) {
	prefix, ok := mobileMetricColumnPrefix(filters.Metric)
	if !ok {
		return nil, ErrInvalidPerformanceFilters
	}
	detail := &MobilePerformanceDetail{
		Route:        filters.Route,
		Metric:       filters.Metric,
		Distribution: []PerformanceDistribution{},
		Releases:     []PerformanceFacet{},
		OSVersions:   []PerformanceFacet{},
		DeviceModels: []PerformanceFacet{},
		DeviceTypes:  []PerformanceFacet{},
		Countries:    []PerformanceFacet{},
		Samples:      []MobilePerformanceSample{},
	}

	var err error
	if detail.Distribution, err = repository.mobileDistribution(ctx, filters); err != nil {
		return nil, err
	}
	if detail.Releases, err = repository.mobileBreakdown(ctx, filters, "release", prefix); err != nil {
		return nil, err
	}
	if detail.OSVersions, err = repository.mobileBreakdown(ctx, filters, "os_version", prefix); err != nil {
		return nil, err
	}
	if detail.DeviceModels, err = repository.mobileDeviceModels(ctx, filters); err != nil {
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
	dimension := column
	if column == "os_version" {
		dimension = "trimBoth(concat(os, ' ', os_version))"
	}
	sqlText := fmt.Sprintf(
		`SELECT %s, %s, min(first_seen) FROM mobile_performance_metrics_1m WHERE %s AND %s != '' GROUP BY %s HAVING uniqCombined64IfMerge(%s_samples) > 0 ORDER BY uniqCombined64IfMerge(%s_samples) DESC, %s ASC LIMIT 20`,
		dimension, mobileMetricSelect(prefix), where, column, dimension, prefix, prefix, dimension,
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
		var firstSeen time.Time
		targets := append(append([]any{&value}, performanceScanTargets(&scan)...), &firstSeen)
		if err := rows.Scan(targets...); err != nil {
			return nil, fmt.Errorf("scan mobile performance breakdown (%s): %w", column, err)
		}
		facet := PerformanceFacet{Value: value, Metric: scan.metric()}
		if column == "release" && !firstSeen.IsZero() {
			utc := firstSeen.UTC()
			facet.FirstSeen = &utc
		}
		facets = append(facets, facet)
	}
	return facets, rows.Err()
}

func mobileRawWhere(filters MobilePerformanceFilters) (string, []any) {
	// Single-route drill-down against rum_events with full (project_id, event_type, timestamp) sort-key pruning.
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
	if filters.OS != "" {
		clauses = append(clauses, "os = ?")
		args = append(args, filters.OS)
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

func (repository *PerformanceRepository) mobileDistribution(ctx context.Context, filters MobilePerformanceFilters) ([]PerformanceDistribution, error) {
	width := mobileMetricBucketWidth(filters.Metric)
	where, args := mobileRawWhere(filters)
	queryArgs := append([]any{width}, args...)
	sqlText := `SELECT least(toUInt32(floor(metric_value / ?)), 20) AS bucket, count()
		FROM rum_events WHERE ` + where + ` GROUP BY bucket ORDER BY bucket ASC`
	rows, err := repository.database.QueryContext(ctx, sqlText, queryArgs...)
	if err != nil {
		return nil, fmt.Errorf("query mobile performance distribution: %w", err)
	}
	defer func() { _ = rows.Close() }()

	result := make([]PerformanceDistribution, 0)
	for rows.Next() {
		var bucket uint32
		var current PerformanceDistribution
		if err := rows.Scan(&bucket, &current.Samples); err != nil {
			return nil, fmt.Errorf("scan mobile performance distribution: %w", err)
		}
		current.From = float64(bucket) * width
		current.To = float64(bucket+1) * width
		current.Overflow = bucket == 20
		result = append(result, current)
	}
	return result, rows.Err()
}

func (repository *PerformanceRepository) mobileDeviceModels(ctx context.Context, filters MobilePerformanceFilters) ([]PerformanceFacet, error) {
	where, args := mobileRawWhere(filters)
	sqlText := `SELECT attributes['device.model'] AS model,
		quantilesTDigest(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value)[1],
		quantilesTDigest(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value)[2],
		quantilesTDigest(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value)[3],
		quantilesTDigest(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value)[4],
		quantilesTDigest(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value)[5],
		count() AS samples
		FROM rum_events WHERE ` + where + ` AND attributes['device.model'] != ''
		GROUP BY model ORDER BY samples DESC, model ASC LIMIT 15`
	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, fmt.Errorf("query mobile performance device models: %w", err)
	}
	defer func() { _ = rows.Close() }()

	facets := make([]PerformanceFacet, 0)
	for rows.Next() {
		var model string
		var scan performanceMetricScan
		targets := append([]any{&model}, performanceScanTargets(&scan)...)
		if err := rows.Scan(targets...); err != nil {
			return nil, fmt.Errorf("scan mobile performance device model: %w", err)
		}
		facets = append(facets, PerformanceFacet{Value: model, Metric: scan.metric()})
	}
	return facets, rows.Err()
}

func (repository *PerformanceRepository) mobileSamples(ctx context.Context, filters MobilePerformanceFilters) ([]MobilePerformanceSample, error) {
	where, args := mobileRawWhere(filters)
	sqlText := `SELECT event_id, timestamp, metric_value, page_url_normalized, os, os_version, attributes['device.model'], device_type, country, release, session_id
		FROM rum_events WHERE ` + where + `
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
			&sample.DeviceModel,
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
	base.Release, base.OS, base.OSVersion, base.DeviceType, base.Country, base.Route = "", "", "", "", "", ""
	where, args := mobileAggregateWhere(base)
	sqlText := `SELECT dim, val, sum(cnt) AS total FROM (
		SELECT
			arrayJoin([
				('releases', release),
				('os', os),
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
		GROUP BY release, os, os_version, device_type, country, route
	) WHERE val != '' GROUP BY dim, val HAVING total > 0 ORDER BY dim ASC, total DESC, val ASC LIMIT 50 BY dim`

	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, fmt.Errorf("query mobile performance facets: %w", err)
	}
	defer func() { _ = rows.Close() }()

	facets := map[string][]PerformanceFilterOption{
		"releases":    {},
		"os":          {},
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

// Native coverage starts at the explicit monitoring marker. A JS-only session
// cannot enter this cohort. Merge across hours before counting crashes, so
// redelivery, multiple events and repeated users cannot inflate the rates.
func (repository *PerformanceRepository) nativeBuilds(ctx context.Context, f MobilePerformanceFilters) ([]NativeBuildHealth, error) {
	if f.OSVersion != "" || f.DeviceType != "" || f.Country != "" || f.Route != "" {
		return nil, nil
	}
	where, args := sessionRollupWhere(SessionFilters{ProjectID: f.ProjectID, Environment: f.Environment, From: f.From, To: f.To})
	args = append(args, f.From, f.To)
	having := "max(rn_monitored_at)>=? AND max(rn_monitored_at)<?"
	if f.Release != "" {
		having += " AND version=?"
		args = append(args, f.Release)
	}
	if f.OS != "" {
		having += " AND platform=?"
		args = append(args, f.OS)
	}
	rows, err := repository.database.QueryContext(boundedQueryContext(ctx), `
 SELECT version, build, platform, count() AS monitored, countIf(crashed),
        uniqExactIf(visitor,visitor!=''), uniqExactIf(visitor,visitor!='' AND crashed)
 FROM (
    SELECT session_id, argMaxMerge(release) AS version, max(rn_dist) AS build,
           toString(argMaxMerge(os)) AS platform, max(rn_visitor) AS visitor,
           max(rn_crash_at)>=? AND max(rn_crash_at)<? AS crashed
    FROM session_metrics_1h WHERE `+where+`
      AND (rn_monitored_at>0 OR rn_crash_at>0)
    GROUP BY session_id HAVING `+having+`
 ) GROUP BY version,build,platform ORDER BY monitored DESC,version,build,platform LIMIT 10`, append([]any{f.From, f.To}, args...)...)
	if err != nil {
		return nil, fmt.Errorf("query native build health: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var builds []NativeBuildHealth
	for rows.Next() {
		var row NativeBuildHealth
		if err := rows.Scan(&row.Release, &row.Dist, &row.OS, &row.Sessions, &row.CrashedSessions, &row.Users, &row.CrashedUsers); err != nil {
			return nil, err
		}
		builds = append(builds, row)
	}
	return builds, rows.Err()
}
