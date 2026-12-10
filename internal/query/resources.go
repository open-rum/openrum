package query

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

var ErrInvalidResourceFilters = errors.New("invalid resource filters")

// minimumResourceSamples ranks resources with fewer successful loads than this
// last when sorting by a quantile or a ratio, like minimumAPISamples.
const minimumResourceSamples = 20

// ResourceTypes are the values of resource_type, in the order the Console shows them.
var ResourceTypes = []string{"script", "stylesheet", "image", "font", "other"}

const (
	resourceListDefaultLimit = 50
	resourceListMaxLimit     = 200
	resourceListMaxOffset    = 10_000
	resourceTopLimit         = 5
	resourceSampleLimit      = 50
)

// resourceSorts maps each accepted sort to its ordering over the list projection.
var resourceSorts = map[string]string{
	"loads":    "estimated_loads DESC,url,resource_type",
	"failures": "failed_loads DESC,estimated_loads DESC,url,resource_type",
	// Without a sampled successful load the rate is unknown and ranks last.
	"failureRate": "(loaded_rows>failed_loads) DESC,failed_loads/greatest(estimated_loads,1) DESC,failed_loads DESC,url,resource_type",
	"p75Duration": fmt.Sprintf("(loaded_rows-failed_loads>=%d) DESC,p75_value DESC,estimated_loads DESC,url,resource_type",
		minimumResourceSamples),
	"p95Duration": fmt.Sprintf("(loaded_rows-failed_loads>=%d) DESC,p95_value DESC,estimated_loads DESC,url,resource_type",
		minimumResourceSamples),
	"avgTransferSize": "(sized_rows>0) DESC,transfer_sum/greatest(sized_rows,1) DESC,estimated_loads DESC,url,resource_type",
}

// ResourceFilters selects static resource loads. Every aggregate reads
// resource_metrics_1m, which keeps environment, type, host and url only, so
// there is no release or route filter.
type ResourceFilters struct {
	ProjectID   uuid.UUID
	From        time.Time
	To          time.Time
	Environment string
	// Type narrows to one resource_type.
	Type string
	// Search matches host or url, case-insensitively.
	Search string
	// OnlyFailed keeps resources with at least one failed load.
	OnlyFailed bool
	Sort       string
	Limit      int
	Offset     int
	// URL selects one resource for samples; Sample is "failed", "slow" or "recent".
	URL    string
	Sample string
}

// ResourceStats are the merged rollup values of a set of loads.
//
// Loads counts the stored rows and Estimated weighs each by 1 / sample_rate:
// successful loads are sampled at resourceSampleRate and failures at the error
// rate, so FailureRate is the estimate Failures / Estimated. It is null while no
// successful load was sampled: the failures alone cannot tell how many loads
// succeeded. Durations describe the sampled successful loads; cache hits and
// bytes describe those with a known size (SizedLoads).
type ResourceStats struct {
	Loads            uint64   `json:"loads"`
	Estimated        float64  `json:"estimated"`
	Failures         uint64   `json:"failures"`
	FailureRate      *float64 `json:"failureRate"`
	CacheHits        uint64   `json:"cacheHits"`
	SizedLoads       uint64   `json:"sizedLoads"`
	CacheHitRate     *float64 `json:"cacheHitRate"`
	P50              *float64 `json:"p50"`
	P75              *float64 `json:"p75"`
	P95              *float64 `json:"p95"`
	TransferBytes    uint64   `json:"transferBytes"`
	AvgTransferBytes *float64 `json:"avgTransferBytes"`
	Sufficient       bool     `json:"sufficient"`
}

type ResourceSummary struct {
	ResourceStats
	Resources uint64 `json:"resources"`
}

type ResourceTypeBreakdown struct {
	Type string `json:"type"`
	ResourceStats
}

type ResourceRow struct {
	Type string `json:"type"`
	Host string `json:"host"`
	URL  string `json:"url"`
	ResourceStats
}

type ResourceTrendPoint struct {
	Bucket      time.Time `json:"bucket"`
	Loads       uint64    `json:"loads"`
	Estimated   float64   `json:"estimated"`
	Failures    uint64    `json:"failures"`
	FailureRate *float64  `json:"failureRate"`
	P75         *float64  `json:"p75"`
	P95         *float64  `json:"p95"`
}

