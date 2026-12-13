-- Leave the effective allowlist intact for older API servers.
ALTER TABLE instance_console DROP COLUMN managed_origin;
