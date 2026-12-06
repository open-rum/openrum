DROP TABLE IF EXISTS session_metrics_1h_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS session_metrics_1h{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS session_metrics_1h{{.LocalSuffix}}{{.OnCluster}};

DROP TABLE IF EXISTS performance_metrics_1m_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS performance_metrics_1m{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS performance_metrics_1m{{.LocalSuffix}}{{.OnCluster}};
