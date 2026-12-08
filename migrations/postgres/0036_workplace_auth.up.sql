-- Expand the accepted kinds while keeping all existing provider rows valid.
ALTER TABLE auth_providers
  DROP CONSTRAINT auth_providers_kind_check,
  ADD CONSTRAINT auth_providers_kind_check
  CHECK (kind IN ('google', 'github', 'oidc', 'ldap', 'feishu', 'dingtalk', 'wecom'));

ALTER TABLE users
  DROP CONSTRAINT users_auth_source_check,
  ADD CONSTRAINT users_auth_source_check
  CHECK (auth_source IN ('local', 'oidc', 'google', 'github', 'ldap', 'feishu', 'dingtalk', 'wecom'));
