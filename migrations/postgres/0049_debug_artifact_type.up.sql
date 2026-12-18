ALTER TABLE sourcemap_artifacts
  ADD COLUMN IF NOT EXISTS artifact_type VARCHAR(32) NOT NULL DEFAULT 'sourcemap'
  CHECK (artifact_type IN ('sourcemap', 'proguard'));
