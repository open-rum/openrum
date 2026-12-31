package query

import (
	"context"
	"time"
)

type NativeCounts struct {
	Sessions        uint64 `json:"sessions"`
	CrashedSessions uint64 `json:"crashedSessions"`
	AndroidSessions uint64 `json:"androidSessions"`
	ANRSessions     uint64 `json:"anrSessions"`
	Users           uint64 `json:"users"`
	CrashedUsers    uint64 `json:"crashedUsers"`
}

type NativePoint struct {
	Bucket time.Time `json:"bucket"`
	NativeCounts
}

type NativeOverview struct {
	NativeCounts

	Trend []NativePoint `json:"trend"`
}

// Attribute delayed reports to the session's monitoring start. Compute unique
// users across the full window independently of hourly and build boundaries.
func (repository *PerformanceRepository) nativeOverview(ctx context.Context, f MobilePerformanceFilters) (*NativeOverview, error) {
	if f.Route != "" || f.OS != "" || f.OSVersion != "" || f.DeviceType != "" || f.Country != "" {
		return nil, ErrInvalidPerformanceFilters
	}
	where, args := sessionRollupWhere(SessionFilters{ProjectID: f.ProjectID, Environment: f.Environment, From: f.From, To: f.To})
	having := "marker>=? AND marker<?"
	args = append(args, f.From, f.To)
	if f.Release != "" {
		having += " AND version=?"
		args = append(args, f.Release)
	}
	hours := int(ConsoleSeriesInterval(f.To.Sub(f.From), time.Hour) / time.Hour)
	rows, err := repository.database.QueryContext(boundedQueryContext(ctx), `
 SELECT toStartOfInterval(marker, toIntervalHour(?)) AS period, grouping(period),
 count(), countIf(crashed), countIf(android), countIf(android AND stalled),
 uniqExactIf(visitor,visitor!=''), uniqExactIf(visitor,visitor!='' AND crashed)
 FROM (
 SELECT session_id, max(rn_monitored_at) AS marker, max(rn_visitor) AS visitor,
 argMaxMerge(release) AS version, argMaxMerge(os)='Android' AS android,
 max(rn_crash_at)>=? AND max(rn_crash_at)<? AS crashed,
 max(rn_anr_at)>=? AND max(rn_anr_at)<? AS stalled
 FROM session_metrics_1h WHERE `+where+`
 AND (rn_monitored_at>0 OR rn_crash_at>0 OR rn_anr_at>0)
 GROUP BY session_id HAVING `+having+`
 ) GROUP BY GROUPING SETS ((period),()) ORDER BY period`, append([]any{hours, f.From, f.To, f.From, f.To}, args...)...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	result := &NativeOverview{Trend: []NativePoint{}}
	for rows.Next() {
		var p NativePoint
		var total uint64
		if err := rows.Scan(&p.Bucket, &total, &p.Sessions, &p.CrashedSessions, &p.AndroidSessions, &p.ANRSessions, &p.Users, &p.CrashedUsers); err != nil {
			return nil, err
		}
		if total != 0 {
			result.NativeCounts = p.NativeCounts
		} else {
			result.Trend = append(result.Trend, p)
		}
	}
	return result, rows.Err()
}

// Setup polls for the latest signal only, without computing cohorts or trends.
func (repository *PerformanceRepository) nativeMarker(ctx context.Context, f MobilePerformanceFilters) (time.Time, error) {
	where, args := sessionRollupWhere(SessionFilters{ProjectID: f.ProjectID, Environment: f.Environment, From: f.From, To: f.To})
	var last time.Time
	err := repository.database.QueryRowContext(boundedQueryContext(ctx), `
 SELECT max(rn_monitored_at) FROM session_metrics_1h WHERE `+where+`
 AND rn_monitored_at>=? AND rn_monitored_at<?`, append(args, f.From, f.To)...).Scan(&last)
	return last, err
}
