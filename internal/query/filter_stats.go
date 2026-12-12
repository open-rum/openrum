package query

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/google/uuid"
)

type FilterCounts struct {
	Enforced uint64 `json:"enforced"`
	DryRun   uint64 `json:"dry_run"`
}

type FilterStats struct {
	Totals  FilterCounts            `json:"totals"`
	Builtin map[string]FilterCounts `json:"builtin"`
	Rules   map[string]FilterCounts `json:"rules"`
}

type FilterStatsRepository struct{ database *sql.DB }

func NewFilterStatsRepository(database *sql.DB) *FilterStatsRepository {
	return &FilterStatsRepository{database: database}
}

// Get includes historical rule IDs even after a rule is removed. A separate
// total row counts each event once per mode across overlapping matches.
func (repository *FilterStatsRepository) Get(ctx context.Context, projectID uuid.UUID, from, to time.Time) (FilterStats, error) {
	if projectID == uuid.Nil || !from.Before(to) || to.Sub(from) > 7*24*time.Hour {
		return FilterStats{}, errors.New("invalid filter statistics window")
	}
	rows, err := repository.database.QueryContext(boundedQueryContext(ctx), `SELECT reason,rule_id,sum(enforced),sum(dry_run)
		FROM filter_metrics_1m WHERE project_id=? AND bucket>=? AND bucket<? AND aggregate_expires_at>now64(3)
		GROUP BY reason,rule_id LIMIT 1001`, projectID, from.UTC(), to.UTC())
	if err != nil {
		return FilterStats{}, err
	}
	defer func() { _ = rows.Close() }()
	result := FilterStats{Builtin: make(map[string]FilterCounts), Rules: make(map[string]FilterCounts)}
	for count := 1; rows.Next(); count++ {
		var reason, ruleID string
		var counts FilterCounts
		if err := rows.Scan(&reason, &ruleID, &counts.Enforced, &counts.DryRun); err != nil {
			return FilterStats{}, err
		}
		switch reason {
		case "total":
			result.Totals = counts
		case "rule":
			result.Rules[ruleID] = counts
		default:
			result.Builtin[reason] = counts
		}
		if count > 1000 {
			return FilterStats{}, errors.New("too many historical filter rules")
		}
	}
	return result, rows.Err()
}
