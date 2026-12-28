package query

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"openrum/internal/search"
)

var ErrInvalidSessionFilters = errors.New("invalid session filters")

// sessionSchema is what the Sessions search accepts. Row-level fields match when any event of
// the session does, so a negated one means no event does; the rest compare the session itself.
var sessionSchema = search.Schema{
	Fields: []search.Field{
		{Key: "route", Aliases: []string{"page"}, Exprs: []string{"route", "page_url_normalized"}, Type: search.Text, Scope: search.AnyEvent},
		{Key: "release", Exprs: []string{"release"}, Type: search.Text, Scope: search.AnyEvent},
		{Key: "browser", Exprs: []string{"browser"}, Type: search.Enum, Scope: search.AnyEvent},
		{Key: "os", Exprs: []string{"os"}, Type: search.Enum, Scope: search.AnyEvent},
		{Key: "device", Aliases: []string{"deviceType"}, Exprs: []string{"device_type"}, Type: search.Enum, Scope: search.AnyEvent},
		{Key: "country", Exprs: []string{"country"}, Type: search.Enum, Scope: search.AnyEvent, Normalize: upperCountry},
		{Key: "user.id", Aliases: []string{"userId", "user_id"}, Exprs: []string{"user_id"}, Type: search.Text, Scope: search.AnyEvent},
		{Key: "anonymous_user_id", Aliases: []string{"visitor", "anonymousUserId"}, Exprs: []string{"anonymous_user_id"}, Type: search.Text, Scope: search.AnyEvent},
		{Key: "session_id", Aliases: []string{"sessionId"}, Exprs: []string{"session_id"}, Type: search.UUID, Scope: search.AnyEvent},
		{Key: "event", Exprs: []string{"custom_name"}, Type: search.Text, Scope: search.AnyEvent},
		{Key: "error", Exprs: []string{"error_message"}, Type: search.Text, Scope: search.AnyEvent},
		{Key: "events", Exprs: []string{"event_count"}, Type: search.Number, Scope: search.Having},
		{Key: "errors", Aggregate: "sum(errors)", AggregateHaving: true, Exprs: []string{"error_count"}, Type: search.Number, Scope: search.Having},
		{Key: "page_views", Aliases: []string{"pageViews"}, Exprs: []string{"page_view_count"}, Type: search.Number, Scope: search.Having},
		{Key: "api_failures", Aggregate: "sum(api_failures)", AggregateHaving: true, Aliases: []string{"apiFailures"}, Exprs: []string{"api_failure_count"}, Type: search.Number, Scope: search.Having},
		{Key: "duration", Exprs: []string{"duration_seconds"}, Type: search.Duration, DurationUnit: time.Second, Scope: search.Having},
		{Key: "slowest_api", Aggregate: "max(slowest_api)", AggregateHaving: true, Aliases: []string{"slowestApi"}, Exprs: []string{"maxIf(duration_ms,event_type='api')"}, Type: search.Duration, DurationUnit: time.Millisecond, Scope: search.Having},
		{Key: "poor_vitals", Aggregate: "sum(poor_vitals)", AggregateHaving: true, Aliases: []string{"poorVitals"}, Exprs: []string{"countIf(event_type='web_vital' AND metric_rating='poor')"}, Type: search.Number, Scope: search.Having},
		{Key: "text", Exprs: []string{"toString(session_id)", "anonymous_user_id", "user_id", "route", "page_url_normalized", "custom_name", "error_message"},
			Type: search.Text, Scope: search.AnyEvent},
	},
	AttributeExpr:  "attributes",
	AttributeScope: search.AnyEvent,
	AttributeKey:   behaviorPropertyPattern.MatchString,
	FreeText:       "text",
}