type ResourceOverview struct {
	From time.Time `json:"from"`
	To   time.Time `json:"to"`
	// IntervalSeconds is the size of one trend bucket.
	IntervalSeconds int64                   `json:"intervalSeconds"`
	Summary         ResourceSummary         `json:"summary"`
	Trend           []ResourceTrendPoint    `json:"trend"`
	Types           []ResourceTypeBreakdown `json:"types"`
	TopSlow         []ResourceRow           `json:"topSlow"`
	TopFailing      []ResourceRow           `json:"topFailing"`
}

type ResourceList struct {
	Resources []ResourceRow `json:"resources"`
	Total     uint64        `json:"total"`
	Limit     int           `json:"limit"`
	Offset    int           `json:"offset"`
}

// ResourceSample is one stored load of one resource.
type ResourceSample struct {
	EventID         uuid.UUID `json:"eventId"`
	Timestamp       time.Time `json:"timestamp"`
	Type            string    `json:"type"`
	URL             string    `json:"url"`
	Host            string    `json:"host"`
	Status          uint16    `json:"status"`
	Success         bool      `json:"success"`
	CacheHit        bool      `json:"cacheHit"`
	DurationMS      float64   `json:"durationMs"`
	TransferSize    uint64    `json:"transferSize"`
	EncodedBodySize uint64    `json:"encodedBodySize"`
	PageURL         string    `json:"pageUrl"`
	Route           string    `json:"route,omitempty"`
	Environment     string    `json:"environment,omitempty"`
	Release         string    `json:"release,omitempty"`
	Browser         string    `json:"browser,omitempty"`
	BrowserVersion  string    `json:"browserVersion,omitempty"`
	OS              string    `json:"os,omitempty"`
	DeviceType      string    `json:"deviceType,omitempty"`
	Country         string    `json:"country,omitempty"`
	SessionID       uuid.UUID `json:"sessionId"`
}

type ResourceSamples struct {
	Samples   []ResourceSample `json:"samples"`
	Truncated bool             `json:"truncated"`
}

type ResourceRepository struct{ database *sql.DB }

func NewResourceRepository(database *sql.DB) *ResourceRepository {
	return &ResourceRepository{database: database}
}

func NormalizeResourceFilters(filters ResourceFilters) (ResourceFilters, error) {
	filters.From, filters.To = filters.From.UTC(), filters.To.UTC()
	filters.Environment = strings.TrimSpace(filters.Environment)
	filters.Type = strings.TrimSpace(filters.Type)
	filters.Search = strings.TrimSpace(filters.Search)
	filters.Sort = strings.TrimSpace(filters.Sort)
	filters.URL = strings.TrimSpace(filters.URL)
	filters.Sample = strings.TrimSpace(filters.Sample)
	if filters.Sort == "" {
		filters.Sort = "loads"
	}
	if filters.Limit == 0 {
		filters.Limit = resourceListDefaultLimit
	}
	if filters.Sample == "" {
		filters.Sample = "recent"
	}
	_, knownSort := resourceSorts[filters.Sort]
	knownType := filters.Type == ""
	for _, candidate := range ResourceTypes {
		knownType = knownType || candidate == filters.Type
	}
	knownSample := filters.Sample == "recent" || filters.Sample == "failed" || filters.Sample == "slow"
	if filters.ProjectID == uuid.Nil || filters.From.IsZero() || !filters.From.Before(filters.To) || filters.To.Sub(filters.From) > 30*24*time.Hour ||
		len(filters.Environment) > 64 || len(filters.Search) > 256 || len(filters.URL) > 2048 ||
		filters.Limit < 1 || filters.Limit > resourceListMaxLimit || filters.Offset < 0 || filters.Offset > resourceListMaxOffset ||
		!knownSort || !knownType || !knownSample || containsControl(filters.Environment+filters.Search+filters.URL) {
		return ResourceFilters{}, ErrInvalidResourceFilters
	}
	return filters, nil
}

