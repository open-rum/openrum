{{- if .Standalone}}
ALTER TABLE rum_events RESET SETTING non_replicated_deduplication_window;
ALTER TABLE usage_records RESET SETTING non_replicated_deduplication_window;
ALTER TABLE project_metrics_1m RESET SETTING non_replicated_deduplication_window;
ALTER TABLE api_metrics_1m RESET SETTING non_replicated_deduplication_window;
ALTER TABLE issue_metrics_5m RESET SETTING non_replicated_deduplication_window;
ALTER TABLE usage_metrics_1h RESET SETTING non_replicated_deduplication_window;
ALTER TABLE behavior_metrics_1m RESET SETTING non_replicated_deduplication_window;
ALTER TABLE measurement_metrics_1m RESET SETTING non_replicated_deduplication_window;
ALTER TABLE performance_metrics_1m RESET SETTING non_replicated_deduplication_window;
ALTER TABLE session_metrics_1h RESET SETTING non_replicated_deduplication_window;
{{- end}}