type SessionFilters struct {
	ProjectID   uuid.UUID
	From        time.Time
	To          time.Time
	Environment string
	Release     string
	Browser     string
	DeviceType  string
	Country     string
	Route       string
	Search      string
	// Query is the shared search (internal/search). Every condition is about the session:
	// route:/checkout keeps sessions that visited it, duration:>2m compares its length.
	Query           string
	Signal          string
	Sort            string
	MinimumEvents   int
	MinimumDuration int
	Limit           int
	Page            int
	// SessionIDs optionally constrains the query to a bounded set of sessions
	// (used when combining ClickHouse filters with Postgres replay metadata).
	SessionIDs []uuid.UUID
}

type SessionSummary struct {
	SessionID       uuid.UUID `json:"sessionId"`
	VisitorID       string    `json:"visitorId,omitempty"`
	UserID          string    `json:"userId,omitempty"`
	StartedAt       time.Time `json:"startedAt"`
	EndedAt         time.Time `json:"endedAt"`
	DurationSeconds uint64    `json:"durationSeconds"`
	Events          uint64    `json:"events"`
	PageViews       uint64    `json:"pageViews"`
	Errors          uint64    `json:"errors"`
	APIFailures     uint64    `json:"apiFailures"`
	CustomEvents    uint64    `json:"customEvents"`
	Environment     string    `json:"environment,omitempty"`
	Release         string    `json:"release,omitempty"`
	Browser         string    `json:"browser,omitempty"`
	OS              string    `json:"os,omitempty"`
	DeviceType      string    `json:"deviceType,omitempty"`
	Country         string    `json:"country,omitempty"`
	EntryRoute      string    `json:"entryRoute,omitempty"`
	ExitRoute       string    `json:"exitRoute,omitempty"`
	SlowestAPI      float64   `json:"slowestApiMs"`
	PoorVitals      uint64    `json:"poorVitals"`
	LCP             float64   `json:"lcp,omitempty"`
	INP             float64   `json:"inp,omitempty"`
	CLS             float64   `json:"cls,omitempty"`
	HasReplay       bool      `json:"hasReplay,omitempty"`
}

type SessionFacet struct {
	Value    string `json:"value"`
	Sessions uint64 `json:"sessions"`
}

type SessionFacets struct {
	Environments []SessionFacet `json:"environments"`
	Releases     []SessionFacet `json:"releases"`
	Browsers     []SessionFacet `json:"browsers"`
	DeviceTypes  []SessionFacet `json:"deviceTypes"`
	Countries    []SessionFacet `json:"countries"`
}

type SessionPage struct {
	Sessions              []SessionSummary `json:"sessions"`
	Page                  int              `json:"page"`
	Limit                 int              `json:"limit"`
	HasMore               bool             `json:"hasMore"`
	Facets                SessionFacets    `json:"facets"`
	ReplayFilterTruncated bool             `json:"replayFilterTruncated,omitempty"`
}

type SessionRepository struct{ database *sql.DB }

func NewSessionRepository(database *sql.DB) *SessionRepository {
	return &SessionRepository{database: database}
}

func (repository *SessionRepository) ListSession(ctx context.Context, filters SessionTimelineFilters) (SessionTimeline, error) {
	return NewEventRepository(repository.database).ListSession(ctx, filters)
}

