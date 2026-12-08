DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM auth_providers WHERE kind IN ('feishu', 'dingtalk', 'wecom'))
     OR EXISTS (SELECT 1 FROM users WHERE auth_source IN ('feishu', 'dingtalk', 'wecom')) THEN
    RAISE EXCEPTION 'Cannot narrow authentication constraints while workplace providers or accounts exist';
  END IF;
END $$;

ALTER TABLE auth_providers
  DROP CONSTRAINT auth_providers_kind_check,
  ADD CONSTRAINT auth_providers_kind_check CHECK (kind IN ('google', 'github', 'oidc', 'ldap'));

ALTER TABLE users
  DROP CONSTRAINT users_auth_source_check,
  ADD CONSTRAINT users_auth_source_check CHECK (auth_source IN ('local', 'oidc', 'google', 'github', 'ldap'));
