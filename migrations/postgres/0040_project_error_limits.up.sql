-- Optional per-project overrides of the Browser SDK's error limits. NULL means the
-- project set nothing, so /api/v1/sdk/config leaves the field out and each SDK keeps
-- its init option or built-in default (a 10 000 ms repeat window, 30 errors a minute).
-- The bounds match what the SDK accepts.
ALTER TABLE projects
  ADD COLUMN error_dedupe_window_ms INTEGER
    CHECK (error_dedupe_window_ms BETWEEN 0 AND 60000),
  ADD COLUMN max_errors_per_minute INTEGER
    CHECK (max_errors_per_minute BETWEEN 1 AND 10000);