func NormalizeSessionFilters(filters SessionFilters) (SessionFilters, error) {
	filters.From, filters.To = filters.From.UTC(), filters.To.UTC()
	filters.Environment = strings.TrimSpace(filters.Environment)
	filters.Release = strings.TrimSpace(filters.Release)
	filters.Browser = strings.TrimSpace(filters.Browser)
	filters.DeviceType = strings.TrimSpace(filters.DeviceType)
	filters.Country = strings.TrimSpace(filters.Country)
	filters.Route = strings.TrimSpace(filters.Route)
	filters.Search = strings.TrimSpace(filters.Search)
	filters.Signal = strings.TrimSpace(filters.Signal)
	filters.Sort = strings.TrimSpace(filters.Sort)
	if filters.Limit == 0 {
		filters.Limit = 50
	}
	if filters.Page == 0 {
		filters.Page = 1
	}
	if filters.Sort == "" {
		filters.Sort = "latest"
	}
	if filters.ProjectID == uuid.Nil || filters.From.IsZero() || !filters.From.Before(filters.To) ||
		filters.To.Sub(filters.From) > 30*24*time.Hour || filters.Limit < 1 || filters.Limit > 100 ||
		filters.Page < 1 || filters.Page > 100 || filters.MinimumEvents < 0 || filters.MinimumEvents > 100_000 ||
		filters.MinimumDuration < 0 || filters.MinimumDuration > 24*60*60 || !validSessionSignal(filters.Signal) ||
		!validSessionSort(filters.Sort) || !boundedQueryDimension(filters.Environment, 64) ||
		!boundedQueryDimension(filters.Release, 128) || !boundedQueryDimension(filters.Browser, 128) ||
		!boundedQueryDimension(filters.DeviceType, 64) || !boundedQueryDimension(filters.Country, 2) ||
		!boundedQueryDimension(filters.Route, 512) || !boundedQueryDimension(filters.Search, 128) ||
		!boundedQueryDimension(filters.Query, search.MaxLength) {
		return SessionFilters{}, ErrInvalidSessionFilters
	}
	if _, _, err := sessionSchema.ParseAndCompile(filters.Query, search.Raw); err != nil {
		return SessionFilters{}, errors.Join(ErrInvalidSessionFilters, err)
	}
	return filters, nil
}

func validSessionSignal(value string) bool {
	return value == "" || value == "error" || value == "api_failure" || value == "slow_api" || value == "poor_vital" || value == "replay"
}

func validSessionSort(value string) bool {
	return value == "latest" || value == "duration" || value == "events" || value == "errors"
}

func (repository *SessionRepository) List(ctx context.Context, requested SessionFilters) (SessionPage, error) {
	ctx = boundedQueryContext(ctx)
	filters, err := NormalizeSessionFilters(requested)
	if err != nil {
		return SessionPage{}, err
	}
	query, arguments := buildSessionListQuery(filters, filters.Sort)
	rows, err := repository.database.QueryContext(ctx, query, arguments...)
	if err != nil {
		return SessionPage{}, fmt.Errorf("query sessions: %w", err)
	}
	sessions, err := scanSessions(rows)
	if err != nil {
		return SessionPage{}, err
	}
	hasMore := len(sessions) > filters.Limit
	if hasMore {
		sessions = sessions[:filters.Limit]
	}
	facets, err := repository.readSessionFacets(ctx, filters)
	if err != nil {
		return SessionPage{}, err
	}
	return SessionPage{Sessions: sessions, Page: filters.Page, Limit: filters.Limit, HasMore: hasMore, Facets: facets}, nil
}

// sessionCanUseRollup returns true when the request only filters by session-level
// dimensions or signals already carried by session_metrics_1h. Event-level route,
// free-text search, and non-aggregate search terms fall back to raw rum_events so
// intermediate routes, custom event names, error messages, and attributes match.
func sessionCanUseRollup(filters SessionFilters) bool {
	if filters.Route != "" || filters.Search != "" {
		return false
	}
	compiled, _, err := sessionSchema.ParseAndCompile(filters.Query, search.Aggregate)
	return err == nil && !compiled.RawOnly
}

// sessionCanUseTwoPhaseRollup returns true when the Top-K session_ids can be chosen
// using only lightweight SimpleAggregateFunction columns (timestamps, counts, maxes)
// before merging heavy string/HLL states for the final page of <= 101 sessions.
func sessionCanUseTwoPhaseRollup(filters SessionFilters) bool {
	return sessionCanUseRollup(filters) &&
		filters.Release == "" && filters.Browser == "" && filters.DeviceType == "" && filters.Country == "" &&
		filters.MinimumEvents == 0 && filters.Sort != "events"
}

