package query

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"openrum/internal/event"
	"openrum/internal/geo"
)

var ErrInvalidRealtimeFilters = errors.New("invalid realtime filters")

const (
	RealtimeWindow               = 30 * time.Minute
	RealtimeOnlineWindow         = 5 * time.Minute
	RealtimeErrorPulseWindow     = 1 * time.Minute
	RealtimeCoordinateQueryLimit = 5000
	RealtimeMaxPoints            = 500
	RealtimeTopListLimit         = 10
	RealtimeFeedDefaultLimit     = 60
	RealtimeFeedMaxLimit         = 100
	RealtimeLocationFeedLimit    = 15
	RealtimeFilterOptionsLimit   = 40
)

var defaultRealtimeSummaryEventTypes = []string{
	string(event.EventTypePageView),
	string(event.EventTypeCustom),
	string(event.EventTypeError),
}

var allowedRealtimeFeedEventTypes = map[string]struct{}{
	string(event.EventTypePageView): {},
	string(event.EventTypeError):    {},
	string(event.EventTypeCustom):   {},
	string(event.EventTypeAPI):      {},
	string(event.EventTypeLog):      {},
}

type RealtimeFilters struct {
	ProjectID   uuid.UUID
	Environment string
	Country     string
	Referrer    string
	EventTypes  []string
	Limit       int
	Now         time.Time
}

type RealtimeLocationRef struct {
	Country     string  `json:"country"`
	City        string  `json:"city,omitempty"`
	Latitude    float64 `json:"latitude,omitempty"`
	Longitude   float64 `json:"longitude,omitempty"`
	Approximate bool    `json:"approximate"`
}

type RealtimeGeoPoint struct {
	ID           string                `json:"id"`
	Country      string                `json:"country"`
	City         string                `json:"city,omitempty"`
	Latitude     float64               `json:"latitude"`
	Longitude    float64               `json:"longitude"`
	Sessions     uint64                `json:"sessions"`
	RecentErrors uint64                `json:"recentErrors"`
	Approximate  bool                  `json:"approximate"`
	ClusterSize  int                   `json:"clusterSize,omitempty"`
	Locations    []RealtimeLocationRef `json:"locations"`
}

type RealtimeMinuteBucket struct {
	Bucket    time.Time `json:"bucket"`
	Sessions  uint64    `json:"sessions"`
	PageViews uint64    `json:"pageViews"`
	Errors    uint64    `json:"errors"`
}

type RealtimeRankItem struct {
	Label    string `json:"label"`
	Sessions uint64 `json:"sessions"`
	Count    uint64 `json:"count"`
}

type RealtimeFilterOptions struct {
	Environments []string `json:"environments"`
	Countries    []string `json:"countries"`
	Referrers    []string `json:"referrers"`
}

type RealtimeSummary struct {
	From            time.Time              `json:"from"`
	To              time.Time              `json:"to"`
	IntervalSeconds int                    `json:"intervalSeconds"`
	OnlineSessions  uint64                 `json:"onlineSessions"`
	ActiveSessions  uint64                 `json:"activeSessions"`
	RecentErrors    uint64                 `json:"recentErrors"`
	Revenue         float64                `json:"revenue"`
	RevenueCurrency string                 `json:"revenueCurrency,omitempty"`
	ExactCityMode   bool                   `json:"exactCityMode"`
	Histogram       []RealtimeMinuteBucket `json:"histogram"`
	Points          []RealtimeGeoPoint     `json:"points"`
	TopPages        []RealtimeRankItem     `json:"topPages"`
	TopSources      []RealtimeRankItem     `json:"topSources"`
	FilterOptions   RealtimeFilterOptions  `json:"filterOptions"`
}

