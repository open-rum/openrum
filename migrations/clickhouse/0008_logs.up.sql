ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS log_level LowCardinality(String) DEFAULT '',
    ADD COLUMN IF NOT EXISTS log_message String DEFAULT '',
    ADD COLUMN IF NOT EXISTS log_logger LowCardinality(String) DEFAULT '';
{{- if .Replicated}}

ALTER TABLE rum_events{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS log_level LowCardinality(String) DEFAULT '',
    ADD COLUMN IF NOT EXISTS log_message String DEFAULT '',
    ADD COLUMN IF NOT EXISTS log_logger LowCardinality(String) DEFAULT '';
{{- end}}