func buildSessionListQuery(filters SessionFilters, sort string) (string, []any) {
	if sessionCanUseTwoPhaseRollup(filters) {
		outerOrder := map[string]string{
			"latest":   "session_ended_at DESC, session_id DESC",
			"duration": "duration_seconds DESC, session_ended_at DESC",
			"errors":   "error_count DESC, session_ended_at DESC",
		}[sort]
		innerOrder := map[string]string{
			"latest":   "max(ended_at) DESC, session_id DESC",
			"duration": "toUInt64(greatest(0,dateDiff('second',min(started_at),max(ended_at)))) DESC, max(ended_at) DESC",
			"errors":   "sum(errors) DESC, max(ended_at) DESC",
		}[sort]
		where, whereArgs := sessionRollupWhere(filters)
		innerHaving, innerHavingArgs := sessionRollupLightHaving(filters)
		query := `SELECT session_id,
			argMinMerge(visitor_id),argMaxIfMerge(user_id),min(started_at) AS session_started_at,max(ended_at) AS session_ended_at,
			toUInt64(greatest(0,dateDiff('second',session_started_at,session_ended_at))) AS duration_seconds,
			uniqCombined64Merge(events) AS event_count,
			sum(page_views) AS page_view_count,
			sum(errors) AS error_count,
			sum(api_failures) AS api_failure_count,
			sum(custom_events) AS custom_event_count,
			toString(argMax(environment,ended_at)) AS session_environment,
			argMaxMerge(release) AS session_release,
			toString(argMaxMerge(browser)) AS session_browser,
			toString(argMaxMerge(os)) AS session_os,
			toString(argMaxMerge(device_type)) AS session_device_type,
			trimBoth(argMaxMerge(country),concat(char(0),' ')) AS session_country,
			argMinIfMerge(entry_route),argMaxIfMerge(exit_route),
			max(slowest_api) AS session_slowest_api,sum(poor_vitals),max(lcp),max(inp),max(cls)
		FROM session_metrics_1h WHERE ` + where + ` AND session_id IN (
			SELECT session_id FROM session_metrics_1h WHERE ` + where + ` GROUP BY session_id` + innerHaving + ` ORDER BY ` + innerOrder + ` LIMIT ? OFFSET ?
		) GROUP BY session_id ORDER BY ` + outerOrder
		arguments := make([]any, 0, len(whereArgs)*2+len(innerHavingArgs)+2)
		arguments = append(arguments, whereArgs...)
		arguments = append(arguments, whereArgs...)
		arguments = append(arguments, innerHavingArgs...)
		arguments = append(arguments, filters.Limit+1, (filters.Page-1)*filters.Limit)
		return query, arguments
	}
	if sessionCanUseRollup(filters) {
		order := map[string]string{
			"latest":   "session_ended_at DESC, session_id DESC",
			"duration": "duration_seconds DESC, session_ended_at DESC",
			"events":   "event_count DESC, session_ended_at DESC",
			"errors":   "error_count DESC, session_ended_at DESC",
		}[sort]
		where, arguments := sessionRollupWhere(filters)
		having, havingArguments := sessionRollupHaving(filters)
		query := `SELECT session_id,
			argMinMerge(visitor_id),argMaxIfMerge(user_id),min(started_at) AS session_started_at,max(ended_at) AS session_ended_at,
			toUInt64(greatest(0,dateDiff('second',session_started_at,session_ended_at))) AS duration_seconds,
			uniqCombined64Merge(events) AS event_count,
			sum(page_views) AS page_view_count,
			sum(errors) AS error_count,
			sum(api_failures) AS api_failure_count,
			sum(custom_events) AS custom_event_count,
			toString(argMax(environment,ended_at)) AS session_environment,
			argMaxMerge(release) AS session_release,
			toString(argMaxMerge(browser)) AS session_browser,
			toString(argMaxMerge(os)) AS session_os,
			toString(argMaxMerge(device_type)) AS session_device_type,
			trimBoth(argMaxMerge(country),concat(char(0),' ')) AS session_country,
			argMinIfMerge(entry_route),argMaxIfMerge(exit_route),
			max(slowest_api) AS session_slowest_api,sum(poor_vitals),max(lcp),max(inp),max(cls)
		FROM session_metrics_1h WHERE ` + where + ` GROUP BY session_id` + having + ` ORDER BY ` + order + ` LIMIT ? OFFSET ?`
		arguments = append(arguments, havingArguments...)
		arguments = append(arguments, filters.Limit+1, (filters.Page-1)*filters.Limit)
		return query, arguments
	}
	order := map[string]string{
		"latest":   "ended_at DESC, session_id DESC",
		"duration": "duration_seconds DESC, ended_at DESC",
		"events":   "event_count DESC, ended_at DESC",
		"errors":   "error_count DESC, ended_at DESC",
	}[sort]
	where, arguments := sessionWhere(filters)
	having, havingArguments := sessionHaving(filters)
	query := `SELECT session_id,
		argMin(anonymous_user_id,timestamp),argMaxIf(user_id,timestamp,user_id!=''),min(timestamp) AS started_at,max(timestamp) AS ended_at,
		toUInt64(greatest(0,dateDiff('second',started_at,ended_at))) AS duration_seconds,
		uniqCombined64(event_id) AS event_count,
		countIf(event_type='page_view') AS page_view_count,
		` + errorOccurrences + ` AS error_count,
		countIf(event_type='api' AND (api_failure!='' OR api_status=0 OR api_status>=400)) AS api_failure_count,
		countIf(event_type='custom') AS custom_event_count,
		argMax(environment,timestamp),argMax(release,timestamp),argMax(browser,timestamp),argMax(os,timestamp),
		argMax(device_type,timestamp),argMax(toString(country),timestamp),
		argMinIf(if(route!='',route,page_url_normalized),timestamp,route!='' OR page_url_normalized!=''),
		argMaxIf(if(route!='',route,page_url_normalized),timestamp,route!='' OR page_url_normalized!=''),
		maxIf(duration_ms,event_type='api'),countIf(event_type='web_vital' AND metric_rating='poor'),maxIf(metric_value,metric_name='LCP'),
		maxIf(metric_value,metric_name='INP'),maxIf(metric_value,metric_name='CLS')
	FROM rum_events WHERE ` + where + ` GROUP BY session_id` + having + ` ORDER BY ` + order + ` LIMIT ? OFFSET ?`
	arguments = append(arguments, havingArguments...)
	arguments = append(arguments, filters.Limit+1, (filters.Page-1)*filters.Limit)
	return query, arguments
}