// resourceStatsColumns merges one group's rollup states. Quantile index 2 is
// p75 and 4 is p95 of (0.5, 0.75, 0.9, 0.95, 0.99).
const resourceStatsColumns = `uniqCombined64Merge(requests) AS loaded_rows,sumMerge(estimated) AS estimated_loads,
	uniqCombined64IfMerge(failures) AS failed_loads,uniqCombined64IfMerge(cache_hits),uniqCombined64IfMerge(sized_loads) AS sized_rows,
	quantilesTDigestIfMerge(0.5,0.75,0.9,0.95,0.99)(duration_quantiles) AS duration_values,
	toFloat64(duration_values[1]),toFloat64(duration_values[2]) AS p75_value,toFloat64(duration_values[4]) AS p95_value,
	sumMerge(transfer_bytes) AS transfer_sum`

func (repository *ResourceRepository) Overview(ctx context.Context, requested ResourceFilters) (ResourceOverview, error) {
	ctx = boundedQueryContext(ctx)
	filters, err := NormalizeResourceFilters(requested)
	if err != nil {
		return ResourceOverview{}, err
	}
	interval := ConsoleSeriesInterval(filters.To.Sub(filters.From), time.Minute)
	result := ResourceOverview{From: filters.From, To: filters.To, IntervalSeconds: int64(interval / time.Second)}
	where, arguments := resourceAggregateWhere(filters)
	row := repository.database.QueryRowContext(ctx, `SELECT `+resourceStatsColumns+`,uniq(resource_type,url)
		FROM resource_metrics_1m WHERE `+where, arguments...)
	if result.Summary.ResourceStats, err = scanResourceStats(row, &result.Summary.Resources); err != nil {
		return ResourceOverview{}, fmt.Errorf("query resource summary: %w", err)
	}
	if result.Trend, err = repository.trend(ctx, filters, interval); err != nil {
		return ResourceOverview{}, err
	}
	if result.Types, err = repository.types(ctx, filters); err != nil {
		return ResourceOverview{}, err
	}
	slow := filters
	slow.Sort, slow.Limit, slow.Offset = "p95Duration", resourceTopLimit, 0
	if result.TopSlow, err = repository.rows(ctx, slow, fmt.Sprintf("loaded_rows-failed_loads>=%d", minimumResourceSamples)); err != nil {
		return ResourceOverview{}, err
	}
	failing := filters
	failing.Sort, failing.Limit, failing.Offset = "failures", resourceTopLimit, 0
	if result.TopFailing, err = repository.rows(ctx, failing, "failed_loads>0"); err != nil {
		return ResourceOverview{}, err
	}
	return result, nil
}

// List ranks resources (type and url) with paging. Total counts every match.
func (repository *ResourceRepository) List(ctx context.Context, requested ResourceFilters) (ResourceList, error) {
	ctx = boundedQueryContext(ctx)
	filters, err := NormalizeResourceFilters(requested)
	if err != nil {
		return ResourceList{}, err
	}
	having := ""
	if filters.OnlyFailed {
		having = "failed_loads>0"
	}
	result := ResourceList{Limit: filters.Limit, Offset: filters.Offset}
	if result.Resources, err = repository.rows(ctx, filters, having); err != nil {
		return ResourceList{}, err
	}
	where, arguments := resourceAggregateWhere(filters)
	countQuery := `SELECT uniq(resource_type,url) FROM resource_metrics_1m WHERE ` + where
	if filters.OnlyFailed {
		countQuery = `SELECT count() FROM (SELECT uniqCombined64IfMerge(failures) AS failed_loads FROM resource_metrics_1m
			WHERE ` + where + ` GROUP BY resource_type,url HAVING failed_loads>0)`
	}
	if err := repository.database.QueryRowContext(ctx, countQuery, arguments...).Scan(&result.Total); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return ResourceList{}, fmt.Errorf("count resources: %w", err)
	}
	return result, nil
}

func (repository *ResourceRepository) rows(ctx context.Context, filters ResourceFilters, having string) ([]ResourceRow, error) {
	where, arguments := resourceAggregateWhere(filters)
	if having != "" {
		having = " HAVING " + having
	}
	rows, err := repository.database.QueryContext(ctx, `SELECT resource_type,any(host),url,`+resourceStatsColumns+`
		FROM resource_metrics_1m WHERE `+where+` GROUP BY resource_type,url`+having+` ORDER BY `+resourceSorts[filters.Sort]+
		fmt.Sprintf(" LIMIT %d OFFSET %d", filters.Limit, filters.Offset), arguments...)
	if err != nil {
		return nil, fmt.Errorf("query resources: %w", err)
	}
	defer func() { _ = rows.Close() }()
	result := make([]ResourceRow, 0)
	for rows.Next() {
		var current ResourceRow
		if current.ResourceStats, err = scanResourceStats(rows, nil, &current.Type, &current.Host, &current.URL); err != nil {
			return nil, err
		}
		result = append(result, current)
	}
	return result, rows.Err()
}

