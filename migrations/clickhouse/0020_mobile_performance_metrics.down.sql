DROP VIEW IF EXISTS mobile_performance_metrics_1m_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS mobile_performance_metrics_1m{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS mobile_performance_metrics_1m{{.LocalSuffix}}{{.OnCluster}};
