CREATE TABLE event_reports (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  shared boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  revision bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, id)
);
CREATE INDEX event_reports_owner ON event_reports (owner_id, project_id);
CREATE TABLE event_report_preferences (
  project_id uuid NOT NULL,
  report_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  favorite boolean NOT NULL DEFAULT false,
  pinned boolean NOT NULL DEFAULT false,
  PRIMARY KEY (project_id, user_id, report_id),
  FOREIGN KEY (project_id, report_id) REFERENCES event_reports(project_id, id) ON DELETE CASCADE
);
CREATE INDEX event_report_preferences_report ON event_report_preferences (project_id, report_id);
CREATE TABLE project_event_labels (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind text NOT NULL,
  event_name text NOT NULL,
  display_name varchar(60) NOT NULL,
  description varchar(240) NOT NULL,
  revision bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (project_id, kind, event_name)
);
