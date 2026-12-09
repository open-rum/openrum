ALTER TABLE projects
  DROP COLUMN IF EXISTS max_errors_per_minute,
  DROP COLUMN IF EXISTS error_dedupe_window_ms;