func sessionRollupWhere(filters SessionFilters) (string, []any) {
	clauses := []string{"project_id=?", "bucket>=?", "bucket<?"}
	arguments := []any{filters.ProjectID, filters.From.Truncate(time.Hour), filters.To}
	if filters.Environment != "" {
		clauses = append(clauses, "environment=?")
		arguments = append(arguments, filters.Environment)
	}
	if len(filters.SessionIDs) > 0 {
		clauses = append(clauses, sessionIDInClause(len(filters.SessionIDs)))
		for _, id := range filters.SessionIDs {
			arguments = append(arguments, id)
		}
	}
	return strings.Join(clauses, " AND "), arguments
}

func sessionRollupLightHaving(filters SessionFilters) (string, []any) {
	clauses := []string{"max(ended_at)>=?", "min(started_at)<?"}
	arguments := []any{filters.From, filters.To}
	switch filters.Signal {
	case "error":
		clauses = append(clauses, "sum(errors)>0")
	case "api_failure":
		clauses = append(clauses, "sum(api_failures)>0")
	case "slow_api":
		clauses = append(clauses, "max(slowest_api)>=1000")
	case "poor_vital":
		clauses = append(clauses, "sum(poor_vitals)>0")
	}
	if filters.MinimumDuration > 0 {
		clauses = append(clauses, "toUInt64(greatest(0,dateDiff('second',min(started_at),max(ended_at))))>=?")
		arguments = append(arguments, filters.MinimumDuration)
	}
	compiled, _, _ := sessionSchema.ParseAndCompile(filters.Query, search.Aggregate)
	for _, clause := range compiled.Having {
		clauses = append(clauses, clause.SQL)
		arguments = append(arguments, clause.Args...)
	}
	return " HAVING " + strings.Join(clauses, " AND "), arguments
}

