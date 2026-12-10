DROP TABLE IF EXISTS resource_country_1m_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS resource_country_1m{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS resource_country_1m{{.LocalSuffix}}{{.OnCluster}};

DROP TABLE IF EXISTS resource_metrics_1m_mv{{.OnCluster}};
{{- if .Replicated}}
DROP TABLE IF EXISTS resource_metrics_1m{{.OnCluster}};
{{- end}}
DROP TABLE IF EXISTS resource_metrics_1m{{.LocalSuffix}}{{.OnCluster}};
{{- if .Replicated}}

ALTER TABLE rum_events{{.OnCluster}}
    DROP COLUMN IF EXISTS resource_success,
    DROP COLUMN IF EXISTS resource_cache_hit,
    DROP COLUMN IF EXISTS resource_encoded_body_size,
    DROP COLUMN IF EXISTS resource_status,
    DROP COLUMN IF EXISTS resource_host,
    DROP COLUMN IF EXISTS resource_url,
    DROP COLUMN IF EXISTS resource_type;
{{- end}}

ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}}
    DROP COLUMN IF EXISTS resource_success,
    DROP COLUMN IF EXISTS resource_cache_hit,
    DROP COLUMN IF EXISTS resource_encoded_body_size,
    DROP COLUMN IF EXISTS resource_status,
    DROP COLUMN IF EXISTS resource_host,
    DROP COLUMN IF EXISTS resource_url,
    DROP COLUMN IF EXISTS resource_type;
