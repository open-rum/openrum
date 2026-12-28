ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS replay_settings JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS session_replays (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  session_id UUID NOT NULL,
  environment TEXT NOT NULL DEFAULT '',
  release TEXT NOT NULL DEFAULT '',
  browser TEXT NOT NULL DEFAULT '',
  os TEXT NOT NULL DEFAULT '',
  device_type TEXT NOT NULL DEFAULT '',
  initial_route TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL DEFAULT '',
  trigger_kind TEXT NOT NULL DEFAULT 'error' CHECK (trigger_kind IN ('error', 'manual')),
  privacy_mode TEXT NOT NULL DEFAULT 'balanced' CHECK (privacy_mode IN ('balanced', 'strict')),
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  segment_count INTEGER NOT NULL DEFAULT 0 CHECK (segment_count >= 0),
  event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
  total_bytes BIGINT NOT NULL DEFAULT 0 CHECK (total_bytes >= 0),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_session_replays_project_started
  ON session_replays (project_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_session_replays_project_ended
  ON session_replays (project_id, ended_at DESC);

CREATE INDEX IF NOT EXISTS idx_session_replays_expires_at
  ON session_replays (expires_at);

CREATE TABLE IF NOT EXISTS session_replay_segments (
  project_id UUID NOT NULL,
  session_id UUID NOT NULL,
  seq INTEGER NOT NULL CHECK (seq >= 0),
  object_key TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
  compressed_bytes INTEGER NOT NULL DEFAULT 0 CHECK (compressed_bytes >= 0),
  raw_bytes INTEGER NOT NULL DEFAULT 0 CHECK (raw_bytes >= 0),
  has_full_snapshot BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, session_id, seq),
  FOREIGN KEY (project_id, session_id) REFERENCES session_replays(project_id, session_id) ON DELETE CASCADE
);