func (repository *ResourceRepository) types(ctx context.Context, filters ResourceFilters) ([]ResourceTypeBreakdown, error) {
	filters.Type = ""
	where, arguments := resourceAggregateWhere(filters)
	rows, err := repository.database.QueryContext(ctx, `SELECT resource_type,`+resourceStatsColumns+`
		FROM resource_metrics_1m WHERE `+where+` GROUP BY resource_type ORDER BY estimated_loads DESC,resource_type`, arguments...)
	if err != nil {
		return nil, fmt.Errorf("query resource types: %w", err)
	}
	defer func() { _ = rows.Close() }()
	result := make([]ResourceTypeBreakdown, 0)
	for rows.Next() {
		var current ResourceTypeBreakdown
		if current.ResourceStats, err = scanResourceStats(rows, nil, &current.Type); err != nil {
			return nil, err
		}
		result = append(result, current)
	}
	return result, rows.Err()
}

func (repository *ResourceRepository) trend(ctx context.Context, filters ResourceFilters, interval time.Duration) ([]ResourceTrendPoint, error) {
	where, arguments := resourceAggregateWhere(filters)
	rows, err := repository.database.QueryContext(ctx, `SELECT toStartOfInterval(bucket, INTERVAL `+performanceIntervalSQL(interval)+`) AS point,
		uniqCombined64Merge(requests),sumMerge(estimated),uniqCombined64IfMerge(failures),
		quantilesTDigestIfMerge(0.5,0.75,0.9,0.95,0.99)(duration_quantiles) AS duration_values,
		toFloat64(duration_values[2]),toFloat64(duration_values[4])
		FROM resource_metrics_1m WHERE `+where+` GROUP BY point ORDER BY point`, arguments...)
	if err != nil {
		return nil, fmt.Errorf("query resource trend: %w", err)
	}
	defer func() { _ = rows.Close() }()
	result := make([]ResourceTrendPoint, 0)
	for rows.Next() {
		var current ResourceTrendPoint
		var quantiles []float32
		var p75, p95 sql.NullFloat64
		if err := rows.Scan(&current.Bucket, &current.Loads, &current.Estimated, &current.Failures, &quantiles, &p75, &p95); err != nil {
			return nil, err
		}
		current.Bucket = current.Bucket.UTC()
		if current.Loads > current.Failures {
			current.FailureRate = resourceRatio(current.Failures, current.Estimated)
			current.P75, current.P95 = nullableFloat(p75), nullableFloat(p95)
		}
		result = append(result, current)
	}
	return result, rows.Err()
}