type RealtimeFeedItem struct {
	ID           string    `json:"id"`
	Timestamp    time.Time `json:"timestamp"`
	EventType    string    `json:"eventType"`
	Environment  string    `json:"environment"`
	SessionID    string    `json:"sessionId"`
	UserLabel    string    `json:"userLabel,omitempty"`
	Country      string    `json:"country"`
	City         string    `json:"city,omitempty"`
	Route        string    `json:"route,omitempty"`
	PageURL      string    `json:"pageUrl,omitempty"`
	Referrer     string    `json:"referrer,omitempty"`
	Browser      string    `json:"browser,omitempty"`
	OS           string    `json:"os,omitempty"`
	DeviceType   string    `json:"deviceType,omitempty"`
	ErrorType    string    `json:"errorType,omitempty"`
	ErrorMessage string    `json:"errorMessage,omitempty"`
	CustomName   string    `json:"customName,omitempty"`
	Amount       float64   `json:"amount,omitempty"`
	APIMethod    string    `json:"apiMethod,omitempty"`
	APIStatus    uint16    `json:"apiStatus,omitempty"`
	LogLevel     string    `json:"logLevel,omitempty"`
	LogMessage   string    `json:"logMessage,omitempty"`
}

type RealtimeFeed struct {
	From  time.Time          `json:"from"`
	To    time.Time          `json:"to"`
	Items []RealtimeFeedItem `json:"items"`
}

type RealtimeLocationFilters struct {
	RealtimeFilters
	TargetCountry string
	TargetCity    string
	Approximate   bool
}

type RealtimeLocationDetail struct {
	From           time.Time          `json:"from"`
	To             time.Time          `json:"to"`
	Country        string             `json:"country"`
	City           string             `json:"city,omitempty"`
	Approximate    bool               `json:"approximate"`
	ActiveSessions uint64             `json:"activeSessions"`
	OnlineSessions uint64             `json:"onlineSessions"`
	RecentErrors   uint64             `json:"recentErrors"`
	TopPages       []RealtimeRankItem `json:"topPages"`
	TopSources     []RealtimeRankItem `json:"topSources"`
	RecentEvents   []RealtimeFeedItem `json:"recentEvents"`
}

type RealtimeRepository struct {
	database *sql.DB
}

func NewRealtimeRepository(database *sql.DB) *RealtimeRepository {
	return &RealtimeRepository{database: database}
}

// NormalizeRealtimeFilters validates and normalizes realtime filter inputs.
func NormalizeRealtimeFilters(filters RealtimeFilters) (RealtimeFilters, error) {
	if filters.ProjectID == uuid.Nil {
		return RealtimeFilters{}, ErrInvalidRealtimeFilters
	}
	filters.Environment = strings.TrimSpace(filters.Environment)
	filters.Country = strings.ToUpper(strings.TrimSpace(filters.Country))
	filters.Referrer = strings.TrimSpace(strings.ToLower(filters.Referrer))
	if !boundedQueryDimension(filters.Environment, 64) ||
		!boundedQueryDimension(filters.Country, 2) ||
		!boundedQueryDimension(filters.Referrer, 256) {
		return RealtimeFilters{}, ErrInvalidRealtimeFilters
	}
	if filters.Country != "" && len(filters.Country) != 2 {
		return RealtimeFilters{}, ErrInvalidRealtimeFilters
	}
	if filters.Limit == 0 {
		filters.Limit = RealtimeFeedDefaultLimit
	}
	if filters.Limit < 1 || filters.Limit > RealtimeFeedMaxLimit {
		return RealtimeFilters{}, ErrInvalidRealtimeFilters
	}
	if len(filters.EventTypes) == 0 {
		filters.EventTypes = append([]string(nil), defaultRealtimeSummaryEventTypes...)
	} else {
		cleaned := make([]string, 0, len(filters.EventTypes))
		seen := make(map[string]struct{}, len(filters.EventTypes))
		for _, raw := range filters.EventTypes {
			kind := strings.ToLower(strings.TrimSpace(raw))
			if kind == "" {
				continue
			}
			if _, ok := allowedRealtimeFeedEventTypes[kind]; !ok {
				return RealtimeFilters{}, ErrInvalidRealtimeFilters
			}
			if _, dup := seen[kind]; dup {
				continue
			}
			seen[kind] = struct{}{}
			cleaned = append(cleaned, kind)
		}
		if len(cleaned) == 0 {
			return RealtimeFilters{}, ErrInvalidRealtimeFilters
		}
		filters.EventTypes = cleaned
	}
	if filters.Now.IsZero() {
		filters.Now = time.Now().UTC()
	} else {
		filters.Now = filters.Now.UTC()
	}
	return filters, nil
}

