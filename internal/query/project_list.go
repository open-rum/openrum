package query

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/google/uuid"
)

type ProjectListPoint struct {
	Bucket      time.Time `json:"bucket"`
	ErrorEvents uint64    `json:"errorEvents"`
}

type ProjectListSummary struct {
	HasData          bool               `json:"hasData"`
	PageViews        float64            `json:"pageViews"`
	UniqueUsers      uint64             `json:"uniqueUsers"`
	ErrorEvents      uint64             `json:"errorEvents"`
	LatestReceivedAt *time.Time         `json:"latestReceivedAt"`
	Series           []ProjectListPoint `json:"series"`
}

type ProjectListSummaries struct {
	From            time.Time                        `json:"from"`
	To              time.Time                        `json:"to"`
	IntervalSeconds int64                            `json:"intervalSeconds"`
	Summaries       map[uuid.UUID]ProjectListSummary `json:"summaries"`
}

// ProjectList reads the same rollups as Overview for an authorized set of
// projects. Merging the UV states over the whole window avoids summing hourly UVs.
func (repository *OverviewRepository) ProjectList(ctx context.Context, projectIDs []uuid.UUID) (ProjectListSummaries, error) {
	const window = 24 * time.Hour
	interval := ConsoleSeriesInterval(window, time.Minute)
	to := repository.now().UTC().Truncate(interval)
	from := to.Add(-window)
	result := ProjectListSummaries{
		From: from, To: to, IntervalSeconds: int64(interval / time.Second),
		Summaries: make(map[uuid.UUID]ProjectListSummary, len(projectIDs)),
	}
	if len(projectIDs) == 0 {
		return result, nil
	}

	ids := clickhouse.GroupSet{Value: make([]any, 0, len(projectIDs))}
	for _, id := range projectIDs {
		ids.Value = append(ids.Value, id.String())
		result.Summaries[id] = ProjectListSummary{Series: []ProjectListPoint{}}
	}
	ctx, cancel := context.WithTimeout(boundedQueryContext(ctx), OverviewQueryTimeout())
	defer cancel()
	// ClickHouse 25.8 can fail to evaluate GROUPING(point) on Distributed tables.
	// Only the project subtotal omits the time bucket, so mark it with NULL.
	statement := fmt.Sprintf(`
SELECT project_id, toStartOfInterval(bucket, INTERVAL %d MINUTE) AS point,
       coalesce(sumMerge(page_view_estimated), 0), coalesce(uniqCombined64Merge(unique_users), 0),
       coalesce(uniqCombined64Merge(error_events), 0),
       maxMerge(latest_received_at)
FROM project_metrics_1m
WHERE project_id IN ? AND bucket >= ? AND bucket < ?
GROUP BY GROUPING SETS ((project_id), (project_id, point))
ORDER BY project_id, point
SETTINGS group_by_use_nulls = 1`, int(interval/time.Minute))
	rows, err := repository.database.QueryContext(ctx, statement, ids, from, to)
	if err != nil {
		return ProjectListSummaries{}, fmt.Errorf("query project list metrics: %w", err)
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var id uuid.UUID
		var bucket, receivedAt sql.NullTime
		var users, errorEvents uint64
		var pageViews float64
		if err := rows.Scan(&id, &bucket, &pageViews, &users, &errorEvents, &receivedAt); err != nil {
			return ProjectListSummaries{}, fmt.Errorf("scan project list metrics: %w", err)
		}
		summary := result.Summaries[id]
		if !bucket.Valid {
			summary.PageViews, summary.UniqueUsers, summary.ErrorEvents = pageViews, users, errorEvents
			summary.HasData = true
			if receivedAt.Valid {
				summary.LatestReceivedAt = &receivedAt.Time
			}
		} else {
			summary.Series = append(summary.Series, ProjectListPoint{Bucket: bucket.Time, ErrorEvents: errorEvents})
		}
		result.Summaries[id] = summary
	}
	return result, rows.Err()
}
