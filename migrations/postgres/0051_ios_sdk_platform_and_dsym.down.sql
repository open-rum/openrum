ALTER TABLE projects
  DROP CONSTRAINT IF EXISTS projects_sdk_platform_check;

UPDATE projects
  SET sdk_platform = 'javascript'
  WHERE sdk_platform = 'ios';

ALTER TABLE projects
  ADD CONSTRAINT projects_sdk_platform_check
  CHECK (sdk_platform IN ('javascript', 'react', 'vue', 'nextjs', 'nuxt', 'angular', 'svelte', 'android'));

ALTER TABLE sourcemap_artifacts
  DROP CONSTRAINT IF EXISTS sourcemap_artifacts_artifact_type_check;

UPDATE sourcemap_artifacts
  SET artifact_type = 'sourcemap'
  WHERE artifact_type = 'dsym';

ALTER TABLE sourcemap_artifacts
  ADD CONSTRAINT sourcemap_artifacts_artifact_type_check
  CHECK (artifact_type IN ('sourcemap', 'proguard'));
