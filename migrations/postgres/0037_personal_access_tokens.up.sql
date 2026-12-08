-- Personal access tokens let a person's own tools (MCP clients such as Cursor
-- or Claude Code) act as that person within one Organization. Only the SHA-256
-- of the secret is stored; the plaintext is shown once at creation. A token is
-- bounded by its scopes and, optionally, by a list of Projects; on every
-- request the owner's current Organization role still applies, so removing
-- someone from an Organization stops their tokens at once.
CREATE TABLE personal_access_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  token_prefix VARCHAR(16) NOT NULL CHECK (char_length(token_prefix) BETWEEN 8 AND 16),
  token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  scopes TEXT[] NOT NULL CHECK (
    cardinality(scopes) BETWEEN 1 AND 4
    AND scopes <@ ARRAY['read', 'issues:write', 'project:write', 'alerts:write']::TEXT[]
  ),
  -- NULL means every Project the owner can reach in the Organization, now or later.
  project_ids UUID[] CHECK (project_ids IS NULL OR cardinality(project_ids) BETWEEN 1 AND 100),
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX personal_access_tokens_user_idx ON personal_access_tokens (user_id, created_at DESC);
