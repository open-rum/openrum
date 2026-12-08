-- Rolling back invalidates every personal access token; MCP clients must be
-- reconfigured with new tokens after upgrading again.
DROP TABLE IF EXISTS personal_access_tokens;
