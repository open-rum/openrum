package query

import (
	"context"
	"math"
	"regexp"
)

type WeChatExperience struct {
	Dimension   string   `json:"dimension"`
	Value       string   `json:"value"`
	Visitors    uint64   `json:"visitors"`
	Affected    uint64   `json:"affected"`
	Sessions    uint64   `json:"sessions"`
	Requests    uint64   `json:"requests"`
	Failures    uint64   `json:"failures"`
	Cold        *float64 `json:"cold"`
	Initial     *float64 `json:"initial"`
	Interactive *float64 `json:"interactive"`
}

var wxVersion = regexp.MustCompile(`^[0-9]{1,3}([.][0-9]{1,4}){1,3}$`)
var wxScene = regexp.MustCompile(`^[1-9][0-9]{3}$`)

func validWeChatFilters(f MobilePerformanceFilters) bool {
	if f.View != "wechat" {
		return f.WeChatVersion == "" && f.BaseLibrary == "" && f.Scene == ""
	}
	return f.OSVersion == "" && f.DeviceType == "" && f.Country == "" &&
		(f.WeChatVersion == "" || wxVersion.MatchString(f.WeChatVersion)) &&
		(f.BaseLibrary == "" || wxVersion.MatchString(f.BaseLibrary)) &&
		(f.Scene == "" || wxScene.MatchString(f.Scene))
}

// Merge the total independently. Visitors can enter through more than one scene.
func (repository *PerformanceRepository) wechatExperience(ctx context.Context, f MobilePerformanceFilters) ([]WeChatExperience, error) {
	where, args := mobileAggregateWhere(f)
	for _, filter := range []struct{ column, value string }{{"client_version", f.WeChatVersion}, {"base_library", f.BaseLibrary}, {"scene", f.Scene}} {
		if filter.value != "" {
			where += " AND " + filter.column + " = ?"
			args = append(args, filter.value)
		}
	}
	rows, err := repository.database.QueryContext(boundedQueryContext(ctx), `
 SELECT facet.1 AS dimension, facet.2 AS label,
 uniqCombined64IfMerge(visitors) AS users,uniqCombined64IfMerge(affected),uniqCombined64Merge(sessions),
 uniqCombined64IfMerge(requests),uniqCombined64IfMerge(failures),
 quantilesTDigestIfMerge(0.75)(cold)[1],quantilesTDigestIfMerge(0.75)(initial)[1],quantilesTDigestIfMerge(0.75)(interactive)[1]
 FROM wechat_experience_1m
 ARRAY JOIN [('total','all'),('scene',scene),('wechatVersion',client_version),('baseLibrary',base_library)] AS facet
 WHERE `+where+` AND facet.2 != ''
 GROUP BY dimension,label ORDER BY dimension, users DESC,label LIMIT 20 BY dimension`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var result []WeChatExperience
	for rows.Next() {
		var item WeChatExperience
		var cold, initial, interactive float64
		if err := rows.Scan(&item.Dimension, &item.Value, &item.Visitors, &item.Affected, &item.Sessions, &item.Requests, &item.Failures, &cold, &initial, &interactive); err != nil {
			return nil, err
		}
		if !math.IsNaN(cold) {
			item.Cold = &cold
		}
		if !math.IsNaN(initial) {
			item.Initial = &initial
		}
		if !math.IsNaN(interactive) {
			item.Interactive = &interactive
		}
		result = append(result, item)
	}
	return result, rows.Err()
}
