-- Only the small set of numeric runtime dimensions is retained. Never group by
-- arbitrary tags, launch queries, paths supplied by referrers or share tickets.
CREATE TABLE IF NOT EXISTS wechat_experience_1m{{.LocalSuffix}}{{.OnCluster}}
(
    project_id UUID,
    bucket DateTime('UTC'),
    environment LowCardinality(String),
    release String,
    route String,
    os LowCardinality(String),
    client_version LowCardinality(String),
    base_library LowCardinality(String),
    scene LowCardinality(String),
    visitors AggregateFunction(uniqCombined64If, String, UInt8),
    affected AggregateFunction(uniqCombined64If, String, UInt8),
    sessions AggregateFunction(uniqCombined64, UUID),
    requests AggregateFunction(uniqCombined64If, UUID, UInt8),
    failures AggregateFunction(uniqCombined64If, UUID, UInt8),
    cold AggregateFunction(quantilesTDigestIf(0.75), Float64, UInt8),
    initial AggregateFunction(quantilesTDigestIf(0.75), Float64, UInt8),
    interactive AggregateFunction(quantilesTDigestIf(0.75), Float64, UInt8),
    aggregate_expires_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'))
        DEFAULT toDateTime64(bucket, 3, 'UTC') + toIntervalDay(90)
)
ENGINE = {{.AggregatingEngine}}
PARTITION BY (toYYYYMM(bucket), project_id)
ORDER BY (project_id, bucket, environment, release, route, os, client_version, base_library, scene)
TTL aggregate_expires_at DELETE
SETTINGS index_granularity = 8192;
{{- if .Replicated}}
CREATE TABLE IF NOT EXISTS wechat_experience_1m{{.OnCluster}}
AS wechat_experience_1m_local
ENGINE = Distributed('{{.Cluster}}', currentDatabase(), wechat_experience_1m_local, cityHash64(project_id));
{{- end}}

CREATE MATERIALIZED VIEW IF NOT EXISTS wechat_experience_1m_mv{{.OnCluster}}
TO wechat_experience_1m{{.LocalSuffix}}
AS
SELECT project_id, toStartOfMinute(timestamp) AS bucket, environment, release, route, os,
    extract(attributes['tag.wx.version'], '^[0-9]{1,3}(?:[.][0-9]{1,4}){1,3}$') AS client_version,
    extract(attributes['tag.wx.library'], '^[0-9]{1,3}(?:[.][0-9]{1,4}){1,3}$') AS base_library,
    extract(attributes['tag.wx.scene'], '^[1-9][0-9]{3}$') AS scene,
    uniqCombined64IfState(anonymous_user_id, anonymous_user_id != '') AS visitors,
    uniqCombined64IfState(anonymous_user_id, anonymous_user_id != '' AND event_type = 'error') AS affected,
    uniqCombined64State(session_id) AS sessions,
    uniqCombined64IfState(event_id, event_type = 'api') AS requests,
    uniqCombined64IfState(event_id, event_type = 'api' AND (api_failure != '' OR api_status = 0 OR api_status >= 400)) AS failures,
    quantilesTDigestIfState(0.75)(metric_value, event_type = 'mobile_vital' AND metric_name = 'APP_START_COLD' AND isFinite(metric_value) AND metric_value >= 0) AS cold,
    quantilesTDigestIfState(0.75)(metric_value, event_type = 'mobile_vital' AND metric_name = 'TTID' AND isFinite(metric_value) AND metric_value >= 0) AS initial,
    quantilesTDigestIfState(0.75)(metric_value, event_type = 'mobile_vital' AND metric_name = 'TTFD' AND isFinite(metric_value) AND metric_value >= 0) AS interactive,
    max(aggregate_expires_at) AS aggregate_expires_at
FROM rum_events{{.LocalSuffix}}
WHERE sdk_name = '@openrum/wechat-miniprogram'
  AND event_type IN ('page_view', 'mobile_vital', 'api', 'error')
  AND NOT has(ingest_flags, 'synthetic')
GROUP BY project_id, bucket, environment, release, route, os, client_version, base_library, scene;
{{- if .Standalone}}
ALTER TABLE wechat_experience_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
{{- end}}
