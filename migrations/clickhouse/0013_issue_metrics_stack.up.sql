-- Keep the latest raw error stack per 5-minute issue rollup bucket so the Issues
-- list can compute each row's culprit from `issue_metrics_5m` without scanning raw
-- `rum_events.error_stack` on every page load.
ALTER TABLE issue_metrics_5m{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS error_stack AggregateFunction(argMax, String, DateTime64(3, 'UTC')) AFTER error_message;
{{- if .Replicated}}

ALTER TABLE issue_metrics_5m{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS error_stack AggregateFunction(argMax, String, DateTime64(3, 'UTC')) AFTER error_message;
{{- end}}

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
