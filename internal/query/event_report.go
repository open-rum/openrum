package query

import (
	"context"
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

// EventReportOptions names fields, never SQL expressions. Keep attribute and
// measurement namespaces distinct even if an SDK reports a property named "count".
type EventReportOptions struct {
	// TrendValues requests only the time buckets of up to five ranked values.
	TrendValues []string            `json:"trendValues,omitempty"`
	Groups      []string            `json:"groups,omitempty"`
	Rank        string              `json:"rank,omitempty"`
	Filters     map[string]string   `json:"filters,omitempty"`
	Excludes    map[string][]string `json:"excludes,omitempty"`
	Measures    []string            `json:"measures,omitempty"`
}
type ReportPoint struct {
	Key    []string           `json:"key"`
	Values map[string]float64 `json:"values"`
}
type EventReport struct {
	From            time.Time     `json:"from"`
	To              time.Time     `json:"to"`
	IntervalSeconds int           `json:"intervalSeconds"`
	Points          []ReportPoint `json:"points"`
	Seconds         int           `json:"seconds"`
	Raw             bool          `json:"raw"`
}

func (o EventReportOptions) valid() bool {
	if !validBehaviorDimension(o.Rank) || len(o.Groups) > 10 || len(o.Filters) > 12 || len(o.Excludes) > 12 || len(o.Measures) > 8 {
		return false
	}
	if len(o.TrendValues) > 5 || (len(o.TrendValues) > 0 && len(o.Measures) > 1) {
		return false
	}
	for i, value := range o.TrendValues {
		if slices.Contains(o.TrendValues[:i], value) || !boundedQueryDimension(value, 512) {
			return false
		}
	}
	for _, k := range o.Groups {
		if !validBehaviorDimension(k) {
			return false
		}
	}
	for k, v := range o.Filters {
		if !validBehaviorDimension(k) || !boundedQueryDimension(v, 512) {
			return false
		}
	}
	for k, vs := range o.Excludes {
		if !validBehaviorDimension(k) || len(vs) > 20 {
			return false
		}
		for _, v := range vs {
			if !boundedQueryDimension(v, 512) {
				return false
			}
		}
	}
	for _, k := range o.Measures {
		if !ValidMeasurementName(k) {
			return false
		}
	}
	return true
}

// ReportCatalog serves field choices independently of the current table layout.
func (r *BehaviorRepository) ReportCatalog(ctx context.Context, f BehaviorFilters) (any, error) {
	ctx = boundedQueryContext(ctx)
	if f.EventKind == "" {
		return r.catalog(ctx, f)
	}
	where, args := behaviorBaseWhere(f)
	rows, err := r.database.QueryContext(ctx, `SELECT dimension,dimension_value,uniqCombined64Merge(events) AS n
 FROM behavior_metrics_1m WHERE `+where+` AND dimension != 'all'
 GROUP BY dimension,dimension_value ORDER BY n DESC,dimension,dimension_value LIMIT 100 BY dimension LIMIT 5000`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	values := map[string][]string{}
	for rows.Next() {
		var k, v string
		var n uint64
		if err := rows.Scan(&k, &v, &n); err != nil {
			return nil, err
		}
		if validBehaviorDimension(k) {
			values[k] = append(values[k], v)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	keys := []string{}
	if f.EventKind == "custom" {
		measures, err := r.measurements(ctx, f)
		if err != nil {
			return nil, err
		}
		for _, m := range measures {
			keys = append(keys, m.Name)
		}
	}
	return map[string]any{"values": values, "numbers": keys}, nil
}

// UsesRawEvents is shared with report admission control. Ranked trends only
// need one dimension, except when a missing property value must be counted.
func (o EventReportOptions) UsesRawEvents() bool {
	if len(o.Filters) != 0 || len(o.Excludes) != 0 {
		return true
	}
	if len(o.TrendValues) == 0 {
		return len(o.Groups) > 1
	}
	return strings.HasPrefix(o.Rank, "property:") && slices.Contains(o.TrendValues, "")
}

func (r *BehaviorRepository) EventReport(ctx context.Context, f BehaviorFilters, o EventReportOptions) (EventReport, error) {
	var result EventReport
	f, err := NormalizeBehaviorFilters(f)
	if err != nil || !o.valid() || f.EventKind == "" || f.EventName == "" || f.Query != "" || len(o.Measures) > 0 && f.EventKind != "custom" {
		return result, ErrInvalidBehaviorFilters
	}
	if f.EventKind != "custom" && f.EventName != f.EventKind {
		return result, ErrInvalidBehaviorFilters
	}
	ctx = boundedQueryContext(ctx)
	interval := ConsoleSeriesInterval(f.To.Sub(f.From), time.Minute)
	result.From, result.To = f.From, f.To
	result.Seconds = int(interval / time.Second)
	result.IntervalSeconds = result.Seconds
	result.Points = []ReportPoint{}
	trendOnly := len(o.TrendValues) > 0
	result.Raw = o.UsesRawEvents()
	if result.Raw && f.To.Sub(f.From) > 7*24*time.Hour {
		return result, ErrBehaviorQueryTooExpensive
	}
	// The first array element identifies the series, the rest are unmodified
	// dimension values. Group all views together to avoid re-reading raw rows.
	point := func(col string) string {
		return fmt.Sprintf("['time',toString(intDiv(toUnixTimestamp(%s),%d)*%d)]", col, result.Seconds, result.Seconds)
	}
	where, args := behaviorBaseWhere(f)
	table := "behavior_metrics_1m"
	metrics := "uniqCombined64Merge(events),sumMerge(estimated),uniqCombined64Merge(unique_users),uniqCombined64Merge(unique_sessions),max(toUnixTimestamp(bucket))"
	by := "all"
	if len(o.Groups) > 0 {
		by = o.Groups[0]
	}
	prefix := []any{by, o.Rank}
	group := "arrayJoin(arrayFilter(a -> notEmpty(a),[if(dimension='all',['total'],[]),if(dimension='all'," + point("bucket") + ",[]),if(dimension=?,['row',dimension_value],[]),if(dimension=?,['rank',dimension_value],[])]))"
	rollupSuffix := " AND dimension IN ('all',?,?)"
	rollupArgs := []any{by, o.Rank}
	if trendOnly {
		group = fmt.Sprintf("['series',dimension_value,toString(intDiv(toUnixTimestamp(bucket),%d)*%d)]", result.Seconds, result.Seconds)
		prefix = nil
		rollupSuffix = " AND dimension=? AND dimension_value IN (?)"
		rollupArgs = []any{o.Rank, o.TrendValues}
	}
	where += rollupSuffix
	args = append(args, rollupArgs...)
	if result.Raw {
		table = "rum_events"
		where, args = behaviorRawWhere(f)
		prefix = nil
		dims := []string{"'row'"}
		for _, k := range o.Groups {
			expr, a := behaviorRawDimension(k)
			dims = append(dims, expr)
			prefix = append(prefix, a...)
		}
		rank, a := behaviorRawDimension(o.Rank)
		prefix = append(prefix, a...)
		group = "arrayJoin([['total']," + point("timestamp") + ",[" + strings.Join(dims, ",") + "],['rank'," + rank + "]])"
		if trendOnly {
			group = fmt.Sprintf("['series',%s,toString(intDiv(toUnixTimestamp(timestamp),%d)*%d)]", rank, result.Seconds, result.Seconds)
			prefix = append([]any{}, a...)
			where += " AND " + rank + " IN (?)"
			args = append(args, a...)
			args = append(args, o.TrendValues)
		}
		for k, v := range o.Filters {
			expr, a := behaviorRawDimension(k)
			where += " AND " + expr + "=?"
			args = append(args, a...)
			args = append(args, v)
		}
		for k, vs := range o.Excludes {
			if len(vs) == 0 {
				continue
			}
			expr, a := behaviorRawDimension(k)
			where += " AND " + expr + " NOT IN (?)"
			args = append(args, a...)
			args = append(args, vs)
		}
		metrics = behaviorRawMetrics + ",max(toUnixTimestamp(toStartOfMinute(timestamp)))"
		for _, key := range o.Measures {
			// Keys pass ValidMeasurementName; still bind each occurrence as data.
			metrics += ",countIf(mapContains(measurements,?)),sumIf(measurements[?],mapContains(measurements,?)),minIf(measurements[?],mapContains(measurements,?)),maxIf(measurements[?],mapContains(measurements,?)),toFloat64(quantileTDigestIf(0.95)(measurements[?],mapContains(measurements,?)))"
			for i := 0; i < 9; i++ {
				prefix = append(prefix, key)
			}
		}
	}
	const budget = " SETTINGS max_threads=2,max_rows_to_read=10000000,max_bytes_to_read=536870912,max_memory_usage=536870912,max_rows_to_group_by=20000"
	rows, err := r.database.QueryContext(ctx, "SELECT "+group+" AS slice_key,"+metrics+" FROM "+table+" WHERE "+where+" GROUP BY slice_key LIMIT 2050"+budget, append(prefix, args...)...)
	if err != nil {
		return result, err
	}
	defer func() { _ = rows.Close() }()
	type stats struct {
		n                  uint64
		sum, min, max, p95 float64
	}
	apply := func(v map[string]float64, key string, s stats) {
		if s.n > 0 {
			v["sum."+key] = s.sum
			v["avg."+key] = s.sum / float64(s.n)
			v["min."+key] = s.min
			v["max."+key] = s.max
			v["p95."+key] = s.p95
		}
	}
	index := map[string]map[string]float64{}
	for rows.Next() {
		var key []string
		var m BehaviorMetric
		var latest uint32
		dest := []any{&key, &m.Events, &m.Estimated, &m.UniqueUsers, &m.UniqueSessions, &latest}
		measures := make([]stats, len(o.Measures))
		if result.Raw {
			for i := range measures {
				s := &measures[i]
				dest = append(dest, &s.n, &s.sum, &s.min, &s.max, &s.p95)
			}
		}
		if err := rows.Scan(dest...); err != nil {
			return result, err
		}
		v := map[string]float64{"latest": float64(latest), "count": float64(m.Events), "users": float64(m.UniqueUsers), "sessions": float64(m.UniqueSessions), "estimated": m.Estimated}
		if m.UniqueUsers > 0 {
			v["perUser"] = float64(m.Events) / float64(m.UniqueUsers)
		}
		if result.Raw {
			for i, k := range o.Measures {
				apply(v, k, measures[i])
			}
		}
		index[strings.Join(key, "\x00")] = v
		result.Points = append(result.Points, ReportPoint{key, v})
	}
	if err := rows.Err(); err != nil {
		return result, err
	}
	if len(result.Points) >= 2050 {
		return result, ErrBehaviorCardinalityExceeded
	}
	if trendOnly {
		result.completeRankedCounts(o.TrendValues)
	}
	if result.Raw || len(o.Measures) == 0 {
		return result, nil
	}
	// Merge the existing digest at the requested percentile, including for trends.
	where, args = measurementWhere(f)
	args = append(args, rollupArgs...)
	args = append(args, o.Measures)
	numbers, err := r.database.QueryContext(ctx, "SELECT "+group+` AS slice_key,measurement,countMerge(samples),sumMerge(total),minMerge(minimum),maxMerge(maximum),toFloat64(quantilesTDigestMerge(0.95)(quantiles)[1]) FROM measurement_metrics_1m WHERE `+where+rollupSuffix+` AND measurement IN (?) GROUP BY slice_key,measurement LIMIT 16400`+budget, append(prefix, args...)...)
	if err != nil {
		return result, err
	}
	defer func() { _ = numbers.Close() }()
	for numbers.Next() {
		var key []string
		var name string
		var s stats
		if err := numbers.Scan(&key, &name, &s.n, &s.sum, &s.min, &s.max, &s.p95); err != nil {
			return result, err
		}
		if v := index[strings.Join(key, "\x00")]; v != nil {
			apply(v, name, s)
		}
	}
	return result, numbers.Err()
}

// Only complete counts in buckets observed by this exact query. No observation
// across any requested group is a gap, and no measurement is never a zero sum.
func (report *EventReport) completeRankedCounts(groups []string) {
	seen := make(map[string]map[string]map[string]float64)
	times := []string{}
	for _, p := range report.Points {
		bucket := p.Key[2]
		if seen[bucket] == nil {
			times = append(times, bucket)
			seen[bucket] = make(map[string]map[string]float64)
		}
		seen[bucket][p.Key[1]] = p.Values
	}
	sort.Slice(times, func(i, j int) bool {
		a, _ := strconv.ParseInt(times[i], 10, 64)
		b, _ := strconv.ParseInt(times[j], 10, 64)
		return a < b
	})
	report.Points = make([]ReportPoint, 0, len(times)*len(groups))
	for _, bucket := range times {
		for _, group := range groups {
			values := seen[bucket][group]
			if values == nil {
				values = map[string]float64{"count": 0}
			}
			report.Points = append(report.Points, ReportPoint{Key: []string{"series", group, bucket}, Values: values})
		}
	}
}
