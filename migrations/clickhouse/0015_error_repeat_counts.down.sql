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
    toUInt64(countIf(event_type = 'error')) AS errors,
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

ALTER TABLE issue_metrics_5m_mv{{.OnCluster}} MODIFY QUERY
SELECT
    project_id,
    toStartOfInterval(timestamp, INTERVAL 5 MINUTE) AS bucket,
    environment,
    release,
    route,
    browser,
    device_type,
    country,
    fingerprint,
    fingerprint_version,
    uniqCombined64State(event_id) AS events,
    uniqCombined64State(if(anonymous_user_id = '', NULL, toNullable(anonymous_user_id))) AS users,
    uniqCombined64State(toNullable(session_id)) AS sessions,
    minState(timestamp) AS first_seen,
    maxState(timestamp) AS last_seen,
    argMaxState(error_type, timestamp) AS error_type,
    argMaxState(error_message, timestamp) AS error_message,
    argMaxState(error_stack, timestamp) AS error_stack,
    max(aggregate_expires_at) AS aggregate_expires_at
FROM rum_events{{.LocalSuffix}}
WHERE event_type = 'error' AND fingerprint != '' AND NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, release, route, browser, device_type, country, fingerprint, fingerprint_version;

ALTER TABLE project_metrics_1m_mv{{.OnCluster}} MODIFY QUERY
SELECT
    project_id,
    toStartOfMinute(timestamp) AS bucket,
    environment,
    release,
    route,
    country,
    browser,
    device_type,
    uniqCombined64State(if(event_type = 'page_view', toNullable(event_id), NULL)) AS page_view_events,
    sumState(if(event_type = 'page_view', 1.0 / greatest(toFloat64(sample_rate), 0.000001), 0.0)) AS page_view_estimated,
    uniqCombined64State(if(event_type = 'page_view', toNullable(anonymous_user_id), NULL)) AS unique_users,
    uniqCombined64State(if(event_type = 'page_view', toNullable(session_id), NULL)) AS unique_sessions,
    uniqCombined64State(if(event_type = 'error', toNullable(event_id), NULL)) AS error_events,
    sumState(if(event_type = 'error', 1.0 / greatest(toFloat64(sample_rate), 0.000001), 0.0)) AS error_estimated,
    uniqCombined64State(if(event_type = 'api', toNullable(event_id), NULL)) AS api_requests,
    sumState(if(event_type = 'api', 1.0 / greatest(toFloat64(sample_rate), 0.000001), 0.0)) AS api_estimated,
    uniqCombined64State(if(event_type = 'api' AND (api_failure != '' OR api_status >= 500), toNullable(event_id), NULL)) AS api_failures,
    quantileTDigestState(0.75)(if(metric_name = 'LCP', toNullable(metric_value), NULL)) AS lcp_p75,
    uniqCombined64State(if(metric_name = 'LCP', toNullable(event_id), NULL)) AS lcp_samples,
    quantileTDigestState(0.75)(if(metric_name = 'INP', toNullable(metric_value), NULL)) AS inp_p75,
    uniqCombined64State(if(metric_name = 'INP', toNullable(event_id), NULL)) AS inp_samples,
    quantileTDigestState(0.75)(if(metric_name = 'CLS', toNullable(metric_value), NULL)) AS cls_p75,
    uniqCombined64State(if(metric_name = 'CLS', toNullable(event_id), NULL)) AS cls_samples,
    maxState(received_at) AS latest_received_at,
    max(aggregate_expires_at) AS aggregate_expires_at
FROM rum_events{{.LocalSuffix}}
WHERE NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, release, route, country, browser, device_type;
{{- if .Replicated}}

ALTER TABLE issue_metrics_5m{{.OnCluster}}
    DROP COLUMN IF EXISTS repeats;
{{- end}}

ALTER TABLE issue_metrics_5m{{.LocalSuffix}}{{.OnCluster}}
    DROP COLUMN IF EXISTS repeats;
{{- if .Replicated}}

ALTER TABLE rum_events{{.OnCluster}}
    DROP COLUMN IF EXISTS error_repeat_count;
{{- end}}

ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}}
    DROP COLUMN IF EXISTS error_repeat_count;
