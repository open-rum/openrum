-- Consumer writes pre-aggregated counters directly. Dropped events never
-- reach rum_events, so a materialized view on it cannot count these hits.
CREATE TABLE IF NOT EXISTS filter_metrics_1m{{.LocalSuffix}}{{.OnCluster}}
(
    project_id UUID,
    bucket DateTime('UTC'),
    reason LowCardinality(String),
    rule_id String,
    enforced SimpleAggregateFunction(sum, UInt64),
    dry_run SimpleAggregateFunction(sum, UInt64),
    aggregate_expires_at SimpleAggregateFunction(max, DateTime64(3, 'UTC'))
)
ENGINE = {{.AggregatingEngine}}
PARTITION BY (toYYYYMM(bucket), project_id)
ORDER BY (project_id, bucket, reason, rule_id)
TTL aggregate_expires_at DELETE;
{{- if .Replicated}}

CREATE TABLE IF NOT EXISTS filter_metrics_1m{{.OnCluster}}
AS filter_metrics_1m_local
ENGINE = Distributed('{{.Cluster}}', currentDatabase(), filter_metrics_1m_local, cityHash64(project_id));
{{- end}}
{{- if .Standalone}}

ALTER TABLE filter_metrics_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
{{- end}}
