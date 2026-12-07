{{- if .Standalone}}
-- Clustered and cloud engines deduplicate retried inserts by block (or by
-- insert_deduplication_token) out of the box. Plain MergeTree engines do not,
-- so on a standalone server a Consumer retry after a timeout, or a Kafka
-- redelivery after a crash, would count the same events twice in every
-- AggregatingMergeTree rollup. Keep a deduplication window on the raw tables and
-- on every materialized-view target so standalone matches the other topologies.
ALTER TABLE rum_events MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE usage_records MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE project_metrics_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE api_metrics_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE issue_metrics_5m MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE usage_metrics_1h MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE behavior_metrics_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE measurement_metrics_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE performance_metrics_1m MODIFY SETTING non_replicated_deduplication_window = 1000;
ALTER TABLE session_metrics_1h MODIFY SETTING non_replicated_deduplication_window = 1000;
{{- end}}
