{{- if .Replicated}}
ALTER TABLE rum_events{{.OnCluster}} DROP COLUMN IF EXISTS longitude;
ALTER TABLE rum_events{{.OnCluster}} DROP COLUMN IF EXISTS latitude;
ALTER TABLE rum_events{{.OnCluster}} DROP COLUMN IF EXISTS city;
{{- end}}
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}} DROP COLUMN IF EXISTS longitude;
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}} DROP COLUMN IF EXISTS latitude;
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}} DROP COLUMN IF EXISTS city;
