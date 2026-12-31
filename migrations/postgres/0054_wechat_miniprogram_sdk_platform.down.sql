-- Refuse to downgrade while WeChat Mini Program projects exist. Relabeling them
-- as web projects would change origin validation and block their native clients.
ALTER TABLE projects
  DROP CONSTRAINT projects_sdk_platform_check,
  ADD CONSTRAINT projects_sdk_platform_check
  CHECK (sdk_platform IN ('javascript', 'react', 'vue', 'nextjs', 'nuxt', 'angular', 'svelte', 'android', 'ios', 'react-native'));
