package query

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"openrum/internal/metadata"
	"openrum/internal/search"
)

// An Issue's occurrences: its distinct error events plus the repeats the Browser
// SDK folded into summary events (`repeat_count`, stored less one as `repeats`).
const (
	issueOccurrences    = "(uniqCombined64Merge(events) + sum(repeats))"
	issueRawOccurrences = "(uniqCombined64(event_id) + sum(toUInt64(greatest(error_repeat_count, 1) - 1)))"
)

var ErrInvalidIssueFilters = errors.New("invalid issue filters")

// issueSchema is what the Issues search accepts. A bare word searches the title.
var issueSchema = search.Schema{
	Fields: []search.Field{
		{Key: "title", Aliases: []string{"message"}, Exprs: []string{"error_message"}, Aggregate: "issue_title", AggregateHaving: true, Type: search.Text},
		{Key: "error.kind", Exprs: []string{`multiIf(sdk_name != '@openrum/react-native', '',
        error_mechanism = 'rn.android.anr', 'anr',
        error_mechanism = 'rn.android.oom', 'oom',
        startsWith(error_mechanism, 'rn.android.') OR startsWith(error_mechanism, 'rn.ios.'), 'crash', 'js')`}, Aggregate: "error_kind", Type: search.Enum},
		{Key: "error.source", Exprs: []string{"if(error_mechanism = 'custom', 'custom', '')"}, Aggregate: "error_source", Type: search.Enum},
		{Key: "error.type", Aliases: []string{"errorType", "type"}, Exprs: []string{"error_type"}, Aggregate: "error_type_value", AggregateHaving: true, Type: search.Text},
		{Key: "fingerprint", Exprs: []string{"fingerprint"}, Aggregate: "fingerprint", Type: search.Text},
		{Key: "release", Exprs: []string{"release"}, Aggregate: "release", Type: search.Text},
		{Key: "dist", Exprs: []string{"dist"}, Type: search.Enum},
		{Key: "route", Exprs: []string{"route"}, Aggregate: "route", Type: search.Text},
		{Key: "os", Exprs: []string{"os"}, Type: search.Enum},
		{Key: "browser.version", Exprs: []string{"browser_version"}, Type: search.Enum},
		{Key: "browser", Exprs: []string{"browser"}, Aggregate: "browser", Type: search.Enum},
		{Key: "device", Aliases: []string{"deviceType"}, Exprs: []string{"device_type"}, Aggregate: "device_type", Type: search.Enum},
		{Key: "country", Exprs: []string{"country"}, Aggregate: "country", Type: search.Enum, Normalize: upperCountry},
		{Key: "user.id", Aliases: []string{"userId", "user_id"}, Exprs: []string{"user_id"}, Type: search.Text},
		{Key: "anonymous_user_id", Aliases: []string{"anonymousUserId"}, Exprs: []string{"anonymous_user_id"}, Type: search.Text},
	},
	AttributeExpr: "attributes",
	AttributeKey: func(key string) bool {
		// The SDK allows 64 characters before the storage prefix.
		if behaviorPropertyPattern.MatchString(key) {
			return true
		}
		for _, prefix := range []string{"tag.", "device.", "app."} {
			if strings.HasPrefix(key, prefix) && behaviorPropertyPattern.MatchString(strings.TrimPrefix(key, prefix)) {
				return true
			}
		}
		return false
	},
	FreeText: "title",
}

// issueSearch compiles the shared search for one table. Normalize has already refused
// anything that does not compile.
func issueSearch(filters IssueFilters, mode search.Mode) search.Compiled {
	compiled, _, _ := issueSchema.ParseAndCompile(filters.Query, mode)
	return compiled
}

// issueUsesRawEvents reports whether the list must read raw error events.
func issueUsesRawEvents(filters IssueFilters) bool {
	return filters.UserID != "" || issueSearch(filters, search.Aggregate).RawOnly
}

type IssueStateLookup interface {
	ListIssueStates(context.Context, uuid.UUID, []string) (map[string]metadata.IssueState, error)
}

type IssueFilters struct {
	ProjectID   uuid.UUID
	From        time.Time
	To          time.Time
	Environment string
	Title       string
	ErrorType   string
	UserID      string
	Release     string
	Route       string
	Browser     string
	DeviceType  string
	Country     string
	Fingerprint string
	// Query is the shared search (internal/search). Conditions the rollup keeps run on it;
	// the rest, such as user.id or attributes, move the list to raw error events.
	Query  string
	Status metadata.IssueStatus
	// Status unresolved includes regressed (see matchesStatus).
	// Assignee narrows to Issues nobody owns (AssigneeNone), anybody owns (AssigneeAny) or
	// one member's (a user UUID).
	Assignee string
	// NewOnly keeps Issues first seen inside the range (see fillFirstSeen for the horizon).
	NewOnly bool
	Sort    string
	Limit   int
	Cursor  string
	// Toward says which way an Issue's events page from Cursor: "" reads older events
	// (the newest page without a Cursor), "newer" reads newer than Cursor, and "oldest"
	// reads the oldest page. Every page still lists newest first.
	Toward string
	// RowDetails adds each listed Issue's trend and culprit, which the list view draws but
	// a single Issue's detail page does not need.
	RowDetails bool
}

