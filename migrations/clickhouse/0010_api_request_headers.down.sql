{{- if .Replicated}}
ALTER TABLE rum_events{{.OnCluster}} DROP COLUMN IF EXISTS api_response_headers;
ALTER TABLE rum_events{{.OnCluster}} DROP COLUMN IF EXISTS api_request_headers;
{{- end}}
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}} DROP COLUMN IF EXISTS api_response_headers;
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}} DROP COLUMN IF EXISTS api_request_headers;