func buildRealtimeCommonClause(filters RealtimeFilters, eventTypes []string, from, to time.Time) (string, []any) {
	placeholders := make([]string, len(eventTypes))
	args := make([]any, 0, 6+len(eventTypes))
	args = append(args, filters.ProjectID.String())
	for i, kind := range eventTypes {
		placeholders[i] = "?"
		args = append(args, kind)
	}
	args = append(args, from, to)

	var builder strings.Builder
	builder.WriteString("project_id = ? AND event_type IN (")
	builder.WriteString(strings.Join(placeholders, ", "))
	builder.WriteString(") AND timestamp >= ? AND timestamp <= ?")

	if filters.Environment != "" {
		builder.WriteString(" AND environment = ?")
		args = append(args, filters.Environment)
	}
	if filters.Country != "" {
		builder.WriteString(" AND toString(country) = ?")
		args = append(args, filters.Country)
	}
	if filters.Referrer != "" {
		builder.WriteString(" AND lower(domainWithoutWWW(referrer)) = ?")
		args = append(args, filters.Referrer)
	}
	return builder.String(), args
}

// Summary fetches all real-time overview panels in parallel using bounded
// sort-key-pruned queries over the last 30 minutes of rum_events.
func (repository *RealtimeRepository) Summary(ctx context.Context, raw RealtimeFilters) (RealtimeSummary, error) {
	filters, err := NormalizeRealtimeFilters(raw)
	if err != nil {
		return RealtimeSummary{}, err
	}
	to := filters.Now
	from := to.Add(-RealtimeWindow)
	onlineFrom := to.Add(-RealtimeOnlineWindow)
	errorPulseFrom := to.Add(-RealtimeErrorPulseWindow)

	qctx, cancel := context.WithCancel(boundedQueryContext(ctx))
	defer cancel()

	var (
		wg             sync.WaitGroup
		mu             sync.Mutex
		firstErr       error
		onlineSessions uint64
		activeSessions uint64
		recentErrors   uint64
		revenue        float64
		histogram      []RealtimeMinuteBucket
		points         []RealtimeGeoPoint
		exactCityMode  bool
		topPages       []RealtimeRankItem
		topSources     []RealtimeRankItem
		filterOptions  RealtimeFilterOptions
	)

	recordErr := func(e error) {
		if e == nil {
			return
		}
		mu.Lock()
		if firstErr == nil {
			firstErr = e
			cancel()
		}
		mu.Unlock()
	}

	wg.Add(5)
	go func() {
		defer wg.Done()
		online, active, errs, rev, qErr := repository.queryHeadlineCounts(qctx, filters, from, to, onlineFrom, errorPulseFrom)
		if qErr != nil {
			recordErr(qErr)
			return
		}
		mu.Lock()
		onlineSessions, activeSessions, recentErrors, revenue = online, active, errs, rev
		mu.Unlock()
	}()
	go func() {
		defer wg.Done()
		buckets, qErr := repository.queryHistogram(qctx, filters, from, to)
		if qErr != nil {
			recordErr(qErr)
			return
		}
		mu.Lock()
		histogram = buckets
		mu.Unlock()
	}()
	go func() {
		defer wg.Done()
		pts, exact, qErr := repository.queryGeoPoints(qctx, filters, from, to, errorPulseFrom)
		if qErr != nil {
			recordErr(qErr)
			return
		}
		mu.Lock()
		points, exactCityMode = pts, exact
		mu.Unlock()
	}()
	go func() {
		defer wg.Done()
		pages, sources, qErr := repository.queryTopRankings(qctx, filters, from, to)
		if qErr != nil {
			recordErr(qErr)
			return
		}
		mu.Lock()
		topPages, topSources = pages, sources
		mu.Unlock()
	}()
	go func() {
		defer wg.Done()
		opts, qErr := repository.queryFilterOptions(qctx, filters, from, to)
		if qErr != nil {
			recordErr(qErr)
			return
		}
		mu.Lock()
		filterOptions = opts
		mu.Unlock()
	}()

	wg.Wait()
	if firstErr != nil {
		return RealtimeSummary{}, firstErr
	}
	return RealtimeSummary{
		From:            from,
		To:              to,
		IntervalSeconds: 60,
		OnlineSessions:  onlineSessions,
		ActiveSessions:  activeSessions,
		RecentErrors:    recentErrors,
		Revenue:         revenue,
		ExactCityMode:   exactCityMode,
		Histogram:       histogram,
		Points:          points,
		TopPages:        topPages,
		TopSources:      topSources,
		FilterOptions:   filterOptions,
	}, nil
}

