ALTER TABLE session_metrics_1h{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS rn_anr_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'));
{{- if .Replicated}}
ALTER TABLE session_metrics_1h{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS rn_anr_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'));
{{- end}}

ALTER TABLE issue_metrics_5m{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS error_kind LowCardinality(String),
    MODIFY ORDER BY (project_id, bucket, environment, release, route, fingerprint, browser, device_type, country, error_source, error_kind);
{{- if .Replicated}}
ALTER TABLE issue_metrics_5m{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS error_kind LowCardinality(String);
{{- end}}

ALTER TABLE session_metrics_1h_mv{{.OnCluster}} MODIFY QUERY
SELECT
    project_id,
    toStartOfHour(timestamp) AS bucket,
    environment,
    session_id,
    maxIf(timestamp, sdk_name = '@openrum/react-native' AND event_type = 'custom' AND custom_name = 'rn.native.monitored') AS rn_monitored_at,
    maxIf(timestamp, sdk_name = '@openrum/react-native' AND event_type = 'error' AND NOT handled
        AND error_mechanism IN ('rn.android.crash', 'rn.android.native_crash', 'rn.android.oom', 'rn.ios.exception', 'rn.ios.signal')) AS rn_crash_at,
    maxIf(timestamp, sdk_name = '@openrum/react-native' AND event_type = 'error' AND error_mechanism = 'rn.android.anr') AS rn_anr_at,
    maxIf(toString(dist), sdk_name = '@openrum/react-native' AND custom_name = 'rn.native.monitored') AS rn_dist,
    maxIf(anonymous_user_id, sdk_name = '@openrum/react-native' AND custom_name = 'rn.native.monitored') AS rn_visitor,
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
    if(error_mechanism = 'custom', 'custom', '') AS error_source,
    multiIf(sdk_name != '@openrum/react-native', '',
        error_mechanism = 'rn.android.anr', 'anr',
        error_mechanism = 'rn.android.oom', 'oom',
        startsWith(error_mechanism, 'rn.android.') OR startsWith(error_mechanism, 'rn.ios.'), 'crash', 'js') AS error_kind,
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
GROUP BY project_id, bucket, environment, release, route, browser, device_type, country, fingerprint, fingerprint_version, error_source, error_kind;
