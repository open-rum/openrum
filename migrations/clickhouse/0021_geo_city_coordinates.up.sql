-- Optional city-level geographic metadata resolved at Ingest when a City GeoIP
-- database (GeoLite2-City or DB-IP City Lite .mmdb) is configured. Defaults to
-- empty/zero when only the built-in country database is used.
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS city LowCardinality(String) DEFAULT '';
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS latitude Float32 DEFAULT 0;
ALTER TABLE rum_events{{.LocalSuffix}}{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS longitude Float32 DEFAULT 0;
{{- if .Replicated}}
ALTER TABLE rum_events{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS city LowCardinality(String) DEFAULT '';
ALTER TABLE rum_events{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS latitude Float32 DEFAULT 0;
ALTER TABLE rum_events{{.OnCluster}}
    ADD COLUMN IF NOT EXISTS longitude Float32 DEFAULT 0;
{{- end}}
