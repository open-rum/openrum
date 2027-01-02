-- Refuse downgrade while HarmonyOS projects exist.
ALTER TABLE projects
  DROP CONSTRAINT projects_sdk_platform_check,
  ADD CONSTRAINT projects_sdk_platform_check
  CHECK (sdk_platform IN ('javascript', 'react', 'vue', 'nextjs', 'nuxt', 'angular', 'svelte', 'android', 'ios', 'react-native', 'wechat-miniprogram', 'flutter'));
