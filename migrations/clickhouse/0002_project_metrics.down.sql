DROP VIEW IF EXISTS api_metrics_1m_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS api_metrics_1m{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS api_metrics_1m{{.LocalSuffix}}{{.OnCluster}};
DROP VIEW IF EXISTS project_metrics_1m_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS project_metrics_1m{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS project_metrics_1m{{.LocalSuffix}}{{.OnCluster}};
