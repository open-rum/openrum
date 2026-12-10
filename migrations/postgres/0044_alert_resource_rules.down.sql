-- Rolling back removes static resource rules, with their evaluations and
-- delivery log, because the previous metric constraint cannot hold them.
DELETE FROM alert_rules WHERE metric IN ('resource_failure_rate', 'resource_p95');
ALTER TABLE alert_rules
  DROP CONSTRAINT alert_rules_resource_scope_check,
  DROP COLUMN resource_host,
  DROP COLUMN resource_type;
ALTER TABLE alert_rules DROP CONSTRAINT alert_rules_metric_check;
ALTER TABLE alert_rules
  ADD CONSTRAINT alert_rules_metric_check CHECK (metric IN ('error_count', 'error_rate', 'api_failure_rate', 'lcp_p75'));
