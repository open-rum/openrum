-- Minute-level Web Vitals and Page View rollups for the Performance pages.
--
-- Performance overview, route ranking, trends, facets, and filter options previously
-- scanned raw `rum_events` across all retained rows in the time window. This table
-- pre-aggregates non-synthetic `page_view` and `web_vital` events using non-Nullable
-- TDigest states (compatible with ClickHouse 25.8), leaving only single-route
-- histogram distributions and top slow samples on raw `rum_events`.
CREATE TABLE IF NOT EXISTS performance_metrics_1m_local ON CLUSTER openrum_cluster
(
    project_id UUID,
    bucket DateTime('UTC'),
    environment LowCardinality(String),
    release String,
    route String,
    browser LowCardinality(String),
    device_type LowCardinality(String),
    country FixedString(2),

    page_views AggregateFunction(uniqCombined64If, UUID, UInt8),
    lcp_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    lcp_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    inp_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    inp_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    cls_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    cls_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    fcp_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    fcp_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    ttfb_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    ttfb_samples AggregateFunction(uniqCombined64If, UUID, UInt8),
    first_seen SimpleAggregateFunction(min, DateTime64(3, 'UTC')),
    aggregate_expires_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'))
        DEFAULT toDateTime64(bucket, 3, 'UTC') + toIntervalDay(90)
)
ENGINE = ReplicatedAggregatingMergeTree('/clickhouse/tables/{uuid}/{shard}', '{replica}')
PARTITION BY (toYYYYMM(bucket), project_id)
ORDER BY (project_id, bucket, environment, release, route, browser, device_type, country)
TTL aggregate_expires_at DELETE
SETTINGS index_granularity = 8192;

CREATE TABLE IF NOT EXISTS performance_metrics_1m ON CLUSTER openrum_cluster
AS performance_metrics_1m_local
ENGINE = Distributed(
    'openrum_cluster',
    currentDatabase(),
    performance_metrics_1m_local,
    cityHash64(project_id)
);

CREATE MATERIALIZED VIEW IF NOT EXISTS performance_metrics_1m_mv ON CLUSTER openrum_cluster
TO performance_metrics_1m_local
AS
SELECT
    project_id,
    toStartOfMinute(timestamp) AS bucket,
    environment,
    release,
    route,
    browser,
    device_type,
    country,
    uniqCombined64IfState(event_id, event_type = 'page_view') AS page_views,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'web_vital' AND metric_name = 'LCP' AND isFinite(metric_value) AND metric_value >= 0) AS lcp_quantiles,
    uniqCombined64IfState(event_id, event_type = 'web_vital' AND metric_name = 'LCP' AND isFinite(metric_value) AND metric_value >= 0) AS lcp_samples,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'web_vital' AND metric_name = 'INP' AND isFinite(metric_value) AND metric_value >= 0) AS inp_quantiles,
    uniqCombined64IfState(event_id, event_type = 'web_vital' AND metric_name = 'INP' AND isFinite(metric_value) AND metric_value >= 0) AS inp_samples,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'web_vital' AND metric_name = 'CLS' AND isFinite(metric_value) AND metric_value >= 0) AS cls_quantiles,
    uniqCombined64IfState(event_id, event_type = 'web_vital' AND metric_name = 'CLS' AND isFinite(metric_value) AND metric_value >= 0) AS cls_samples,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'web_vital' AND metric_name = 'FCP' AND isFinite(metric_value) AND metric_value >= 0) AS fcp_quantiles,
    uniqCombined64IfState(event_id, event_type = 'web_vital' AND metric_name = 'FCP' AND isFinite(metric_value) AND metric_value >= 0) AS fcp_samples,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(metric_value, event_type = 'web_vital' AND metric_name = 'TTFB' AND isFinite(metric_value) AND metric_value >= 0) AS ttfb_quantiles,
    uniqCombined64IfState(event_id, event_type = 'web_vital' AND metric_name = 'TTFB' AND isFinite(metric_value) AND metric_value >= 0) AS ttfb_samples,
    min(timestamp) AS first_seen,
    max(aggregate_expires_at) AS aggregate_expires_at
FROM rum_events_local
WHERE event_type IN ('page_view', 'web_vital')
  AND NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, release, route, browser, device_type, country;

-- Hourly session rollups for the Sessions list and facets.
--
-- Collapsing dozens of raw events per session into one row per (project, hour, environment,
-- session_id) shrinks session list and facet scans by an order of magnitude while allowing
-- queries to prune by hour bucket and merge cross-hour sessions by session_id. Event-level
-- filters (arbitrary intermediate route, free-text search, or structured query expressions)
-- continue to fall back to raw `rum_events`.
CREATE TABLE IF NOT EXISTS session_metrics_1h_local ON CLUSTER openrum_cluster
(
    project_id UUID,
    bucket DateTime('UTC'),
    environment LowCardinality(String),
    session_id UUID,

    visitor_id AggregateFunction(argMin, String, DateTime64(3, 'UTC')),
    user_id AggregateFunction(argMaxIf, String, DateTime64(3, 'UTC'), UInt8),
    started_at SimpleAggregateFunction(min, DateTime64(3, 'UTC')),
    ended_at SimpleAggregateFunction(max, DateTime64(3, 'UTC')),
    events AggregateFunction(uniqCombined64, UUID),
    page_views SimpleAggregateFunction(sum, UInt64),
    errors SimpleAggregateFunction(sum, UInt64),
    api_failures SimpleAggregateFunction(sum, UInt64),
    custom_events SimpleAggregateFunction(sum, UInt64),
    poor_vitals SimpleAggregateFunction(sum, UInt64),
    release AggregateFunction(argMax, String, DateTime64(3, 'UTC')),
    browser AggregateFunction(argMax, LowCardinality(String), DateTime64(3, 'UTC')),
    os AggregateFunction(argMax, LowCardinality(String), DateTime64(3, 'UTC')),
    device_type AggregateFunction(argMax, LowCardinality(String), DateTime64(3, 'UTC')),
    country AggregateFunction(argMax, String, DateTime64(3, 'UTC')),
    entry_route AggregateFunction(argMinIf, String, DateTime64(3, 'UTC'), UInt8),
    exit_route AggregateFunction(argMaxIf, String, DateTime64(3, 'UTC'), UInt8),
    slowest_api SimpleAggregateFunction(max, Float64),
    lcp SimpleAggregateFunction(max, Float64),
    inp SimpleAggregateFunction(max, Float64),
    cls SimpleAggregateFunction(max, Float64),
    aggregate_expires_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'))
        DEFAULT toDateTime64(bucket, 3, 'UTC') + toIntervalDay(90)
)
ENGINE = ReplicatedAggregatingMergeTree('/clickhouse/tables/{uuid}/{shard}', '{replica}')
PARTITION BY (toYYYYMM(bucket), project_id)
ORDER BY (project_id, bucket, environment, session_id)
TTL aggregate_expires_at DELETE
SETTINGS index_granularity = 8192;

CREATE TABLE IF NOT EXISTS session_metrics_1h ON CLUSTER openrum_cluster
AS session_metrics_1h_local
ENGINE = Distributed(
    'openrum_cluster',
    currentDatabase(),
    session_metrics_1h_local,
    cityHash64(project_id)
);

CREATE MATERIALIZED VIEW IF NOT EXISTS session_metrics_1h_mv ON CLUSTER openrum_cluster
TO session_metrics_1h_local
AS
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
FROM rum_events_local
WHERE session_id != toUUID('00000000-0000-0000-0000-000000000000')
  AND NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, session_id;
