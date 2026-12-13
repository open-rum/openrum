-- Keep alert-only fingerprint weights in the existing minute rollup. Its total
-- still includes all errors. Old parts read an empty map, so the evaluator can
-- detect windows whose fingerprint data does not yet cover that total.
ALTER TABLE project_metrics_1m{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS errors_by_fingerprint SimpleAggregateFunction(sumMap, Map(String, Float64));
{{- if .Replicated}}

ALTER TABLE project_metrics_1m{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS errors_by_fingerprint SimpleAggregateFunction(sumMap, Map(String, Float64));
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
    sumMapIf(map(fingerprint, toFloat64(greatest(error_repeat_count, 1)) / greatest(toFloat64(sample_rate), 0.000001)), event_type = 'error') AS errors_by_fingerprint,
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
