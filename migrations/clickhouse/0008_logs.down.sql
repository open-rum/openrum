{{- if .Replicated}}
ALTER TABLE rum_events{{.OnCluster}}
    DROP COLUMN IF EXISTS log_level,
    DROP COLUMN IF EXISTS log_message,
    DROP COLUMN IF EXISTS log_logger;

{{- end}}
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}}
    DROP COLUMN IF EXISTS log_level,
    DROP COLUMN IF EXISTS log_message,
    DROP COLUMN IF EXISTS log_logger;
