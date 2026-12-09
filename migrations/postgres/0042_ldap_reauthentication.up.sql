ALTER TABLE auth_identities ADD COLUMN can_reauthenticate BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX auth_identities_reauthentication_user_idx ON auth_identities (user_id)
  WHERE can_reauthenticate;
