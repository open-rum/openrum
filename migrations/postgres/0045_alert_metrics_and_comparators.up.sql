ALTER TABLE alert_rules
  DROP CONSTRAINT alert_rules_metric_check,
  DROP CONSTRAINT alert_rules_comparator_check,
  DROP CONSTRAINT alert_rules_resource_scope_check,
  ADD CONSTRAINT alert_rules_metric_check CHECK (metric IN (
    'error_count', 'error_rate', 'page_view_count',
    'api_failure_rate', 'api_4xx_rate', 'api_duration_p95',
    'lcp_p75', 'inp_p75', 'cls_p75', 'ttfb_p75', 'fcp_p75',
    'resource_failure_rate', 'resource_p95', 'resource_cache_hit_rate')),
  ADD CONSTRAINT alert_rules_comparator_check CHECK (comparator IN ('gt', 'gte', 'lt', 'lte')),
  ADD CONSTRAINT alert_rules_resource_scope_check CHECK (
    metric IN ('resource_failure_rate', 'resource_p95', 'resource_cache_hit_rate')
    OR (resource_type = '' AND resource_host = ''));