type IssueSummary struct {
	ErrorSource        string               `json:"errorSource,omitempty"`
	Fingerprint        string               `json:"fingerprint"`
	FingerprintVersion uint16               `json:"fingerprintVersion"`
	Title              string               `json:"title"`
	ErrorType          string               `json:"errorType"`
	Events             uint64               `json:"events"`
	Users              uint64               `json:"users"`
	Sessions           uint64               `json:"sessions"`
	FirstSeenAt        time.Time            `json:"firstSeenAt"`
	LastSeenAt         time.Time            `json:"lastSeenAt"`
	Status             metadata.IssueStatus `json:"status"`
	AssigneeUserID     *uuid.UUID           `json:"assigneeUserId"`
	ResolvedInRelease  *uuid.UUID           `json:"resolvedInReleaseId"`
	ResolvedAt         *time.Time           `json:"resolvedAt,omitempty"`
	// Trend is the Issue's event count per bucket over the range, oldest first, on the shared
	// grid IssuePage.TrendIntervalSeconds describes. Only list responses carry it.
	Trend []uint64 `json:"trend,omitempty"`
	// Culprit is where the latest event in the range failed, read from its raw stack.
	Culprit *IssueCulprit `json:"culprit,omitempty"`
	// trendDelta is the trend sort's key: events in the range's second half minus its first.
	trendDelta int64
}

// IssueCulprit names the innermost application frame of a stack.
type IssueCulprit struct {
	Function string `json:"function,omitempty"`
	File     string `json:"file"`
}

type IssueFacet struct {
	Value  string `json:"value"`
	Events uint64 `json:"events"`
	Users  uint64 `json:"users"`
}

type IssueFacets struct {
	Environments []IssueFacet `json:"environments"`
	Releases     []IssueFacet `json:"releases"`
	Browsers     []IssueFacet `json:"browsers"`
	DeviceTypes  []IssueFacet `json:"deviceTypes"`
	Countries    []IssueFacet `json:"countries"`
}

type IssuePage struct {
	Issues     []IssueSummary `json:"issues"`
	NextCursor string         `json:"nextCursor,omitempty"`
	Facets     IssueFacets    `json:"facets"`
	// TrendIntervalSeconds is the bucket width of every Issue's Trend; zero without one.
	TrendIntervalSeconds int `json:"trendIntervalSeconds,omitempty"`
}

type IssueTrendPoint struct {
	Bucket   time.Time `json:"bucket"`
	Events   uint64    `json:"events"`
	Users    uint64    `json:"users"`
	Sessions uint64    `json:"sessions"`
}

type IssueOverviewPoint struct {
	Bucket          time.Time `json:"bucket"`
	Events          uint64    `json:"events"`
	AnonymousUsers  uint64    `json:"anonymousUsers"`
	IdentifiedUsers uint64    `json:"identifiedUsers"`
	Sessions        uint64    `json:"sessions"`
	Pages           uint64    `json:"pages"`
}

type IssueDistributionItem struct {
	Value  string `json:"value"`
	Events uint64 `json:"events"`
}

type IssueOverview struct {
	From            time.Time               `json:"from"`
	To              time.Time               `json:"to"`
	IntervalSeconds int64                   `json:"intervalSeconds"`
	Trend           []IssueOverviewPoint    `json:"trend"`
	ErrorTypes      []IssueDistributionItem `json:"errorTypes"`
	Pages           []IssueDistributionItem `json:"pages"`
	Countries       []IssueDistributionItem `json:"countries"`
}

type IssuesRepository struct {
	database *sql.DB
	states   IssueStateLookup
}

func NewIssuesRepository(database *sql.DB, states IssueStateLookup) *IssuesRepository {
	return &IssuesRepository{database: database, states: states}
}