func (repository *RealtimeRepository) queryHeadlineCounts(
	ctx context.Context,
	filters RealtimeFilters,
	from, to, onlineFrom, errorPulseFrom time.Time,
) (uint64, uint64, uint64, float64, error) {
	where, whereArgs := buildRealtimeCommonClause(filters, defaultRealtimeSummaryEventTypes, from, to)
	sqlText := fmt.Sprintf(`
SELECT
	uniqIf(session_id, timestamp >= ?) AS online_sessions,
	uniq(session_id) AS active_sessions,
	countIf(event_type = 'error' AND timestamp >= ?) AS recent_errors,
	sumIf(
		if(mapContains(measurements, 'amount'), measurements['amount'], measurements['revenue']),
		event_type = 'custom' AND custom_name = 'purchase' AND (mapContains(measurements, 'amount') OR mapContains(measurements, 'revenue'))
	) AS revenue
FROM rum_events
WHERE %s`, where)
	args := append([]any{onlineFrom, errorPulseFrom}, whereArgs...)
	var online, active, recentErrs uint64
	var revenue float64
	if err := repository.database.QueryRowContext(ctx, sqlText, args...).Scan(&online, &active, &recentErrs, &revenue); err != nil {
		return 0, 0, 0, 0, fmt.Errorf("query realtime headline counts: %w", err)
	}
	return online, active, recentErrs, revenue, nil
}

func (repository *RealtimeRepository) queryHistogram(
	ctx context.Context,
	filters RealtimeFilters,
	from, to time.Time,
) ([]RealtimeMinuteBucket, error) {
	where, whereArgs := buildRealtimeCommonClause(filters, defaultRealtimeSummaryEventTypes, from, to)
	sqlText := fmt.Sprintf(`
SELECT
	toStartOfMinute(timestamp) AS bucket,
	uniq(session_id) AS sessions,
	countIf(event_type = 'page_view') AS page_views,
	countIf(event_type = 'error') AS errors
FROM rum_events
WHERE %s
GROUP BY bucket
ORDER BY bucket ASC`, where)
	rows, err := repository.database.QueryContext(ctx, sqlText, whereArgs...)
	if err != nil {
		return nil, fmt.Errorf("query realtime histogram: %w", err)
	}
	defer func() { _ = rows.Close() }()

	byMinute := make(map[int64]RealtimeMinuteBucket, 31)
	for rows.Next() {
		var bucket RealtimeMinuteBucket
		if scanErr := rows.Scan(&bucket.Bucket, &bucket.Sessions, &bucket.PageViews, &bucket.Errors); scanErr != nil {
			return nil, fmt.Errorf("scan realtime histogram: %w", scanErr)
		}
		bucket.Bucket = bucket.Bucket.UTC().Truncate(time.Minute)
		byMinute[bucket.Bucket.Unix()] = bucket
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate realtime histogram: %w", err)
	}

	// Build a dense 30-minute timeline ending at the current minute bucket.
	endMinute := to.UTC().Truncate(time.Minute)
	startMinute := endMinute.Add(-29 * time.Minute)
	buckets := make([]RealtimeMinuteBucket, 0, 30)
	for minute := startMinute; !minute.After(endMinute); minute = minute.Add(time.Minute) {
		if existing, ok := byMinute[minute.Unix()]; ok {
			buckets = append(buckets, existing)
		} else {
			buckets = append(buckets, RealtimeMinuteBucket{Bucket: minute})
		}
	}
	return buckets, nil
}