// Samples lists one resource's stored loads: the newest, the newest failures,
// or the slowest successful ones. It reads rum_events with the sort-key prefix
// (project, event type, time) and a bounded limit.
func (repository *ResourceRepository) Samples(ctx context.Context, requested ResourceFilters) (ResourceSamples, error) {
	ctx = boundedQueryContext(ctx)
	filters, err := NormalizeResourceFilters(requested)
	if err != nil {
		return ResourceSamples{}, err
	}
	if filters.URL == "" {
		return ResourceSamples{}, ErrInvalidResourceFilters
	}
	where := "project_id=? AND event_type='resource' AND timestamp>=? AND timestamp<? AND resource_url=? AND NOT has(ingest_flags,'synthetic')"
	arguments := []any{filters.ProjectID, filters.From, filters.To, filters.URL}
	for _, item := range []struct{ column, value string }{{"environment", filters.Environment}, {"resource_type", filters.Type}} {
		if item.value != "" {
			where += " AND " + item.column + "=?"
			arguments = append(arguments, item.value)
		}
	}
	order := "timestamp DESC,event_id"
	switch filters.Sample {
	case "failed":
		where += " AND NOT resource_success"
	case "slow":
		where += " AND resource_success"
		order = "duration_ms DESC,timestamp DESC,event_id"
	}
	rows, err := repository.database.QueryContext(ctx, `SELECT event_id,timestamp,resource_type,resource_url,resource_host,resource_status,
		resource_success,resource_cache_hit,duration_ms,transfer_size,resource_encoded_body_size,page_url_normalized,route,
		environment,release,browser,browser_version,os,device_type,toString(country),session_id
		FROM rum_events FINAL WHERE `+where+` ORDER BY `+order+fmt.Sprintf(" LIMIT %d", resourceSampleLimit+1), arguments...)
	if err != nil {
		return ResourceSamples{}, fmt.Errorf("query resource samples: %w", err)
	}
	defer func() { _ = rows.Close() }()
	result := ResourceSamples{Samples: make([]ResourceSample, 0)}
	for rows.Next() {
		var current ResourceSample
		if err := rows.Scan(&current.EventID, &current.Timestamp, &current.Type, &current.URL, &current.Host, &current.Status,
			&current.Success, &current.CacheHit, &current.DurationMS, &current.TransferSize, &current.EncodedBodySize,
			&current.PageURL, &current.Route, &current.Environment, &current.Release, &current.Browser, &current.BrowserVersion,
			&current.OS, &current.DeviceType, &current.Country, &current.SessionID); err != nil {
			return ResourceSamples{}, err
		}
		if len(result.Samples) == resourceSampleLimit {
			result.Truncated = true
			break
		}
		current.Timestamp = current.Timestamp.UTC()
		current.PageURL = sanitizeAPIURL(current.PageURL)
		current.Country = strings.Trim(current.Country, "\x00 ")
		result.Samples = append(result.Samples, current)
	}
	return result, rows.Err()
}

func resourceAggregateWhere(filters ResourceFilters) (string, []any) {
	where := "project_id=? AND bucket>=? AND bucket<?"
	arguments := []any{filters.ProjectID, filters.From, filters.To}
	for _, item := range []struct{ column, value string }{{"environment", filters.Environment}, {"resource_type", filters.Type}} {
		if item.value != "" {
			where += " AND " + item.column + "=?"
			arguments = append(arguments, item.value)
		}
	}
	if filters.Search != "" {
		where += " AND (positionCaseInsensitive(url,?)>0 OR positionCaseInsensitive(host,?)>0)"
		arguments = append(arguments, filters.Search, filters.Search)
	}
	return where, arguments
}

type resourceScanner interface{ Scan(...any) error }

// scanResourceStats reads resourceStatsColumns after the leading group keys and
// before an optional trailing count.
func scanResourceStats(scanner resourceScanner, trailing *uint64, leading ...any) (ResourceStats, error) {
	var stats ResourceStats
	var quantiles []float32
	var p50, p75, p95 sql.NullFloat64
	targets := append(leading, &stats.Loads, &stats.Estimated, &stats.Failures, &stats.CacheHits, &stats.SizedLoads, &quantiles, &p50, &p75, &p95, &stats.TransferBytes)
	if trailing != nil {
		targets = append(targets, trailing)
	}
	if err := scanner.Scan(targets...); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ResourceStats{}, nil
		}
		return ResourceStats{}, err
	}
	finishResourceStats(&stats, p50, p75, p95)
	return stats, nil
}

// finishResourceStats derives the ratios. Successful sampled loads are the
// denominator of the cache hit rate and the average transfer size; with none,
// both and the quantiles stay null rather than reading as zero.
func finishResourceStats(stats *ResourceStats, p50, p75, p95 sql.NullFloat64) {
	successes := uint64(0)
	if stats.Loads > stats.Failures {
		successes = stats.Loads - stats.Failures
	}
	stats.Sufficient = successes >= minimumResourceSamples
	if successes == 0 {
		return
	}
	stats.FailureRate = resourceRatio(stats.Failures, stats.Estimated)
	stats.P50, stats.P75, stats.P95 = nullableFloat(p50), nullableFloat(p75), nullableFloat(p95)
	if stats.SizedLoads == 0 {
		return
	}
	cacheRate := min(float64(stats.CacheHits)/float64(stats.SizedLoads), 1)
	average := float64(stats.TransferBytes) / float64(stats.SizedLoads)
	stats.CacheHitRate, stats.AvgTransferBytes = &cacheRate, &average
}

func resourceRatio(failures uint64, estimated float64) *float64 {
	if estimated <= 0 {
		return nil
	}
	rate := min(float64(failures)/estimated, 1)
	return &rate
}
