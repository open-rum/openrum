package query

import (
	"context"
	"time"
)

// Previous buckets are shifted onto the current axis before aggregation so
// non-aligned ranges have identical partial edges and point counts.
type BehaviorPrevious struct {
	Totals BehaviorMetric       `json:"totals"`
	Trend  []BehaviorTrendPoint `json:"trend"`
}

func previousWindow(f BehaviorFilters) (BehaviorFilters, bool) {
	span := f.To.Sub(f.From)
	if span <= 0 || span > 7*24*time.Hour || span%time.Minute != 0 || behaviorUsesRawEvents(f) {
		return f, false
	}
	f.To = f.From
	f.From = f.From.Add(-span)
	return f, true
}

func (r *BehaviorRepository) optionalCatalog(ctx context.Context, f BehaviorFilters) ([]BehaviorEventSummary, error) {
	if f.Projection == "detail" {
		return []BehaviorEventSummary{}, nil
	}
	return r.catalog(ctx, f)
}

func (r *BehaviorRepository) directory(ctx context.Context, f BehaviorFilters, interval string, totals BehaviorMetric, latest *time.Time) (BehaviorAnalytics, error) {
	entries, err := r.catalog(ctx, f)
	if err != nil {
		return BehaviorAnalytics{}, err
	}
	var changes *CustomEventChanges
	if prev, ok := previousWindow(f); ok && len(entries) > 0 {
		prev.EventKind, prev.EventName, prev.Query = "", "", ""
		changes = r.previousCounts(ctx, prev, entries)
	}
	return BehaviorAnalytics{From: f.From, To: f.To, Dimension: f.Dimension, Interval: interval, Totals: totals, Catalog: entries, CustomChanges: changes, SampleCount: totals.Events, Freshness: behaviorFreshness(latest, r.now()), RowLimit: behaviorDimensionLimit(f.Dimension),
		Trend: []BehaviorTrendPoint{}, Breakdown: []BehaviorBreakdown{}, Properties: []BehaviorPropertySummary{}, Measurements: []BehaviorMeasurementSummary{}}, nil
}

type CustomEventChange struct {
	Name           string `json:"name"`
	Events         uint64 `json:"events"`
	PreviousEvents uint64 `json:"previousEvents"`
}

type CustomEventChanges struct {
	Increase *CustomEventChange `json:"increase,omitempty"`
	Decrease *CustomEventChange `json:"decrease,omitempty"`
}

func (changes *CustomEventChanges) consider(item CustomEventChange) {
	if item.Events == item.PreviousEvents {
		return
	}
	best := &changes.Increase
	if item.Events < item.PreviousEvents {
		best = &changes.Decrease
	}
	magnitude := func(e CustomEventChange) uint64 {
		return max(e.Events, e.PreviousEvents) - min(e.Events, e.PreviousEvents)
	}
	if *best == nil || magnitude(item) > magnitude(**best) || magnitude(item) == magnitude(**best) && item.Name < (*best).Name {
		*best = &item
	}
}

// The catalog contains only this period's top events. Read prior counts even
// for events which disappeared. Only a full catalog needs both periods here,
// since an event outside the top 200 may still have a nonzero current count.
func (r *BehaviorRepository) previousCounts(ctx context.Context, f BehaviorFilters, entries []BehaviorEventSummary) *CustomEventChanges {
	ctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	boundary := f.To
	if len(entries) == behaviorCatalogLimit {
		f.To = f.To.Add(f.To.Sub(f.From))
	}
	where, args := behaviorWhere(f, "all")
	rows, err := r.database.QueryContext(ctx, `SELECT event_kind,event_name,bucket>=? AS is_current,uniqCombined64Merge(events)
 FROM behavior_metrics_1m WHERE `+where+`
 GROUP BY event_kind,event_name,is_current
 SETTINGS max_threads=2,max_execution_time=1,max_rows_to_group_by=20000,max_memory_usage=268435456,max_rows_to_read=10000000,max_bytes_to_read=536870912`, append([]any{boundary}, args...)...)
	if err != nil {
		return nil
	}
	defer func() { _ = rows.Close() }()
	previous := map[[2]string]uint64{}
	current := map[[2]string]uint64{}
	for rows.Next() {
		var key [2]string
		var count uint64
		var now uint8
		if rows.Scan(&key[0], &key[1], &now, &count) != nil {
			return nil
		}
		if now == 1 {
			current[key] = count
		} else {
			previous[key] = count
		}
	}
	// Missing history or partial reads must not look like a spike.
	if rows.Err() != nil || len(previous) == 0 {
		return nil
	}
	for i, e := range entries {
		key := [2]string{e.Kind, e.Name}
		count := previous[key]
		entries[i].PreviousEvents = &count
		current[key] = e.Metric.Events
	}
	changes := &CustomEventChanges{}
	for key, n := range current {
		if key[0] == "custom" {
			changes.consider(CustomEventChange{Name: key[1], Events: n, PreviousEvents: previous[key]})
		}
	}
	for key, n := range previous {
		if key[0] == "custom" && current[key] == 0 {
			changes.consider(CustomEventChange{Name: key[1], PreviousEvents: n})
		}
	}
	return changes
}

func (r *BehaviorRepository) previousDetail(ctx context.Context, f BehaviorFilters, interval string) *BehaviorPrevious {
	prev, ok := previousWindow(f)
	if !ok || f.Projection != "detail" {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	where, args := behaviorWhere(prev, prev.Dimension)
	args = append([]any{int64(f.To.Sub(f.From) / time.Minute)}, args...)
	// Roll up distinct states, never sum per-bucket users or sessions.
	rows, err := r.database.QueryContext(ctx, `SELECT if(is_total=1,toDateTime(0),toStartOfInterval(addMinutes(bucket,?), INTERVAL `+interval+`)) AS point,
 is_total,uniqCombined64Merge(events),uniqCombined64Merge(unique_users),uniqCombined64Merge(unique_sessions)
 FROM behavior_metrics_1m ARRAY JOIN [0,1] AS is_total WHERE `+where+` GROUP BY is_total,point ORDER BY point SETTINGS max_threads=2, max_execution_time=1`, args...)
	if err != nil {
		return nil
	}
	defer func() { _ = rows.Close() }()
	var result BehaviorPrevious
	for rows.Next() {
		var point BehaviorTrendPoint
		var total uint8
		m := &point.Metric
		if rows.Scan(&point.Bucket, &total, &m.Events, &m.UniqueUsers, &m.UniqueSessions) != nil {
			return nil
		}
		m.Approximate = true
		if total != 0 {
			result.Totals = *m
		} else {
			point.Bucket = point.Bucket.UTC()
			result.Trend = append(result.Trend, point)
		}
	}
	if rows.Err() != nil || result.Totals.Events == 0 {
		return nil
	}
	return &result
}
