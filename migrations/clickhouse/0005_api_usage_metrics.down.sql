DROP TABLE IF EXISTS usage_metrics_1h_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS usage_metrics_1h{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS usage_metrics_1h{{.LocalSuffix}}{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS usage_records{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS usage_records{{.LocalSuffix}}{{.OnCluster}};
