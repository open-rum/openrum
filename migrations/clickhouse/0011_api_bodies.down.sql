{{- if .Replicated}}
ALTER TABLE rum_events{{.OnCluster}} DROP COLUMN IF EXISTS api_response_body;
ALTER TABLE rum_events{{.OnCluster}} DROP COLUMN IF EXISTS api_request_body;
{{- end}}
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}} DROP COLUMN IF EXISTS api_response_body;
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}} DROP COLUMN IF EXISTS api_request_body;
