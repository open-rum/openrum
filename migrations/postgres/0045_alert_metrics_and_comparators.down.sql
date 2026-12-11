-- The previous constraints cannot represent these rules. Refuse rollback until
-- they are explicitly removed or changed, keeping their evaluation history intact.
ALTER TABLE alert_rules
  DROP CONSTRAINT alert_rules_metric_check,
  DROP CONSTRAINT alert_rules_comparator_check,
  DROP CONSTRAINT alert_rules_resource_scope_check,
  ADD CONSTRAINT alert_rules_metric_check CHECK (metric IN (
    'error_count', 'error_rate', 'api_failure_rate', 'lcp_p75', 'resource_failure_rate', 'resource_p95')),
  ADD CONSTRAINT alert_rules_comparator_check CHECK (comparator IN ('gt', 'gte')),
  ADD CONSTRAINT alert_rules_resource_scope_check CHECK (
    metric IN ('resource_failure_rate', 'resource_p95') OR (resource_type = '' AND resource_host = ''));
