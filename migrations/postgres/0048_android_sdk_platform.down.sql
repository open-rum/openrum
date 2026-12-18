ALTER TABLE projects
  DROP CONSTRAINT IF EXISTS projects_sdk_platform_check;

UPDATE projects
  SET sdk_platform = 'javascript'
  WHERE sdk_platform = 'android';

ALTER TABLE projects
  ADD CONSTRAINT projects_sdk_platform_check
  CHECK (sdk_platform IN ('javascript', 'react', 'vue', 'nextjs', 'nuxt', 'angular', 'svelte'));