func sessionRollupHaving(filters SessionFilters) (string, []any) {
	clauses := []string{"session_ended_at>=?", "session_started_at<?"}
	arguments := []any{filters.From, filters.To}
	for _, filter := range []struct{ column, value string }{
		{"session_release", filters.Release}, {"session_browser", filters.Browser},
		{"session_device_type", filters.DeviceType}, {"session_country", filters.Country},
	} {
		if filter.value != "" {
			clauses = append(clauses, filter.column+"=?")
			arguments = append(arguments, filter.value)
		}
	}
	switch filters.Signal {
	case "error":
		clauses = append(clauses, "error_count>0")
	case "api_failure":
		clauses = append(clauses, "api_failure_count>0")
	case "slow_api":
		clauses = append(clauses, "session_slowest_api>=1000")
	case "poor_vital":
		clauses = append(clauses, "sum(poor_vitals)>0")
	}
	if filters.MinimumEvents > 0 {
		clauses = append(clauses, "event_count>=?")
		arguments = append(arguments, filters.MinimumEvents)
	}
	if filters.MinimumDuration > 0 {
		clauses = append(clauses, "duration_seconds>=?")
		arguments = append(arguments, filters.MinimumDuration)
	}
	compiled, _, _ := sessionSchema.ParseAndCompile(filters.Query, search.Aggregate)
	for _, clause := range compiled.Having {
		clauses = append(clauses, clause.SQL)
		arguments = append(arguments, clause.Args...)
	}
	return " HAVING " + strings.Join(clauses, " AND "), arguments
}

func sessionWhere(filters SessionFilters) (string, []any) {
	clauses := []string{"project_id=?", "timestamp>=?", "timestamp<?", "session_id!=toUUID('00000000-0000-0000-0000-000000000000')", "NOT has(ingest_flags,'synthetic')"}
	arguments := []any{filters.ProjectID, filters.From, filters.To}
	for _, filter := range []struct{ column, value string }{
		{"environment", filters.Environment}, {"release", filters.Release}, {"browser", filters.Browser},
		{"device_type", filters.DeviceType}, {"country", filters.Country},
	} {
		if filter.value != "" {
			clauses = append(clauses, filter.column+"=?")
			arguments = append(arguments, filter.value)
		}
	}
	if len(filters.SessionIDs) > 0 {
		clauses = append(clauses, sessionIDInClause(len(filters.SessionIDs)))
		for _, id := range filters.SessionIDs {
			arguments = append(arguments, id)
		}
	}
	return strings.Join(clauses, " AND "), arguments
}

func sessionIDInClause(count int) string {
	placeholders := make([]string, count)
	for i := range placeholders {
		placeholders[i] = "?"
	}
	return "session_id IN (" + strings.Join(placeholders, ",") + ")"
}

func sessionHaving(filters SessionFilters) (string, []any) {
	clauses := make([]string, 0, 5)
	arguments := make([]any, 0, 6)
	if filters.Route != "" {
		clauses = append(clauses, "countIf(route=? OR page_url_normalized=?)>0")
		arguments = append(arguments, filters.Route, filters.Route)
	}
	if filters.Search != "" {
		clauses = append(clauses, `(positionCaseInsensitiveUTF8(toString(session_id),?)>0 OR
			countIf(positionCaseInsensitiveUTF8(anonymous_user_id,?)>0 OR positionCaseInsensitiveUTF8(user_id,?)>0 OR positionCaseInsensitiveUTF8(route,?)>0 OR
			positionCaseInsensitiveUTF8(page_url_normalized,?)>0 OR positionCaseInsensitiveUTF8(custom_name,?)>0 OR
			positionCaseInsensitiveUTF8(error_message,?)>0)>0)`)
		for range 7 {
			arguments = append(arguments, filters.Search)
		}
	}
	switch filters.Signal {
	case "error":
		clauses = append(clauses, "error_count>0")
	case "api_failure":
		clauses = append(clauses, "api_failure_count>0")
	case "slow_api":
		clauses = append(clauses, "maxIf(duration_ms,event_type='api')>=1000")
	case "poor_vital":
		clauses = append(clauses, "countIf(event_type='web_vital' AND metric_rating='poor')>0")
	}
	if filters.MinimumEvents > 0 {
		clauses = append(clauses, "event_count>=?")
		arguments = append(arguments, filters.MinimumEvents)
	}
	if filters.MinimumDuration > 0 {
		clauses = append(clauses, "duration_seconds>=?")
		arguments = append(arguments, filters.MinimumDuration)
	}
	compiled, _, _ := sessionSchema.ParseAndCompile(filters.Query, search.Raw)
	for _, clause := range append(compiled.Where, compiled.Having...) {
		clauses = append(clauses, clause.SQL)
		arguments = append(arguments, clause.Args...)
	}
	if len(clauses) == 0 {
		return "", arguments
	}
	return " HAVING " + strings.Join(clauses, " AND "), arguments
}

