ALTER TABLE projects
  DROP CONSTRAINT IF EXISTS projects_sdk_platform_check;

ALTER TABLE projects
  ADD CONSTRAINT projects_sdk_platform_check
  CHECK (sdk_platform IN ('javascript', 'react', 'vue', 'nextjs', 'nuxt', 'angular', 'svelte', 'android', 'ios'));

ALTER TABLE sourcemap_artifacts
  DROP CONSTRAINT IF EXISTS sourcemap_artifacts_artifact_type_check;

ALTER TABLE sourcemap_artifacts
  ADD CONSTRAINT sourcemap_artifacts_artifact_type_check
  CHECK (artifact_type IN ('sourcemap', 'proguard', 'dsym'));