func (repository *RealtimeRepository) queryGeoPoints(
	ctx context.Context,
	filters RealtimeFilters,
	from, to, errorPulseFrom time.Time,
) ([]RealtimeGeoPoint, bool, error) {
	where, whereArgs := buildRealtimeCommonClause(filters, defaultRealtimeSummaryEventTypes, from, to)
	sqlText := fmt.Sprintf(`
SELECT
	toString(country) AS country,
	toString(city) AS city,
	if(latitude = 0 AND longitude = 0, toUInt8(modulo(cityHash64(session_id), 8)), toUInt8(255)) AS fallback_slot,
	round(toFloat64(latitude), 2) AS lat,
	round(toFloat64(longitude), 2) AS lon,
	uniq(session_id) AS sessions,
	countIf(event_type = 'error' AND timestamp >= ?) AS recent_errors
FROM rum_events
WHERE %s
  AND toString(country) != ''
  AND toString(country) != 'ZZ'
GROUP BY country, city, fallback_slot, lat, lon
ORDER BY sessions DESC
LIMIT %d`, where, RealtimeCoordinateQueryLimit)
	args := append([]any{errorPulseFrom}, whereArgs...)
	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, false, fmt.Errorf("query realtime geo points: %w", err)
	}
	defer func() { _ = rows.Close() }()

	rawPoints := make([]RealtimeGeoPoint, 0, 64)
	exactCityMode := false
	for rows.Next() {
		var (
			country      string
			city         string
			fallbackSlot uint8
			lat          float64
			lon          float64
			sessions     uint64
			recentErrs   uint64
		)
		if scanErr := rows.Scan(&country, &city, &fallbackSlot, &lat, &lon, &sessions, &recentErrs); scanErr != nil {
			return nil, false, fmt.Errorf("scan realtime geo point: %w", scanErr)
		}
		country = geo.Normalize(country)
		if country == geo.Unknown {
			continue
		}
		approximate := false
		if fallbackSlot == 255 && geo.ValidCoordinates(float32(lat), float32(lon)) {
			exactCityMode = true
		} else {
			fallbackLat, fallbackLon, ok := ResolveCountryHotspot(country, fallbackSlot)
			if !ok {
				continue
			}
			lat, lon = fallbackLat, fallbackLon
			city = ""
			approximate = true
		}
		rawPoints = append(rawPoints, RealtimeGeoPoint{
			Country:      country,
			City:         city,
			Latitude:     lat,
			Longitude:    lon,
			Sessions:     sessions,
			RecentErrors: recentErrs,
			Approximate:  approximate,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, false, fmt.Errorf("iterate realtime geo points: %w", err)
	}
	return ClusterRealtimePoints(rawPoints, RealtimeMaxPoints), exactCityMode, nil
}

func (repository *RealtimeRepository) queryTopRankings(
	ctx context.Context,
	filters RealtimeFilters,
	from, to time.Time,
) ([]RealtimeRankItem, []RealtimeRankItem, error) {
	pageTypes := []string{string(event.EventTypePageView)}
	where, whereArgs := buildRealtimeCommonClause(filters, pageTypes, from, to)

	pagesSQL := fmt.Sprintf(`
SELECT
	if(route != '', route, page_url_normalized) AS label,
	uniq(session_id) AS sessions,
	count() AS total
FROM rum_events
WHERE %s
  AND if(route != '', route, page_url_normalized) != ''
GROUP BY label
ORDER BY sessions DESC, total DESC
LIMIT %d`, where, RealtimeTopListLimit)
	pages, err := repository.scanRankItems(ctx, pagesSQL, whereArgs...)
	if err != nil {
		return nil, nil, fmt.Errorf("query realtime top pages: %w", err)
	}

	sourcesSQL := fmt.Sprintf(`
SELECT
	lower(domainWithoutWWW(referrer)) AS label,
	uniq(session_id) AS sessions,
	count() AS total
FROM rum_events
WHERE %s
  AND referrer != ''
  AND lower(domainWithoutWWW(referrer)) != ''
GROUP BY label
ORDER BY sessions DESC, total DESC
LIMIT %d`, where, RealtimeTopListLimit)
	sources, err := repository.scanRankItems(ctx, sourcesSQL, whereArgs...)
	if err != nil {
		return nil, nil, fmt.Errorf("query realtime top sources: %w", err)
	}
	return pages, sources, nil
}

func (repository *RealtimeRepository) scanRankItems(ctx context.Context, sqlText string, args ...any) ([]RealtimeRankItem, error) {
	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	items := make([]RealtimeRankItem, 0, RealtimeTopListLimit)
	for rows.Next() {
		var item RealtimeRankItem
		if scanErr := rows.Scan(&item.Label, &item.Sessions, &item.Count); scanErr != nil {
			return nil, scanErr
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (repository *RealtimeRepository) queryFilterOptions(
	ctx context.Context,
	filters RealtimeFilters,
	from, to time.Time,
) (RealtimeFilterOptions, error) {
	// Scope filter dropdowns to the project + 30m window without applying the
	// user's current country/referrer filter so they can switch freely.
	baseFilters := RealtimeFilters{ProjectID: filters.ProjectID}
	where, whereArgs := buildRealtimeCommonClause(baseFilters, defaultRealtimeSummaryEventTypes, from, to)
	sqlText := fmt.Sprintf(`
SELECT kind, value
FROM (
	SELECT 'environment' AS kind, environment AS value, count() AS c
	FROM rum_events WHERE %s AND environment != ''
	GROUP BY environment ORDER BY c DESC LIMIT %d
	UNION ALL
	SELECT 'country' AS kind, toString(country) AS value, count() AS c
	FROM rum_events WHERE %s AND toString(country) != '' AND toString(country) != 'ZZ'
	GROUP BY country ORDER BY c DESC LIMIT %d
	UNION ALL
	SELECT 'referrer' AS kind, lower(domainWithoutWWW(referrer)) AS value, count() AS c
	FROM rum_events WHERE %s AND referrer != '' AND lower(domainWithoutWWW(referrer)) != ''
	GROUP BY value ORDER BY c DESC LIMIT %d
)`, where, RealtimeFilterOptionsLimit, where, RealtimeFilterOptionsLimit, where, RealtimeFilterOptionsLimit)
	args := make([]any, 0, len(whereArgs)*3)
	args = append(args, whereArgs...)
	args = append(args, whereArgs...)
	args = append(args, whereArgs...)

	rows, err := repository.database.QueryContext(ctx, sqlText, args...)
	if err != nil {
		return RealtimeFilterOptions{}, fmt.Errorf("query realtime filter options: %w", err)
	}
	defer func() { _ = rows.Close() }()

	opts := RealtimeFilterOptions{
		Environments: []string{},
		Countries:    []string{},
		Referrers:    []string{},
	}
	for rows.Next() {
		var kind, val string
		if scanErr := rows.Scan(&kind, &val); scanErr != nil {
			return RealtimeFilterOptions{}, fmt.Errorf("scan realtime filter options: %w", scanErr)
		}
		switch kind {
		case "environment":
			opts.Environments = append(opts.Environments, val)
		case "country":
			opts.Countries = append(opts.Countries, val)
		case "referrer":
			opts.Referrers = append(opts.Referrers, val)
		}
	}
	return opts, rows.Err()
}

// Feed returns the latest narrow-column events in the 30-minute realtime window.
func (repository *RealtimeRepository) Feed(ctx context.Context, raw RealtimeFilters) (RealtimeFeed, error) {
	filters, err := NormalizeRealtimeFilters(raw)
	if err != nil {
		return RealtimeFeed{}, err
	}
	to := filters.Now
	from := to.Add(-RealtimeWindow)
	qctx := boundedQueryContext(ctx)
	items, err := repository.queryFeedRows(qctx, filters, filters.EventTypes, from, to, "", "", filters.Limit)
	if err != nil {
		return RealtimeFeed{}, err
	}
	return RealtimeFeed{From: from, To: to, Items: items}, nil
}

func (repository *RealtimeRepository) queryFeedRows(
	ctx context.Context,
	filters RealtimeFilters,
	eventTypes []string,
	from, to time.Time,
	targetCountry, targetCity string,
	limit int,
) ([]RealtimeFeedItem, error) {
	where, whereArgs := buildRealtimeCommonClause(filters, eventTypes, from, to)
	extra := ""
	if targetCountry != "" {
		extra += " AND toString(country) = ?"
		whereArgs = append(whereArgs, targetCountry)
	}
	if targetCity != "" {
		extra += " AND toString(city) = ?"
		whereArgs = append(whereArgs, targetCity)
	}
	sqlText := fmt.Sprintf(`
SELECT
	toString(event_id),
	timestamp,
	toString(event_type),
	toString(environment),
	toString(session_id),
	if(user_id != '', user_id, anonymous_user_id),
	toString(country),
	toString(city),
	route,
	page_url_normalized,
	lower(domainWithoutWWW(referrer)),
	toString(browser),
	toString(os),
	toString(device_type),
	toString(error_type),
	substringUTF8(error_message, 1, 200),
	custom_name,
	if(event_type = 'custom' AND custom_name = 'purchase', if(mapContains(measurements, 'amount'), measurements['amount'], measurements['revenue']), 0.0),
	toString(api_method),
	api_status,
	toString(log_level),
	substringUTF8(log_message, 1, 200)
FROM rum_events
WHERE %s%s
ORDER BY timestamp DESC
LIMIT %d`, where, extra, limit)

	rows, err := repository.database.QueryContext(ctx, sqlText, whereArgs...)
	if err != nil {
		return nil, fmt.Errorf("query realtime feed: %w", err)
	}
	defer func() { _ = rows.Close() }()

	items := make([]RealtimeFeedItem, 0, limit)
	for rows.Next() {
		var item RealtimeFeedItem
		if scanErr := rows.Scan(
			&item.ID, &item.Timestamp, &item.EventType, &item.Environment, &item.SessionID,
			&item.UserLabel, &item.Country, &item.City, &item.Route, &item.PageURL, &item.Referrer,
			&item.Browser, &item.OS, &item.DeviceType, &item.ErrorType, &item.ErrorMessage,
			&item.CustomName, &item.Amount, &item.APIMethod, &item.APIStatus, &item.LogLevel, &item.LogMessage,
		); scanErr != nil {
			return nil, fmt.Errorf("scan realtime feed row: %w", scanErr)
		}
		item.Timestamp = item.Timestamp.UTC()
		items = append(items, item)
	}
	return items, rows.Err()
}

// LocationDetail returns drill-down metrics and recent events for a clicked map
// marker (country-level when approximate, city-level when exact coordinates exist).
func (repository *RealtimeRepository) LocationDetail(ctx context.Context, raw RealtimeLocationFilters) (RealtimeLocationDetail, error) {
	base, err := NormalizeRealtimeFilters(raw.RealtimeFilters)
	if err != nil {
		return RealtimeLocationDetail{}, err
	}
	targetCountry := strings.ToUpper(strings.TrimSpace(raw.TargetCountry))
	targetCity := geo.NormalizeCity(raw.TargetCity)
	if len(targetCountry) != 2 {
		return RealtimeLocationDetail{}, ErrInvalidRealtimeFilters
	}
	if raw.Approximate {
		targetCity = ""
	}
	to := base.Now
	from := to.Add(-RealtimeWindow)
	onlineFrom := to.Add(-RealtimeOnlineWindow)
	errorPulseFrom := to.Add(-RealtimeErrorPulseWindow)
	qctx := boundedQueryContext(ctx)

	where, whereArgs := buildRealtimeCommonClause(base, defaultRealtimeSummaryEventTypes, from, to)
	locClause := " AND toString(country) = ?"
	locArgs := []any{targetCountry}
	if targetCity != "" {
		locClause += " AND toString(city) = ?"
		locArgs = append(locArgs, targetCity)
	}

	countsSQL := fmt.Sprintf(`
SELECT
	uniqIf(session_id, timestamp >= ?) AS online_sessions,
	uniq(session_id) AS active_sessions,
	countIf(event_type = 'error' AND timestamp >= ?) AS recent_errors
FROM rum_events
WHERE %s%s`, where, locClause)
	countArgs := append([]any{onlineFrom, errorPulseFrom}, whereArgs...)
	countArgs = append(countArgs, locArgs...)

	var online, active, recentErrs uint64
	if err := repository.database.QueryRowContext(qctx, countsSQL, countArgs...).Scan(&online, &active, &recentErrs); err != nil {
		return RealtimeLocationDetail{}, fmt.Errorf("query realtime location counts: %w", err)
	}

	pageWhere, pageArgs := buildRealtimeCommonClause(base, []string{string(event.EventTypePageView)}, from, to)
	pageArgs = append(pageArgs, locArgs...)
	pagesSQL := fmt.Sprintf(`
SELECT
	if(route != '', route, page_url_normalized) AS label,
	uniq(session_id) AS sessions,
	count() AS total
FROM rum_events
WHERE %s%s
  AND if(route != '', route, page_url_normalized) != ''
GROUP BY label
ORDER BY sessions DESC, total DESC
LIMIT 6`, pageWhere, locClause)
	topPages, err := repository.scanRankItems(qctx, pagesSQL, pageArgs...)
	if err != nil {
		return RealtimeLocationDetail{}, fmt.Errorf("query realtime location pages: %w", err)
	}

	sourcesSQL := fmt.Sprintf(`
SELECT
	lower(domainWithoutWWW(referrer)) AS label,
	uniq(session_id) AS sessions,
	count() AS total
FROM rum_events
WHERE %s%s
  AND referrer != ''
  AND lower(domainWithoutWWW(referrer)) != ''
GROUP BY label
ORDER BY sessions DESC, total DESC
LIMIT 6`, pageWhere, locClause)
	topSources, err := repository.scanRankItems(qctx, sourcesSQL, pageArgs...)
	if err != nil {
		return RealtimeLocationDetail{}, fmt.Errorf("query realtime location sources: %w", err)
	}

	events, err := repository.queryFeedRows(qctx, base, defaultRealtimeSummaryEventTypes, from, to, targetCountry, targetCity, RealtimeLocationFeedLimit)
	if err != nil {
		return RealtimeLocationDetail{}, err
	}

	return RealtimeLocationDetail{
		From:           from,
		To:             to,
		Country:        targetCountry,
		City:           targetCity,
		Approximate:    raw.Approximate,
		ActiveSessions: active,
		OnlineSessions: online,
		RecentErrors:   recentErrs,
		TopPages:       topPages,
		TopSources:     topSources,
		RecentEvents:   events,
	}, nil
}
