CREATE TABLE instance_console (
  singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE RESTRICT
);

ALTER TABLE projects ADD COLUMN description VARCHAR(500) NOT NULL DEFAULT '';

CREATE FUNCTION protect_instance_console_project() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND
     ((OLD.name, OLD.slug, OLD.organization_id, OLD.id) IS DISTINCT FROM
     (NEW.name, NEW.slug, NEW.organization_id, NEW.id) OR NEW.status = 'deleting') AND
     EXISTS (SELECT 1 FROM instance_console WHERE project_id = OLD.id) THEN
    RAISE EXCEPTION 'the Console Project identity is protected' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM instance_console WHERE organization_id = NEW.organization_id AND project_id <> NEW.id) THEN
    RAISE EXCEPTION 'only the Console Project belongs to the default Organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER projects_protect_instance_console
BEFORE INSERT OR UPDATE OF id, organization_id, name, slug, status ON projects
FOR EACH ROW EXECUTE FUNCTION protect_instance_console_project();

ALTER TABLE organization_members
  ADD COLUMN automatic_viewer BOOLEAN NOT NULL DEFAULT false,
  ADD CHECK (NOT automatic_viewer OR role = 'viewer');

CREATE FUNCTION grant_default_organization_viewer() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'active' AND NEW.access_status = 'approved' AND
     (TG_OP = 'INSERT' OR OLD.access_status IS DISTINCT FROM NEW.access_status) THEN
    INSERT INTO organization_members (organization_id, user_id, role, automatic_viewer)
    SELECT organization_id, NEW.id, 'viewer', true FROM instance_console
    ON CONFLICT (organization_id, user_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER users_default_organization_viewer
AFTER INSERT OR UPDATE OF access_status ON users
FOR EACH ROW EXECUTE FUNCTION grant_default_organization_viewer();
