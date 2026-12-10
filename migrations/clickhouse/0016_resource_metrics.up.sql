-- Static resource loads (script, stylesheet, image, font, other) reported by the
-- Browser SDK as `event_type = 'resource'`. fetch, XHR and beacon requests stay
-- API Requests and never reach this rollup.
--
-- A resource row reuses `duration_ms` and `transfer_size` from API Requests and
-- adds its own columns. Older rows read the defaults, which no query reads
-- outside `event_type = 'resource'`.
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS resource_type LowCardinality(String) DEFAULT '',
    ADD COLUMN IF NOT EXISTS resource_url String DEFAULT '' CODEC(ZSTD(3)),
    ADD COLUMN IF NOT EXISTS resource_host LowCardinality(String) DEFAULT '',
    ADD COLUMN IF NOT EXISTS resource_status UInt16 DEFAULT 0,
    ADD COLUMN IF NOT EXISTS resource_encoded_body_size UInt64 DEFAULT 0,
    ADD COLUMN IF NOT EXISTS resource_cache_hit Bool DEFAULT false,
    ADD COLUMN IF NOT EXISTS resource_success Bool DEFAULT false;
{{- if .Replicated}}

ALTER TABLE rum_events{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS resource_type LowCardinality(String) DEFAULT '',
    ADD COLUMN IF NOT EXISTS resource_url String DEFAULT '' CODEC(ZSTD(3)),
    ADD COLUMN IF NOT EXISTS resource_host LowCardinality(String) DEFAULT '',
    ADD COLUMN IF NOT EXISTS resource_status UInt16 DEFAULT 0,
    ADD COLUMN IF NOT EXISTS resource_encoded_body_size UInt64 DEFAULT 0,
    ADD COLUMN IF NOT EXISTS resource_cache_hit Bool DEFAULT false,
    ADD COLUMN IF NOT EXISTS resource_success Bool DEFAULT false;
{{- end}}

-- Minute-level resource rollup for the Resources pages. The SDK samples
-- successful loads (resourceSampleRate) and always reports failures, so
-- `estimated` weighs each row by 1 / sample_rate while `failures` counts rows.
-- The SDK and ingest fold build hashes in file names (app.:hash.js) and
-- identifiers in paths (:id), which keeps `url` bounded by the assets a site
-- ships rather than by its builds.
--
-- Sizes are known only for successful loads with a body size: the SDK sends no
-- size for a cross-origin response without Timing-Allow-Origin, which reports
-- every size as 0. `sized_loads` counts those loads and is the denominator of
-- the byte averages and the cache hit rate.
CREATE TABLE IF NOT EXISTS resource_metrics_1m{{.LocalSuffix}}{{.OnCluster}}
(
    project_id UUID,
    bucket DateTime('UTC'),
    environment LowCardinality(String),
    resource_type LowCardinality(String),
    host LowCardinality(String),
    url String CODEC(ZSTD(3)),

    requests AggregateFunction(uniqCombined64, UUID),
    estimated AggregateFunction(sum, Float64),
    failures AggregateFunction(uniqCombined64If, UUID, UInt8),
    cache_hits AggregateFunction(uniqCombined64If, UUID, UInt8),
    sized_loads AggregateFunction(uniqCombined64If, UUID, UInt8),
    duration_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    transfer_bytes AggregateFunction(sum, UInt64),
    encoded_body_bytes AggregateFunction(sum, UInt64),
    aggregate_expires_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'))
        DEFAULT toDateTime64(bucket, 3, 'UTC') + toIntervalDay(90)
)
ENGINE = {{.AggregatingEngine}}
PARTITION BY (toYYYYMM(bucket), project_id)
ORDER BY (project_id, bucket, environment, resource_type, host, url)
TTL aggregate_expires_at DELETE
SETTINGS index_granularity = 8192;
{{- if .Replicated}}

CREATE TABLE IF NOT EXISTS resource_metrics_1m{{.OnCluster}}
AS resource_metrics_1m_local
ENGINE = Distributed(
    '{{.Cluster}}',
    currentDatabase(),
    resource_metrics_1m_local,
    cityHash64(project_id)
);
{{- end}}

-- Durations are taken from successful loads only: a failed load ends early
-- and would pull the percentiles down.
CREATE MATERIALIZED VIEW IF NOT EXISTS resource_metrics_1m_mv{{.OnCluster}}
TO resource_metrics_1m{{.LocalSuffix}}
AS
SELECT
    project_id,
    toStartOfMinute(timestamp) AS bucket,
    environment,
    resource_type,
    resource_host AS host,
    resource_url AS url,
    uniqCombined64State(event_id) AS requests,
    sumState(1.0 / greatest(toFloat64(sample_rate), 0.000001)) AS estimated,
    uniqCombined64IfState(event_id, NOT resource_success) AS failures,
    uniqCombined64IfState(event_id, resource_success AND resource_cache_hit AND resource_encoded_body_size > 0) AS cache_hits,
    uniqCombined64IfState(event_id, resource_success AND resource_encoded_body_size > 0) AS sized_loads,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(duration_ms, resource_success AND isFinite(duration_ms) AND duration_ms >= 0) AS duration_quantiles,
    sumState(if(resource_success AND resource_encoded_body_size > 0, transfer_size, 0)) AS transfer_bytes,
    sumState(if(resource_success, resource_encoded_body_size, 0)) AS encoded_body_bytes,
    max(aggregate_expires_at) AS aggregate_expires_at
FROM rum_events{{.LocalSuffix}}
WHERE event_type = 'resource' AND resource_url != '' AND NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, resource_type, host, url;

-- Country breakdown of the same loads. It drops `url`, so its size is bounded by
-- hosts x countries x resource types rather than by every asset in every
-- country; one resource's countries are read from rum_events instead. The
-- metrics follow resource_metrics_1m exactly.
CREATE TABLE IF NOT EXISTS resource_country_1m{{.LocalSuffix}}{{.OnCluster}}
(
    project_id UUID,
    bucket DateTime('UTC'),
    environment LowCardinality(String),
    resource_type LowCardinality(String),
    host LowCardinality(String),
    country FixedString(2),

    requests AggregateFunction(uniqCombined64, UUID),
    estimated AggregateFunction(sum, Float64),
    failures AggregateFunction(uniqCombined64If, UUID, UInt8),
    cache_hits AggregateFunction(uniqCombined64If, UUID, UInt8),
    sized_loads AggregateFunction(uniqCombined64If, UUID, UInt8),
    duration_quantiles AggregateFunction(quantilesTDigestIf(0.5, 0.75, 0.9, 0.95, 0.99), Float64, UInt8),
    transfer_bytes AggregateFunction(sum, UInt64),
    encoded_body_bytes AggregateFunction(sum, UInt64),
    aggregate_expires_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'))
        DEFAULT toDateTime64(bucket, 3, 'UTC') + toIntervalDay(90)
)
ENGINE = {{.AggregatingEngine}}
PARTITION BY (toYYYYMM(bucket), project_id)
ORDER BY (project_id, bucket, environment, resource_type, host, country)
TTL aggregate_expires_at DELETE
SETTINGS index_granularity = 8192;
{{- if .Replicated}}

CREATE TABLE IF NOT EXISTS resource_country_1m{{.OnCluster}}
AS resource_country_1m_local
ENGINE = Distributed(
    '{{.Cluster}}',
    currentDatabase(),
    resource_country_1m_local,
    cityHash64(project_id)
);
{{- end}}

CREATE MATERIALIZED VIEW IF NOT EXISTS resource_country_1m_mv{{.OnCluster}}
TO resource_country_1m{{.LocalSuffix}}
AS
SELECT
    project_id,
    toStartOfMinute(timestamp) AS bucket,
    environment,
    resource_type,
    resource_host AS host,
    country,
    uniqCombined64State(event_id) AS requests,
    sumState(1.0 / greatest(toFloat64(sample_rate), 0.000001)) AS estimated,
    uniqCombined64IfState(event_id, NOT resource_success) AS failures,
    uniqCombined64IfState(event_id, resource_success AND resource_cache_hit AND resource_encoded_body_size > 0) AS cache_hits,
    uniqCombined64IfState(event_id, resource_success AND resource_encoded_body_size > 0) AS sized_loads,
    quantilesTDigestIfState(0.5, 0.75, 0.9, 0.95, 0.99)(duration_ms, resource_success AND isFinite(duration_ms) AND duration_ms >= 0) AS duration_quantiles,
    sumState(if(resource_success AND resource_encoded_body_size > 0, transfer_size, 0)) AS transfer_bytes,
    sumState(if(resource_success, resource_encoded_body_size, 0)) AS encoded_body_bytes,
    max(aggregate_expires_at) AS aggregate_expires_at
FROM rum_events{{.LocalSuffix}}
WHERE event_type = 'resource' AND resource_url != '' AND NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, resource_type, host, country;
{{- if .Standalone}}

-- See 0014: plain MergeTree needs an explicit window to honour the Consumer's
-- insert_deduplication_token on retries.
ALTER TABLE resource_metrics_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE resource_country_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
{{- end}}
