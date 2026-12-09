DROP TRIGGER users_default_organization_viewer ON users;
DROP FUNCTION grant_default_organization_viewer();
ALTER TABLE organization_members DROP COLUMN automatic_viewer;
DROP TRIGGER projects_protect_instance_console ON projects;
DROP FUNCTION protect_instance_console_project();
ALTER TABLE projects DROP COLUMN description;
DROP TABLE instance_console;
