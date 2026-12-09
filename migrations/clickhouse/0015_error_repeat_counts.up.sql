-- Error repeat counts. The Browser SDK sends the first occurrence of an error
-- at once and folds the repeats that follow within a short window into one
-- summary event carrying `repeat_count`. A row therefore stands for
-- `error_repeat_count` occurrences: 1 for every older row and every older SDK.
--
-- `error_estimated` weighs each error by its count, so Overview totals and
-- alert rules keep counting occurrences. The Issue rollup keeps the extra
-- occurrences apart (`repeats`, the sum of `error_repeat_count - 1`) because
-- its `events` column is a distinct count that cannot be weighted: an Issue's
-- occurrences are `uniqCombined64Merge(events) + sum(repeats)`. Older buckets
-- read 0 for the new column, which is exactly right for them.
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS error_repeat_count UInt32 DEFAULT 1 AFTER handled;
{{- if .Replicated}}

ALTER TABLE rum_events{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS error_repeat_count UInt32 DEFAULT 1 AFTER handled;
{{- end}}

ALTER TABLE issue_metrics_5m{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS repeats SimpleAggregateFunction(sum, UInt64) AFTER events;
{{- if .Replicated}}

ALTER TABLE issue_metrics_5m{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS repeats SimpleAggregateFunction(sum, UInt64) AFTER events;
{{- end}}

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
    sumState(if(event_type = 'error', toFloat64(greatest(error_repeat_count, 1)) / greatest(toFloat64(sample_rate), 0.000001), 0.0)) AS error_estimated,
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
    sum(toUInt64(greatest(error_repeat_count, 1) - 1)) AS repeats,
    max(aggregate_expires_at) AS aggregate_expires_at
FROM rum_events{{.LocalSuffix}}
WHERE event_type = 'error' AND fingerprint != '' AND NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, release, route, browser, device_type, country, fingerprint, fingerprint_version;
