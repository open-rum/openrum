ALTER TABLE session_metrics_1h_mv{{.OnCluster}} MODIFY QUERY
SELECT
    project_id,
    toStartOfHour(timestamp) AS bucket,
    environment,
    session_id,
    argMinState(anonymous_user_id, timestamp) AS visitor_id,
    argMaxIfState(user_id, timestamp, user_id != '') AS user_id,
    min(timestamp) AS started_at,
    max(timestamp) AS ended_at,
    uniqCombined64State(event_id) AS events,
    toUInt64(countIf(event_type = 'page_view')) AS page_views,
    toUInt64(sumIf(greatest(error_repeat_count, 1), event_type = 'error')) AS errors,
    toUInt64(countIf(event_type = 'api' AND (api_failure != '' OR api_status = 0 OR api_status >= 400))) AS api_failures,
    toUInt64(countIf(event_type = 'custom')) AS custom_events,
    toUInt64(countIf(event_type = 'web_vital' AND metric_rating = 'poor')) AS poor_vitals,
    argMaxState(release, timestamp) AS release,
    argMaxState(browser, timestamp) AS browser,
    argMaxState(os, timestamp) AS os,
    argMaxState(device_type, timestamp) AS device_type,
    argMaxState(toString(country), timestamp) AS country,
    argMinIfState(if(route != '', route, page_url_normalized), timestamp, route != '' OR page_url_normalized != '') AS entry_route,
    argMaxIfState(if(route != '', route, page_url_normalized), timestamp, route != '' OR page_url_normalized != '') AS exit_route,
    maxIf(duration_ms, event_type = 'api') AS slowest_api,
    maxIf(metric_value, metric_name = 'LCP') AS lcp,
    maxIf(metric_value, metric_name = 'INP') AS inp,
    maxIf(metric_value, metric_name = 'CLS') AS cls,
    max(aggregate_expires_at) AS aggregate_expires_at
FROM rum_events{{.LocalSuffix}}
WHERE session_id != toUUID('00000000-0000-0000-0000-000000000000')
  AND NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, session_id;

ALTER TABLE session_metrics_1h{{.LocalSuffix}}{{.OnCluster}}
    DROP COLUMN IF EXISTS rn_monitored_at,
    DROP COLUMN IF EXISTS rn_crash_at,
    DROP COLUMN IF EXISTS rn_dist,
    DROP COLUMN IF EXISTS rn_visitor;
{{- if .Replicated}}
ALTER TABLE session_metrics_1h{{.OnCluster}}
    DROP COLUMN IF EXISTS rn_monitored_at,
    DROP COLUMN IF EXISTS rn_crash_at,
    DROP COLUMN IF EXISTS rn_dist,
    DROP COLUMN IF EXISTS rn_visitor;
{{- end}}