func scanSessions(rows *sql.Rows) ([]SessionSummary, error) {
	defer func() { _ = rows.Close() }()
	result := make([]SessionSummary, 0)
	for rows.Next() {
		var session SessionSummary
		if err := rows.Scan(&session.SessionID, &session.VisitorID, &session.UserID, &session.StartedAt, &session.EndedAt,
			&session.DurationSeconds, &session.Events, &session.PageViews, &session.Errors, &session.APIFailures,
			&session.CustomEvents, &session.Environment, &session.Release, &session.Browser, &session.OS,
			&session.DeviceType, &session.Country, &session.EntryRoute, &session.ExitRoute, &session.SlowestAPI, &session.PoorVitals,
			&session.LCP, &session.INP, &session.CLS); err != nil {
			return nil, fmt.Errorf("scan session: %w", err)
		}
		session.StartedAt, session.EndedAt = session.StartedAt.UTC(), session.EndedAt.UTC()
		session.Country = strings.Trim(session.Country, "\x00 ")
		result = append(result, session)
	}
	return result, rows.Err()
}

func (repository *SessionRepository) readSessionFacets(ctx context.Context, filters SessionFilters) (SessionFacets, error) {
	query := `SELECT tupleElement(pair,1) AS dimension,tupleElement(pair,2) AS value,count() AS sessions
		FROM (
			SELECT arrayJoin([
				('environment',toString(argMax(environment,ended_at))),
				('release',argMaxMerge(release)),
				('browser',toString(argMaxMerge(browser))),
				('device_type',toString(argMaxMerge(device_type))),
				('country',trimBoth(argMaxMerge(country),concat(char(0),' ')))
			]) AS pair
			FROM session_metrics_1h
			WHERE project_id=? AND bucket>=? AND bucket<?
			GROUP BY session_id
			HAVING max(ended_at)>=? AND min(started_at)<?
		)
		WHERE tupleElement(pair,2)!=''
		GROUP BY dimension,value
		ORDER BY dimension ASC,sessions DESC,value ASC
		LIMIT 20 BY dimension`
	rows, err := repository.database.QueryContext(ctx, query, filters.ProjectID, filters.From.Truncate(time.Hour), filters.To, filters.From, filters.To)
	if err != nil {
		return SessionFacets{}, fmt.Errorf("query session facets: %w", err)
	}
	defer func() { _ = rows.Close() }()
	facets := SessionFacets{Environments: []SessionFacet{}, Releases: []SessionFacet{}, Browsers: []SessionFacet{}, DeviceTypes: []SessionFacet{}, Countries: []SessionFacet{}}
	for rows.Next() {
		var dimension string
		var facet SessionFacet
		if err := rows.Scan(&dimension, &facet.Value, &facet.Sessions); err != nil {
			return SessionFacets{}, fmt.Errorf("scan session facet: %w", err)
		}
		facet.Value = strings.Trim(facet.Value, "\x00 ")
		if facet.Value == "" {
			continue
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
