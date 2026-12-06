DROP TABLE IF EXISTS measurement_metrics_1m_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS measurement_metrics_1m{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS measurement_metrics_1m{{.LocalSuffix}}{{.OnCluster}};