func (repository *IssuesRepository) List(ctx context.Context, requested IssueFilters) (IssuePage, error) {
	ctx = boundedQueryContext(ctx)
	filters, cursor, err := normalizeIssueFilters(requested)
	if err != nil {
		return IssuePage{}, err
	}
	where, arguments := issueWhere(filters)
	// The trend sort compares the range's second half with its first: the Issues growing most.
	middle := filters.From.Add(filters.To.Sub(filters.From) / 2)
	stackSelect := "'' AS error_stack_value"
	usesRawEvents := issueUsesRawEvents(filters)
	if filters.RowDetails {
		if usesRawEvents {
			stackSelect = "argMax(error_stack, timestamp) AS error_stack_value"
		} else {
			stackSelect = "argMaxMerge(error_stack) AS error_stack_value"
		}
	}
	query := `SELECT fingerprint, max(fingerprint_version) AS fingerprint_version_value, argMaxMerge(error_type) AS error_type_value, argMaxMerge(error_message) AS issue_title,
  ` + issueOccurrences + ` AS event_count, uniqCombined64Merge(users) AS user_count, uniqCombined64Merge(sessions) AS session_count,
  minMerge(first_seen) AS first_seen_at, maxMerge(last_seen) AS last_seen_at,
  toInt64(uniqCombined64MergeIf(events, bucket >= ?) + sumIf(repeats, bucket >= ?)) -
  toInt64(uniqCombined64MergeIf(events, bucket < ?) + sumIf(repeats, bucket < ?)) AS trend_delta,
  ` + stackSelect + `,
  if(min(error_source) = max(error_source), max(error_source), 'mixed') AS source_value
FROM issue_metrics_5m WHERE ` + where + `
GROUP BY fingerprint`
	if usesRawEvents {
		where, arguments = issueEventWhere(filters)
		query = `SELECT fingerprint, max(fingerprint_version) AS fingerprint_version_value, argMax(error_type, timestamp) AS error_type_value, argMax(error_message, timestamp) AS issue_title,
  ` + issueRawOccurrences + ` AS event_count, uniqCombined64If(anonymous_user_id, anonymous_user_id != '') AS user_count,
  uniqCombined64(session_id) AS session_count, min(timestamp) AS first_seen_at, max(timestamp) AS last_seen_at,
  toInt64(uniqCombined64If(event_id, timestamp >= ?) + sumIf(toUInt64(greatest(error_repeat_count, 1) - 1), timestamp >= ?)) -
  toInt64(uniqCombined64If(event_id, timestamp < ?) + sumIf(toUInt64(greatest(error_repeat_count, 1) - 1), timestamp < ?)) AS trend_delta,
  ` + stackSelect + `,
  multiIf(min(error_mechanism = 'custom'), 'custom', max(error_mechanism = 'custom'), 'mixed', '') AS source_value
FROM rum_events WHERE ` + where + `
GROUP BY fingerprint`
	}
	arguments = append([]any{middle, middle, middle, middle}, arguments...)
	having := make([]string, 0, 3)
	if filters.ErrorType != "" && !usesRawEvents {
		having = append(having, "error_type_value = ?")
		arguments = append(arguments, filters.ErrorType)
	}
	if filters.Title != "" && !usesRawEvents {
		having = append(having, "positionCaseInsensitiveUTF8(issue_title, ?) > 0")
		arguments = append(arguments, filters.Title)
	}
	if !usesRawEvents {
		for _, clause := range issueSearch(filters, search.Aggregate).Having {
			having = append(having, clause.SQL)
			arguments = append(arguments, clause.Args...)
		}
	}
	if cursor != nil && filters.Sort != "first_seen" {
		primary, value := "event_count", any(cursor.Events)
		switch filters.Sort {
		case "users":
			primary, value = "user_count", cursor.Users
		case "trend":
			primary, value = "trend_delta", cursor.Trend
		}
		if filters.Sort == "last_seen" {
			having = append(having, `(last_seen_at < ? OR (last_seen_at = ? AND fingerprint > ?))`)
			arguments = append(arguments, cursor.LastSeenAt, cursor.LastSeenAt, cursor.Fingerprint)
		} else {
			having = append(having, fmt.Sprintf(`(%s < ? OR (%s = ? AND last_seen_at < ?) OR
  (%s = ? AND last_seen_at = ? AND fingerprint > ?))`, primary, primary, primary))
			arguments = append(arguments, value, value, cursor.LastSeenAt, value, cursor.LastSeenAt, cursor.Fingerprint)
		}
	}
	if len(having) > 0 {
		query += ` HAVING ` + strings.Join(having, " AND ")
	}
	candidateLimit := min(max(filters.Limit*4, filters.Limit+1), 1000)
	order := "event_count DESC, last_seen_at DESC, fingerprint ASC"
	switch filters.Sort {
	case "users":
		order = "user_count DESC, last_seen_at DESC, fingerprint ASC"
	case "last_seen":
		order = "last_seen_at DESC, fingerprint ASC"
	case "trend":
		order = "trend_delta DESC, last_seen_at DESC, fingerprint ASC"
	case "first_seen":
		query, arguments = issueAgeQuery(filters, query, arguments, cursor)
		order = "first_seen_value DESC, c.fingerprint ASC"
	}
	query += ` ORDER BY ` + order + ` LIMIT ?`
	arguments = append(arguments, candidateLimit)
	rows, err := repository.database.QueryContext(ctx, query, arguments...)
	if err != nil {
		return IssuePage{}, fmt.Errorf("query issues: %w", err)
	}
	candidates, err := scanIssueCandidates(rows, filters.RowDetails)
	if err != nil {
		return IssuePage{}, err
	}
	states := map[string]metadata.IssueState{}
	if repository.states != nil && len(candidates) > 0 {
		fingerprints := make([]string, len(candidates))
		for index := range candidates {
			fingerprints[index] = candidates[index].Fingerprint
		}
		states, err = repository.states.ListIssueStates(ctx, filters.ProjectID, fingerprints)
		if err != nil {
			return IssuePage{}, fmt.Errorf("query issue states: %w", err)
		}
	}
	// Filtering on "new" needs every candidate's true first sighting before the page is cut.
	if filters.NewOnly {
		if err := repository.fillFirstSeen(ctx, filters, candidates); err != nil {
			return IssuePage{}, err
		}
	}
	issues := make([]IssueSummary, 0, filters.Limit)
	consumed := 0
	for _, issue := range candidates {
		consumed++
		issue.Status = metadata.IssueStatusUnresolved
		if state, ok := states[issue.Fingerprint]; ok {
			issue.Status = state.Status
			issue.AssigneeUserID = state.AssigneeUserID
			issue.ResolvedInRelease = state.ResolvedInRelease
			issue.ResolvedAt = state.ResolvedAt
		}
		// A resolved Issue that failed again after it was resolved has regressed.
		if issue.Status == metadata.IssueStatusResolved && issue.ResolvedAt != nil && issue.LastSeenAt.After(*issue.ResolvedAt) {
			issue.Status = metadata.IssueStatusRegressed
		}
		if !matchesStatus(filters.Status, issue.Status) {
			continue
		}
		if !matchesAssignee(filters.Assignee, issue.AssigneeUserID) {
			continue
		}
		if filters.NewOnly && issue.FirstSeenAt.Before(filters.From) {
			continue
		}
		issues = append(issues, issue)
		if len(issues) == filters.Limit {
			break
		}
	}
	if !filters.NewOnly {
		if err := repository.fillFirstSeen(ctx, filters, issues); err != nil {
			return IssuePage{}, err
		}
	}
	trendInterval := 0
	if filters.RowDetails {
		interval, err := repository.fillRowDetails(ctx, filters, issues)
		if err != nil {
			return IssuePage{}, err
		}
		trendInterval = int(interval / time.Second)
	}
	next := ""
	if consumed > 0 && (consumed < len(candidates) || len(candidates) == candidateLimit) {
		next = encodeIssueCursor(candidates[consumed-1], filters.Sort)
	}
	facets, err := repository.readFacets(ctx, filters)
	if err != nil {
		return IssuePage{}, err
	}
	return IssuePage{Issues: issues, NextCursor: next, Facets: facets, TrendIntervalSeconds: trendInterval}, nil
}

