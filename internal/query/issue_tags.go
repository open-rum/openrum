package query

import (
	"context"
	"fmt"
)

type IssueTagValue struct {
	Value  string `json:"value"`
	Events uint64 `json:"events"`
}

type IssueTag struct {
	Field  string          `json:"field"`
	Values []IssueTagValue `json:"values"`
}

// Tags reads dimensions missing from the five-minute rollup on drawer open
// (or eagerly for mobile issues so OS, dist, and device model appear in the preview).
// Bound the result to built-in dimensions and the twenty most frequent SDK keys.
func (repository *IssuesRepository) Tags(ctx context.Context, requested IssueFilters) ([]IssueTag, error) {
	filters, _, err := normalizeIssueFilters(requested)
	if err != nil || filters.Fingerprint == "" {
		return nil, ErrInvalidIssueFilters
	}
	where, args := issueEventWhere(filters)
	rows, err := repository.database.QueryContext(boundedQueryContext(ctx), `
SELECT dimension, tag_value, event_count FROM (
 SELECT tupleElement(pair,1) AS dimension, tupleElement(pair,2) AS tag_value,
 `+issueRawOccurrences+` AS event_count,
 sum(event_count) OVER (PARTITION BY dimension) AS coverage
 FROM (SELECT event_id,error_repeat_count,os,browser_version,dist,route,attributes FROM rum_events WHERE `+where+`)
 ARRAY JOIN arrayConcat(
 [
  ('os',toString(os)),
  ('dist',dist),
  ('browser.version',toString(browser_version)),
  ('route',route),
  ('attributes.device.model',attributes['device.model']),
  ('attributes.device.network_type',attributes['device.network_type'])
 ],
 arrayMap(k -> (concat('attributes.', k), attributes[k]), arrayFilter(k -> startsWith(k,'tag.'),mapKeys(attributes)))
 ) AS pair
 WHERE tag_value != ''
 GROUP BY dimension, tag_value
) ORDER BY startsWith(dimension,'attributes.tag.'),coverage DESC,dimension,event_count DESC,tag_value
LIMIT 20 BY dimension
LIMIT 520`, args...)
	if err != nil {
		return nil, fmt.Errorf("query issue tags: %w", err)
	}
	defer func() { _ = rows.Close() }()
	tags := []IssueTag{}
	custom := 0
	for rows.Next() {
		var field string
		var item IssueTagValue
		if err := rows.Scan(&field, &item.Value, &item.Events); err != nil {
			return nil, err
		}
		if len(tags) == 0 || tags[len(tags)-1].Field != field {
			if !isBuiltInIssueTag(field) {
				custom++
				if custom > 20 {
					break
				}
			}
			tags = append(tags, IssueTag{Field: field})
		}
		tag := &tags[len(tags)-1]
		tag.Values = append(tag.Values, item)
	}
	return tags, rows.Err()
}

func isBuiltInIssueTag(field string) bool {
	switch field {
	case "os", "dist", "browser.version", "route", "attributes.device.model", "attributes.device.network_type":
		return true
	default:
		return false
	}
}
