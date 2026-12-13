-- Existing entries have no ownership history. Keep them as operator-managed
-- rather than assuming the first allowed origin was added by OpenRUM.
ALTER TABLE instance_console ADD COLUMN managed_origin TEXT;