// fillFirstSeen replaces each Issue's first sighting inside the range with its earliest one
// up to newIssueLookback before the range, the horizon the new-issues metric uses, so the
// Console can tell an Issue that started in the range from one that keeps recurring. Only the
// shared Environment narrows it; dimension filters describe the range, not the Issue's age.
func (repository *IssuesRepository) fillFirstSeen(ctx context.Context, filters IssueFilters, issues []IssueSummary) error {
	if len(issues) == 0 {
		return nil
	}
	placeholders := make([]string, len(issues))
	arguments := []any{filters.ProjectID, filters.From.Add(-newIssueLookback), filters.To}
	if filters.Environment != "" {
		arguments = append(arguments, filters.Environment)
	}
	for index, issue := range issues {
		placeholders[index] = "?"
		arguments = append(arguments, issue.Fingerprint)
	}
	environment := ""
	if filters.Environment != "" {
		environment = " AND environment = ?"
	}
	rows, err := repository.database.QueryContext(ctx, `SELECT fingerprint, minMerge(first_seen)
FROM issue_metrics_5m WHERE project_id = ? AND bucket >= ? AND bucket < ?`+environment+`
  AND fingerprint IN (`+strings.Join(placeholders, ", ")+`)
GROUP BY fingerprint`, arguments...)
	if err != nil {
		return fmt.Errorf("query issue first seen: %w", err)
	}
	defer func() { _ = rows.Close() }()
	earliest := make(map[string]time.Time, len(issues))
	for rows.Next() {
		var fingerprint string
		var firstSeen time.Time
		if err := rows.Scan(&fingerprint, &firstSeen); err != nil {
			return fmt.Errorf("scan issue first seen: %w", err)
		}
		earliest[fingerprint] = firstSeen.UTC()
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for index := range issues {
		if firstSeen, ok := earliest[issues[index].Fingerprint]; ok && firstSeen.Before(issues[index].FirstSeenAt) {
			issues[index].FirstSeenAt = firstSeen
		}
	}
	return nil
}

// fillRowDetails gives each listed Issue a dense trend on one shared grid using the list's own
// rollup filters so a row's sparkline agrees with its counts. Culprit stacks are already read
// in the main candidate query from issue_metrics_5m (or rum_events when raw filters apply).
func (repository *IssuesRepository) fillRowDetails(ctx context.Context, filters IssueFilters, issues []IssueSummary) (time.Duration, error) {
	interval := ConsoleSeriesInterval(filters.To.Sub(filters.From), 5*time.Minute)
	if len(issues) == 0 {
		return interval, nil
	}
	placeholders := make([]string, len(issues))
	fingerprints := make([]any, len(issues))
	index := make(map[string]int, len(issues))
	for position, issue := range issues {
		placeholders[position], fingerprints[position], index[issue.Fingerprint] = "?", issue.Fingerprint, position
	}
	in := strings.Join(placeholders, ", ")

	where, arguments := issueWhere(filters)
	minutes := max(1, int(interval/time.Minute))
	rows, err := repository.database.QueryContext(ctx, fmt.Sprintf(`SELECT fingerprint,
  toStartOfInterval(bucket, INTERVAL %d MINUTE) AS point, `+issueOccurrences+`
FROM issue_metrics_5m WHERE %s AND fingerprint IN (%s)
GROUP BY fingerprint, point`, minutes, where, in), append(arguments, fingerprints...)...)
	if err != nil {
		return 0, fmt.Errorf("query issue row trends: %w", err)
	}
	grid := seriesBuckets(filters.From, filters.To, interval)
	position := make(map[int64]int, len(grid))
	for slot, bucket := range grid {
		position[bucket.Unix()] = slot
	}
	for position := range issues {
		issues[position].Trend = make([]uint64, len(grid))
	}
	for rows.Next() {
		var fingerprint string
		var point time.Time
		var events uint64
		if err := rows.Scan(&fingerprint, &point, &events); err != nil {
			_ = rows.Close()
			return 0, fmt.Errorf("scan issue row trend: %w", err)
		}
		if row, ok := index[fingerprint]; ok {
			if slot, found := position[point.UTC().Unix()]; found {
				issues[row].Trend[slot] = events
			}
		}
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return 0, err
	}
	_ = rows.Close()
	return interval, nil
}

func (repository *IssuesRepository) Trend(ctx context.Context, requested IssueFilters, fingerprint string) ([]IssueTrendPoint, error) {
	ctx = boundedQueryContext(ctx)
	filters, _, err := normalizeIssueFilters(requested)
	if err != nil || fingerprint == "" || len(fingerprint) > 128 {
		return nil, ErrInvalidIssueFilters
	}
	where, arguments := issueWhere(filters)
	interval := ConsoleSeriesInterval(filters.To.Sub(filters.From), 5*time.Minute)
	minutes := int(interval / time.Minute)
	statement := `SELECT toStartOfInterval(bucket, INTERVAL %d MINUTE), ` + issueOccurrences + `,
  uniqCombined64Merge(users), uniqCombined64Merge(sessions)
FROM issue_metrics_5m`
	if issueUsesRawEvents(filters) {
		where, arguments = issueEventWhere(filters)
		statement = `SELECT toStartOfInterval(timestamp, INTERVAL %d MINUTE), ` + issueRawOccurrences + `,
  uniqCombined64If(anonymous_user_id, anonymous_user_id != ''), uniqCombined64(session_id)
FROM rum_events`
	}
	rows, err := repository.database.QueryContext(ctx, fmt.Sprintf(statement, minutes)+" WHERE "+where+" AND fingerprint = ? GROUP BY 1 ORDER BY 1", append(arguments, fingerprint)...)
	if err != nil {
		return nil, fmt.Errorf("query issue trend: %w", err)
	}
	defer func() { _ = rows.Close() }()
	points := make([]IssueTrendPoint, 0)
	for rows.Next() {
		var point IssueTrendPoint
		if err := rows.Scan(&point.Bucket, &point.Events, &point.Users, &point.Sessions); err != nil {
			return nil, fmt.Errorf("scan issue trend: %w", err)
		}
		point.Bucket = point.Bucket.UTC()
		points = append(points, point)
	}
	return points, rows.Err()
}

// Overview reads raw error events so the Console can distinguish anonymous
// visitors from explicitly identified business users and count affected page
// instances. Those dimensions are intentionally not approximated from the
// issue rollup because the rollup does not retain user_id or page_id.
func (repository *IssuesRepository) Overview(ctx context.Context, requested IssueFilters) (IssueOverview, error) {
	ctx = boundedQueryContext(ctx)
	requested.Cursor = ""
	filters, _, err := normalizeIssueFilters(requested)
	if err != nil {
		return IssueOverview{}, err
	}
	where, arguments := issueEventWhere(filters)
	interval := ConsoleSeriesInterval(filters.To.Sub(filters.From), time.Minute)
	minutes := int(interval / time.Minute)
	rows, err := repository.database.QueryContext(ctx, fmt.Sprintf(`SELECT
  toStartOfInterval(timestamp, INTERVAL %d MINUTE) AS bucket,
  `+issueRawOccurrences+`,
  uniqCombined64If(anonymous_user_id, anonymous_user_id != ''),
  uniqCombined64If(user_id, user_id != ''),
  uniqCombined64If(session_id, session_id != toUUID('00000000-0000-0000-0000-000000000000')),
  uniqCombined64If(page_id, page_id != toUUID('00000000-0000-0000-0000-000000000000'))
FROM rum_events WHERE %s
GROUP BY bucket ORDER BY bucket`, minutes, where), arguments...)
	if err != nil {
		return IssueOverview{}, fmt.Errorf("query issue overview trend: %w", err)
	}
	trend := make([]IssueOverviewPoint, 0)
	for rows.Next() {
		var point IssueOverviewPoint
		if err := rows.Scan(&point.Bucket, &point.Events, &point.AnonymousUsers, &point.IdentifiedUsers, &point.Sessions, &point.Pages); err != nil {
			_ = rows.Close()
			return IssueOverview{}, fmt.Errorf("scan issue overview trend: %w", err)
		}
		point.Bucket = point.Bucket.UTC()
		trend = append(trend, point)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return IssueOverview{}, fmt.Errorf("scan issue overview trend: %w", err)
	}
	_ = rows.Close()

	distributionQuery := `SELECT tupleElement(pair, 1) AS dimension, tupleElement(pair, 2) AS value, ` + issueRawOccurrences + ` AS events
FROM rum_events
ARRAY JOIN [
  ('error_type', if(error_type = '', 'unknown', error_type)),
  ('page', if(route = '', if(page_url_normalized = '', 'unknown', page_url_normalized), route)),
  ('country', if(country = '', 'unknown', toString(country)))
] AS pair
WHERE ` + where + `
GROUP BY dimension, value
ORDER BY dimension, events DESC, value
LIMIT 7 BY dimension`
	distributionRows, err := repository.database.QueryContext(ctx, distributionQuery, arguments...)
	if err != nil {
		return IssueOverview{}, fmt.Errorf("query issue overview distribution: %w", err)
	}
	defer func() { _ = distributionRows.Close() }()
	overview := IssueOverview{
		From: filters.From, To: filters.To, IntervalSeconds: int64(interval / time.Second),
		Trend: trend, ErrorTypes: []IssueDistributionItem{}, Pages: []IssueDistributionItem{}, Countries: []IssueDistributionItem{},
	}
	for distributionRows.Next() {
		var dimension string
		var item IssueDistributionItem
		if err := distributionRows.Scan(&dimension, &item.Value, &item.Events); err != nil {
			return IssueOverview{}, fmt.Errorf("scan issue overview distribution: %w", err)
		}
		switch dimension {
		case "error_type":
			overview.ErrorTypes = append(overview.ErrorTypes, item)
		case "page":
			overview.Pages = append(overview.Pages, item)
		case "country":
			overview.Countries = append(overview.Countries, item)
		}
	}
	if err := distributionRows.Err(); err != nil {
		return IssueOverview{}, fmt.Errorf("scan issue overview distribution: %w", err)
	}
	return overview, nil
}

func (repository *IssuesRepository) readFacets(ctx context.Context, filters IssueFilters) (IssueFacets, error) {
	where, arguments := issueWhere(filters)
	counts := issueOccurrences + " AS event_count, uniqCombined64Merge(users) AS user_count FROM issue_metrics_5m"
	if issueUsesRawEvents(filters) {
		where, arguments = issueEventWhere(filters)
		counts = issueRawOccurrences + " AS event_count, uniqCombined64If(anonymous_user_id, anonymous_user_id != '') AS user_count FROM rum_events"
	}
	query := `SELECT tupleElement(pair, 1) AS dimension, tupleElement(pair, 2) AS value, ` + counts + `
ARRAY JOIN [
  ('environment', toString(environment)),
  ('release', release),
  ('browser', toString(browser)),
  ('device_type', toString(device_type)),
  ('country', toString(country))
] AS pair
WHERE ` + where + `
GROUP BY dimension, value
ORDER BY dimension, event_count DESC, value
LIMIT 100 BY dimension`
	rows, err := repository.database.QueryContext(ctx, query, arguments...)
	if err != nil {
		return IssueFacets{}, fmt.Errorf("query issue facets: %w", err)
	}
	defer func() { _ = rows.Close() }()
	facets := IssueFacets{
		Environments: []IssueFacet{}, Releases: []IssueFacet{}, Browsers: []IssueFacet{}, DeviceTypes: []IssueFacet{}, Countries: []IssueFacet{},
	}
	for rows.Next() {
		var dimension string
		var facet IssueFacet
		if err := rows.Scan(&dimension, &facet.Value, &facet.Events, &facet.Users); err != nil {
			return IssueFacets{}, fmt.Errorf("scan issue facet: %w", err)
		}
		switch dimension {
		case "environment":
			facets.Environments = append(facets.Environments, facet)
		case "release":
			facets.Releases = append(facets.Releases, facet)
		case "browser":
			facets.Browsers = append(facets.Browsers, facet)
		case "device_type":
			facets.DeviceTypes = append(facets.DeviceTypes, facet)
		case "country":
			facets.Countries = append(facets.Countries, facet)
		}
	}
	return facets, rows.Err()
}

type issueCursor struct {
	Events      uint64    `json:"e"`
	Users       uint64    `json:"u"`
	LastSeenAt  time.Time `json:"l"`
	FirstSeenAt time.Time `json:"a,omitzero"`
	Trend       int64     `json:"t,omitempty"`
	Fingerprint string    `json:"f"`
	Sort        string    `json:"s"`
}

func normalizeIssueFilters(filters IssueFilters) (IssueFilters, *issueCursor, error) {
	if filters.ProjectID == uuid.Nil || filters.From.IsZero() || filters.To.IsZero() || !filters.From.Before(filters.To) || filters.To.Sub(filters.From) > 30*24*time.Hour {
		return IssueFilters{}, nil, ErrInvalidIssueFilters
	}
	if filters.Limit == 0 {
		filters.Limit = 25
	}
	if filters.Sort == "" {
		filters.Sort = "events"
	}
	if filters.Limit < 1 || filters.Limit > 100 || !validIssueStatus(filters.Status) || !validAssigneeFilter(filters.Assignee) ||
		!validIssueSort(filters.Sort) ||
		!boundedQueryDimension(filters.Environment, 64) || !boundedQueryDimension(filters.Release, 128) ||
		!boundedQueryDimension(filters.Route, 512) || !boundedQueryDimension(filters.Browser, 128) ||
		!boundedQueryDimension(filters.DeviceType, 64) || !boundedQueryDimension(filters.Country, 2) ||
		!boundedQueryDimension(filters.Title, 200) || !boundedQueryDimension(filters.ErrorType, 128) ||
		!boundedQueryDimension(filters.UserID, 128) ||
		!boundedQueryDimension(filters.Fingerprint, 128) || !boundedQueryDimension(filters.Query, search.MaxLength) {
		return IssueFilters{}, nil, ErrInvalidIssueFilters
	}
	if _, _, err := issueSchema.ParseAndCompile(filters.Query, search.Raw); err != nil {
		return IssueFilters{}, nil, errors.Join(ErrInvalidIssueFilters, err)
	}
	filters.From, filters.To = filters.From.UTC(), filters.To.UTC()
	var cursor *issueCursor
	if filters.Cursor != "" {
		decoded, err := base64.RawURLEncoding.DecodeString(filters.Cursor)
		if err != nil || json.Unmarshal(decoded, &cursor) != nil || cursor == nil || cursor.Fingerprint == "" || cursor.LastSeenAt.IsZero() || cursor.Sort != filters.Sort {
			return IssueFilters{}, nil, ErrInvalidIssueFilters
		}
		cursor.LastSeenAt = cursor.LastSeenAt.UTC()
	}
	return filters, cursor, nil
}

func NormalizeIssueFilters(filters IssueFilters) (IssueFilters, error) {
	normalized, _, err := normalizeIssueFilters(filters)
	return normalized, err
}

func validIssueStatus(status metadata.IssueStatus) bool {
	return status == "" || status == metadata.IssueStatusUnresolved || status == metadata.IssueStatusResolved ||
		status == metadata.IssueStatusIgnored || status == metadata.IssueStatusRegressed
}

func validIssueSort(sort string) bool {
	switch sort {
	case "events", "users", "last_seen", "first_seen", "trend":
		return true
	}
	return false
}

// issueAgeQuery wraps the candidate query for the first-seen sort. The range only knows when
// an Issue first failed inside it, so each candidate's earliest sighting is read again up to
// newIssueLookback earlier, the same horizon fillFirstSeen gives the page, and the list is
// ordered and paged by that. Only the shared Environment narrows it, as in fillFirstSeen.
func issueAgeQuery(filters IssueFilters, inner string, arguments []any, cursor *issueCursor) (string, []any) {
	environment := ""
	ageArguments := []any{filters.ProjectID, filters.From.Add(-newIssueLookback), filters.To}
	if filters.Environment != "" {
		environment = " AND environment = ?"
		ageArguments = append(ageArguments, filters.Environment)
	}
	query := `SELECT c.fingerprint, c.fingerprint_version_value, c.error_type_value, c.issue_title, c.event_count,
  c.user_count, c.session_count, if(a.age_fingerprint = '', c.first_seen_at, least(c.first_seen_at, a.earliest)) AS first_seen_value,
  c.last_seen_at, c.trend_delta, c.error_stack_value, c.source_value
FROM (` + inner + `) AS c
LEFT JOIN (SELECT fingerprint AS age_fingerprint, minMerge(first_seen) AS earliest FROM issue_metrics_5m
  WHERE project_id = ? AND bucket >= ? AND bucket < ?` + environment + ` GROUP BY fingerprint) AS a
  ON c.fingerprint = a.age_fingerprint`
	arguments = append(arguments, ageArguments...)
	if cursor != nil {
		query += ` WHERE (first_seen_value < ? OR (first_seen_value = ? AND c.fingerprint > ?))`
		arguments = append(arguments, cursor.FirstSeenAt, cursor.FirstSeenAt, cursor.Fingerprint)
	}
	return query, arguments
}

// AssigneeNone is the Assignee filter value for Issues nobody owns.
const AssigneeNone = "none"

func validAssigneeFilter(value string) bool {
	if value == "" || value == AssigneeNone || value == AssigneeAny {
		return true
	}
	_, err := uuid.Parse(value)
	return err == nil
}

func matchesAssignee(filter string, assignee *uuid.UUID) bool {
	switch filter {
	case "":
		return true
	case AssigneeNone:
		return assignee == nil
	case AssigneeAny:
		return assignee != nil
	default:
		return assignee != nil && assignee.String() == filter
	}
}

func issueWhere(filters IssueFilters) (string, []any) {
	clauses := []string{"project_id = ?", "bucket >= ?", "bucket < ?"}
	arguments := []any{filters.ProjectID, filters.From, filters.To}
	for _, filter := range []struct{ column, value string }{
		{"environment", filters.Environment}, {"release", filters.Release}, {"route", filters.Route},
		{"browser", filters.Browser}, {"device_type", filters.DeviceType}, {"country", filters.Country},
		{"fingerprint", filters.Fingerprint},
	} {
		if filter.value != "" {
			clauses = append(clauses, filter.column+" = ?")
			arguments = append(arguments, filter.value)
		}
	}
	// Only the conditions the rollup keeps; HAVING conditions belong to the list query.
	for _, clause := range issueSearch(filters, search.Aggregate).Where {
		clauses = append(clauses, clause.SQL)
		arguments = append(arguments, clause.Args...)
	}
	return strings.Join(clauses, " AND "), arguments
}

func issueEventWhere(filters IssueFilters) (string, []any) {
	clauses := []string{
		"project_id = ?", "event_type = 'error'", "timestamp >= ?", "timestamp < ?", "NOT has(ingest_flags, 'synthetic')",
	}
	arguments := []any{filters.ProjectID, filters.From, filters.To}
	for _, filter := range []struct{ column, value string }{
		{"environment", filters.Environment}, {"release", filters.Release}, {"route", filters.Route},
		{"browser", filters.Browser}, {"device_type", filters.DeviceType}, {"country", filters.Country},
		{"error_type", filters.ErrorType}, {"fingerprint", filters.Fingerprint}, {"user_id", filters.UserID},
	} {
		if filter.value != "" {
			clauses = append(clauses, filter.column+" = ?")
			arguments = append(arguments, filter.value)
		}
	}
	if filters.Title != "" {
		clauses = append(clauses, "positionCaseInsensitiveUTF8(error_message, ?) > 0")
		arguments = append(arguments, filters.Title)
	}
	for _, clause := range issueSearch(filters, search.Raw).Where {
		clauses = append(clauses, clause.SQL)
		arguments = append(arguments, clause.Args...)
	}
	return strings.Join(clauses, " AND "), arguments
}

func scanIssueCandidates(rows *sql.Rows, includeCulprit bool) ([]IssueSummary, error) {
	defer func() { _ = rows.Close() }()
	issues := make([]IssueSummary, 0)
	for rows.Next() {
		var issue IssueSummary
		var errorStack string
		if err := rows.Scan(&issue.Fingerprint, &issue.FingerprintVersion, &issue.ErrorType, &issue.Title,
			&issue.Events, &issue.Users, &issue.Sessions, &issue.FirstSeenAt, &issue.LastSeenAt, &issue.trendDelta, &errorStack, &issue.ErrorSource); err != nil {
			return nil, fmt.Errorf("scan issue: %w", err)
		}
		issue.FirstSeenAt, issue.LastSeenAt = issue.FirstSeenAt.UTC(), issue.LastSeenAt.UTC()
		if includeCulprit {
			issue.Culprit = culpritFromStack(errorStack)
		}
		issues = append(issues, issue)
	}
	return issues, rows.Err()
}

func encodeIssueCursor(issue IssueSummary, sort string) string {
	encoded, _ := json.Marshal(issueCursor{
		Events: issue.Events, Users: issue.Users, LastSeenAt: issue.LastSeenAt, FirstSeenAt: issue.FirstSeenAt,
		Trend: issue.trendDelta, Fingerprint: issue.Fingerprint, Sort: sort,
	})
	return base64.RawURLEncoding.EncodeToString(encoded)
}
