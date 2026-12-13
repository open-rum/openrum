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
	resourceCountryLimit     = 50
	resourceRouteLimit       = 5
	// resourceSampleCountryLimit bounds one resource's countries, like the
	// dimension facets of an API endpoint or a route.
	resourceSampleCountryLimit = 10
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
	SummaryOnly bool // Previous-period comparisons need just the five aggregate metrics.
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
	// Country narrows to one ISO 3166 alpha-2 code. The overview's summary,
	// trend and types then read resource_country_1m, which has no url, so a
	// search there matches the host only; samples filter the raw rows.
	Country string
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

// ResourceCountry is one country's share of the loads. "ZZ" is unknown.
type ResourceCountry struct {
	Country string `json:"country"`
	ResourceStats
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
	// Countries ranks countries by estimated loads, ignoring the country filter
	// so the selected one stays comparable with the rest.
	Countries []ResourceCountry `json:"countries"`
	// TopSlow and TopFailing are per url and therefore not narrowed by country.
	TopSlow    []ResourceRow `json:"topSlow"`
	TopFailing []ResourceRow `json:"topFailing"`
	// Country echoes the country filter, when one was applied.
	Country string `json:"country,omitempty"`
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
	// Summary is the resource's aggregate over the range, so a drawer opened
	// from anywhere shows it; nil when the resource has no loads.
	Summary *ResourceRow `json:"summary"`
	// Countries are the resource's top countries, read from its raw loads. They
	// ignore the country filter so the selected one can be compared.
	Countries []ResourceCountry `json:"countries"`
	// Routes are the pages that loaded the resource most (in the selected country).
	Routes []ResourceRoute `json:"routes"`
	// Trend is the resource over the range, IntervalSeconds apart.
	Trend           []ResourceTrendPoint `json:"trend"`
	IntervalSeconds int64                `json:"intervalSeconds"`
}

