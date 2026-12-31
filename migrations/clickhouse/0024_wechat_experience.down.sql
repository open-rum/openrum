DROP VIEW IF EXISTS wechat_experience_1m_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS wechat_experience_1m{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS wechat_experience_1m{{.LocalSuffix}}{{.OnCluster}};
