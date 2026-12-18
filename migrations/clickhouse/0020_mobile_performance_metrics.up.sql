-- Minute-level Mobile Vitals and Screen View rollups for native mobile Performance pages.
--
-- Pre-aggregates non-synthetic `page_view` and `mobile_vital` events using non-Nullable
-- TDigest states (compatible with ClickHouse 25.8), keeping overview, screen rankings,
-- trends, and facets off raw `rum_events`.
CREATE TABLE IF NOT EXISTS mobile_performance_metrics_1m{{.LocalSuffix}}{{.OnCluster}}
(
    project_id UUID,
    bucket DateTime('UTC'),
    environment LowCardinality(String),
    release String,
    route String,
    os LowCardinality(String),
    os_version LowCardinality(String),
    device_type LowCardinality(String),
    country FixedString(2),

    screen_views AggregateFunction(uniqCombined64If, UUID, UInt8),
    app_start_cold_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    app_start_cold_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    app_start_warm_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    app_start_warm_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    ttid_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    ttid_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    ttfd_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    ttfd_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    slow_frame_rate_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    slow_frame_rate_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    frozen_frame_rate_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    frozen_frame_rate_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    first_seen SimpleAggregateFunction(min, DateTime64(3, 'UTC')),
    aggregate_expires_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'))
        DEFAULT toDateTime64(bucket, 3, 'UTC') + toIntervalDay(90)
)
ENGINE = {{.AggregatingEngine}}
PARTITION BY (toYYYYMM(bucket), project_id)
ORDER BY (project_id, bucket, environment, release, route, os, os_version, device_type, country)
TTL aggregate_expires_at DELETE
SETTINGS index_granularity = 8192;
{{- if .Replicated}}

CREATE TABLE IF NOT EXISTS mobile_performance_metrics_1m{{.OnCluster}}
AS mobile_performance_metrics_1m_local
ENGINE = Distributed(
    '{{.Cluster}}',
    currentDatabase(),
    mobile_performance_metrics_1m_local,
    cityHash64(project_id)
);
{{- end}}

CREATE MATERIALIZED VIEW IF NOT EXISTS mobile_performance_metrics_1m_mv{{.OnCluster}}
TO mobile_performance_metrics_1m{{.LocalSuffix}}
AS
SELECT
    project_id,
    toStartOfMinute(timestamp) AS bucket,
    environment,
    release,
    route,
    os,
    os_version,
    device_type,
    country,
    uniqCombined64IfState(event_id, event_type = 'page_view' AND startsWith(page_url, 'app://')) AS screen_views,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'mobile_vital' AND metric_name = 'APP_START_COLD' AND isFinite(metric_value) AND metric_value >= 0) AS app_start_cold_quantiles,
    uniqCombined64IfState(event_id, event_type = 'mobile_vital' AND metric_name = 'APP_START_COLD' AND isFinite(metric_value) AND metric_value >= 0) AS app_start_cold_samples,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'mobile_vital' AND metric_name = 'APP_START_WARM' AND isFinite(metric_value) AND metric_value >= 0) AS app_start_warm_quantiles,
    uniqCombined64IfState(event_id, event_type = 'mobile_vital' AND metric_name = 'APP_START_WARM' AND isFinite(metric_value) AND metric_value >= 0) AS app_start_warm_samples,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'mobile_vital' AND metric_name = 'TTID' AND isFinite(metric_value) AND metric_value >= 0) AS ttid_quantiles,
    uniqCombined64IfState(event_id, event_type = 'mobile_vital' AND metric_name = 'TTID' AND isFinite(metric_value) AND metric_value >= 0) AS ttid_samples,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'mobile_vital' AND metric_name = 'TTFD' AND isFinite(metric_value) AND metric_value >= 0) AS ttfd_quantiles,
    uniqCombined64IfState(event_id, event_type = 'mobile_vital' AND metric_name = 'TTFD' AND isFinite(metric_value) AND metric_value >= 0) AS ttfd_samples,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'mobile_vital' AND metric_name = 'SLOW_FRAME_RATE' AND isFinite(metric_value) AND metric_value >= 0) AS slow_frame_rate_quantiles,
    uniqCombined64IfState(event_id, event_type = 'mobile_vital' AND metric_name = 'SLOW_FRAME_RATE' AND isFinite(metric_value) AND metric_value >= 0) AS slow_frame_rate_samples,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'mobile_vital' AND metric_name = 'FROZEN_FRAME_RATE' AND isFinite(metric_value) AND metric_value >= 0) AS frozen_frame_rate_quantiles,
    uniqCombined64IfState(event_id, event_type = 'mobile_vital' AND metric_name = 'FROZEN_FRAME_RATE' AND isFinite(metric_value) AND metric_value >= 0) AS frozen_frame_rate_samples,
    min(timestamp) AS first_seen,
    max(aggregate_expires_at) AS aggregate_expires_at
FROM rum_events{{.LocalSuffix}}
WHERE (event_type = 'mobile_vital' OR (event_type = 'page_view' AND startsWith(page_url, 'app://')))
  AND NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, release, route, os, os_version, device_type, country;
{{- if .Standalone}}

-- See 0014: plain MergeTree needs an explicit window to honour the Consumer's
-- insert_deduplication_token on retries.
ALTER TABLE mobile_performance_metrics_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
{{- end}}