// ResourceRoute is one page's share of a resource's stored loads.
type ResourceRoute struct {
	Route    string   `json:"route"`
	Loads    uint64   `json:"loads"`
	Failures uint64   `json:"failures"`
	P95      *float64 `json:"p95"`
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
	filters.Country = strings.ToUpper(strings.TrimSpace(filters.Country))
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
		!knownSort || !knownType || !knownSample || !validResourceCountry(filters.Country) ||
		containsControl(filters.Environment+filters.Search+filters.URL) {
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
	result.Country = filters.Country
	table, where, arguments := resourceSource(filters)
	row := repository.database.QueryRowContext(ctx, `SELECT `+resourceStatsColumns+`
		FROM `+table+` WHERE `+where, arguments...)
	if result.Summary.ResourceStats, err = scanResourceStats(row, nil); err != nil {
		return ResourceOverview{}, fmt.Errorf("query resource summary: %w", err)
	}
	if filters.SummaryOnly {
		return result, nil
	}
	// The number of distinct resources needs url, which only the main rollup keeps.
	mainWhere, mainArguments := resourceAggregateWhere(filters)
	if err := repository.database.QueryRowContext(ctx, `SELECT uniq(resource_type,url) FROM resource_metrics_1m WHERE `+mainWhere,
		mainArguments...).Scan(&result.Summary.Resources); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return ResourceOverview{}, fmt.Errorf("count resources: %w", err)
	}
	if result.Trend, err = repository.trend(ctx, filters, interval); err != nil {
		return ResourceOverview{}, err
	}
	if result.Types, err = repository.types(ctx, filters); err != nil {
		return ResourceOverview{}, err
	}
	if result.Countries, err = repository.countries(ctx, filters); err != nil {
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
	table, where, arguments := resourceSource(filters)
	rows, err := repository.database.QueryContext(ctx, `SELECT resource_type,`+resourceStatsColumns+`
		FROM `+table+` WHERE `+where+` GROUP BY resource_type ORDER BY estimated_loads DESC,resource_type`, arguments...)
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
	table, where, arguments := resourceSource(filters)
	rows, err := repository.database.QueryContext(ctx, `SELECT toStartOfInterval(bucket, INTERVAL `+performanceIntervalSQL(interval)+`) AS point,
		uniqCombined64Merge(requests),sumMerge(estimated),uniqCombined64IfMerge(failures),
		quantilesTDigestIfMerge(0.5,0.75,0.9,0.95,0.99)(duration_quantiles) AS duration_values,
		toFloat64(duration_values[2]),toFloat64(duration_values[4])
		FROM `+table+` WHERE `+where+` GROUP BY point ORDER BY point`, arguments...)
	if err != nil {
		return nil, fmt.Errorf("query resource trend: %w", err)
	}
	return scanResourceTrend(rows)
}

func scanResourceTrend(rows *sql.Rows) ([]ResourceTrendPoint, error) {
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
	// Every country of the resource, so the drawer can compare them while one is selected.
	countryWhere, countryArguments := where, append([]any(nil), arguments...)
	if filters.Country != "" {
		where += " AND country=?"
		arguments = append(arguments, filters.Country)
	}
	// The resource as a whole (in the selected country), before the sample kind narrows the rows.
	resourceWhere, resourceArguments := where, append([]any(nil), arguments...)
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
	if err := rows.Err(); err != nil {
		return ResourceSamples{}, err
	}
	if result.Summary, err = repository.resourceSummary(ctx, filters); err != nil {
		return ResourceSamples{}, err
	}
	if result.Countries, err = repository.resourceCountries(ctx, countryWhere, countryArguments); err != nil {
		return ResourceSamples{}, err
	}
	if result.Routes, err = repository.resourceRoutes(ctx, resourceWhere, resourceArguments); err != nil {
		return ResourceSamples{}, err
	}
	interval := ConsoleSeriesInterval(filters.To.Sub(filters.From), time.Minute)
	result.IntervalSeconds = int64(interval / time.Second)
	if result.Trend, err = repository.resourceTrend(ctx, filters, interval); err != nil {
		return ResourceSamples{}, err
	}
	return result, nil
}

// resourceTrend is one resource's loads, failures and P95 over the range, from
// resource_metrics_1m (so it covers every country, like the summary).
func (repository *ResourceRepository) resourceTrend(ctx context.Context, filters ResourceFilters, interval time.Duration) ([]ResourceTrendPoint, error) {
	filters.Search, filters.Country = "", ""
	where, arguments := resourceAggregateWhere(filters)
	rows, err := repository.database.QueryContext(ctx, `SELECT toStartOfInterval(bucket, INTERVAL `+performanceIntervalSQL(interval)+`) AS point,
		uniqCombined64Merge(requests),sumMerge(estimated),uniqCombined64IfMerge(failures),
		quantilesTDigestIfMerge(0.5,0.75,0.9,0.95,0.99)(duration_quantiles) AS duration_values,
		toFloat64(duration_values[2]),toFloat64(duration_values[4])
		FROM resource_metrics_1m WHERE `+where+` AND url=? GROUP BY point ORDER BY point`, append(arguments, filters.URL)...)
	if err != nil {
		return nil, fmt.Errorf("query resource trend: %w", err)
	}
	return scanResourceTrend(rows)
}

// resourceRoutes are the pages that loaded the resource most, from its raw loads.
func (repository *ResourceRepository) resourceRoutes(ctx context.Context, where string, arguments []any) ([]ResourceRoute, error) {
	rows, err := repository.database.QueryContext(ctx, `SELECT if(route!='',route,page_url_normalized) AS page,
		count() AS loaded_rows,countIf(NOT resource_success),
		toFloat64(quantileTDigestIf(0.95)(duration_ms,resource_success AND isFinite(duration_ms) AND duration_ms>=0)),
		countIf(resource_success)
		FROM rum_events WHERE `+where+fmt.Sprintf(` GROUP BY page ORDER BY loaded_rows DESC,page LIMIT %d`, resourceRouteLimit), arguments...)
	if err != nil {
		return nil, fmt.Errorf("query resource routes: %w", err)
	}
	defer func() { _ = rows.Close() }()
	result := make([]ResourceRoute, 0)
	for rows.Next() {
		var current ResourceRoute
		var p95 sql.NullFloat64
		var successes uint64
		if err := rows.Scan(&current.Route, &current.Loads, &current.Failures, &p95, &successes); err != nil {
			return nil, err
		}
		if successes > 0 {
			current.P95 = nullableFloat(p95)
		}
		current.Route = sanitizeAPIURL(current.Route)
		result = append(result, current)
	}
	return result, rows.Err()
}

// countries ranks the countries of the filtered loads from resource_country_1m.
func (repository *ResourceRepository) countries(ctx context.Context, filters ResourceFilters) ([]ResourceCountry, error) {
	_, where, arguments := resourceSource(ResourceFilters{
		ProjectID: filters.ProjectID, From: filters.From, To: filters.To, Environment: filters.Environment,
		Type: filters.Type, Search: filters.Search, Country: "*",
	})
	rows, err := repository.database.QueryContext(ctx, `SELECT toString(country),`+resourceStatsColumns+`
		FROM resource_country_1m WHERE `+where+fmt.Sprintf(` GROUP BY country ORDER BY estimated_loads DESC,country LIMIT %d`, resourceCountryLimit),
		arguments...)
	if err != nil {
		return nil, fmt.Errorf("query resource countries: %w", err)
	}
	return scanResourceCountries(rows)
}

// resourceSummary aggregates one resource over the range from the rollup.
func (repository *ResourceRepository) resourceSummary(ctx context.Context, filters ResourceFilters) (*ResourceRow, error) {
	filters.Search, filters.Country = "", ""
	where, arguments := resourceAggregateWhere(filters)
	row := repository.database.QueryRowContext(ctx, `SELECT resource_type,any(host),url,`+resourceStatsColumns+`
		FROM resource_metrics_1m WHERE `+where+` AND url=? GROUP BY resource_type,url ORDER BY estimated_loads DESC LIMIT 1`,
		append(arguments, filters.URL)...)
	var summary ResourceRow
	stats, err := scanResourceStats(row, nil, &summary.Type, &summary.Host, &summary.URL)
	if err != nil {
		return nil, fmt.Errorf("query resource summary: %w", err)
	}
	if summary.URL == "" {
		return nil, nil
	}
	summary.ResourceStats = stats
	return &summary, nil
}

// resourceCountries is one resource's top countries, from its raw loads (a
// single-entity drill-down, like an API endpoint's or a route's dimensions).
func (repository *ResourceRepository) resourceCountries(ctx context.Context, where string, arguments []any) ([]ResourceCountry, error) {
	rows, err := repository.database.QueryContext(ctx, `SELECT toString(country) AS country_code,
		count() AS loaded_rows,sum(1.0/greatest(toFloat64(sample_rate),0.000001)) AS estimated_loads,
		countIf(NOT resource_success) AS failed_loads,countIf(resource_success AND resource_cache_hit AND resource_encoded_body_size>0),
		countIf(resource_success AND resource_encoded_body_size>0) AS sized_rows,
		quantilesTDigestIf(0.5,0.75,0.9,0.95,0.99)(duration_ms,resource_success AND isFinite(duration_ms) AND duration_ms>=0) AS duration_values,
		toFloat64(duration_values[1]),toFloat64(duration_values[2]),toFloat64(duration_values[4]),
		sumIf(transfer_size,resource_success AND resource_encoded_body_size>0)
		FROM rum_events WHERE `+where+fmt.Sprintf(` GROUP BY country_code ORDER BY estimated_loads DESC,country_code LIMIT %d`, resourceSampleCountryLimit),
		arguments...)
	if err != nil {
		return nil, fmt.Errorf("query resource sample countries: %w", err)
	}
	return scanResourceCountries(rows)
}

func scanResourceCountries(rows *sql.Rows) ([]ResourceCountry, error) {
	defer func() { _ = rows.Close() }()
	result := make([]ResourceCountry, 0)
	for rows.Next() {
		var current ResourceCountry
		stats, err := scanResourceStats(rows, nil, &current.Country)
		if err != nil {
			return nil, err
		}
		current.ResourceStats = stats
		current.Country = strings.Trim(current.Country, "\x00 ")
		if current.Country == "" {
			current.Country = "ZZ"
		}
		result = append(result, current)
	}
	return result, rows.Err()
}

// resourceSource picks the rollup the summary, trend and types read: the
// country rollup when a country is selected, whose search matches the host.
// Country "*" selects the country rollup without narrowing to one country.
func resourceSource(filters ResourceFilters) (string, string, []any) {
	if filters.Country == "" {
		where, arguments := resourceAggregateWhere(filters)
		return "resource_metrics_1m", where, arguments
	}
	where := "project_id=? AND bucket>=? AND bucket<?"
	arguments := []any{filters.ProjectID, filters.From, filters.To}
	for _, item := range []struct{ column, value string }{{"environment", filters.Environment}, {"resource_type", filters.Type}} {
		if item.value != "" {
			where += " AND " + item.column + "=?"
			arguments = append(arguments, item.value)
		}
	}
	if filters.Country != "*" {
		where += " AND country=?"
		arguments = append(arguments, filters.Country)
	}
	if filters.Search != "" {
		where += " AND positionCaseInsensitive(host,?)>0"
		arguments = append(arguments, filters.Search)
	}
	return "resource_country_1m", where, arguments
}

func validResourceCountry(value string) bool {
	if value == "" {
		return true
	}
	return len(value) == 2 && value[0] >= 'A' && value[0] <= 'Z' && value[1] >= 'A' && value[1] <= 'Z'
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
