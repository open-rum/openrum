{{- if .Replicated}}
DROP TABLE IF EXISTS event_stack_mappings{{.OnCluster}} SYNC;
{{- end}}
DROP TABLE IF EXISTS event_stack_mappings{{.LocalSuffix}}{{.OnCluster}} SYNC;
