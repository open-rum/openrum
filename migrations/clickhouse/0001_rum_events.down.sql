{{- if .Replicated}}
DROP TABLE IF EXISTS rum_events{{.OnCluster}} SYNC;
{{- end}}
DROP TABLE IF EXISTS rum_events{{.LocalSuffix}}{{.OnCluster}} SYNC;
