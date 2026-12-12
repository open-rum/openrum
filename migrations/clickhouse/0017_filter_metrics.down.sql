{{- if .Replicated}}
DROP TABLE IF EXISTS filter_metrics_1m{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS filter_metrics_1m{{.LocalSuffix}}{{.OnCluster}};
