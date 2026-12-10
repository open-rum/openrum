-- Static resource alerts: the failure rate and the P95 load time of script,
-- stylesheet, image, font and other loads, read from resource_metrics_1m. A
-- resource rule may narrow to one resource type and one host (port included,
-- as the rollup keeps it), so a rule can watch a site's own JS and CSS without
-- third-party image noise. Other metrics keep both empty.
ALTER TABLE alert_rules DROP CONSTRAINT alert_rules_metric_check;
ALTER TABLE alert_rules
  ADD CONSTRAINT alert_rules_metric_check CHECK (metric IN (
    'error_count', 'error_rate', 'api_failure_rate', 'lcp_p75', 'resource_failure_rate', 'resource_p95'));
ALTER TABLE alert_rules
  ADD COLUMN resource_type VARCHAR(16) NOT NULL DEFAULT ''
    CHECK (resource_type IN ('', 'script', 'stylesheet', 'image', 'font', 'other')),
  ADD COLUMN resource_host VARCHAR(260) NOT NULL DEFAULT ''
    CHECK (resource_host = '' OR resource_host ~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:[0-9]{1,5})?$'),
  ADD CONSTRAINT alert_rules_resource_scope_check CHECK (
    metric IN ('resource_failure_rate', 'resource_p95') OR (resource_type = '' AND resource_host = ''));
