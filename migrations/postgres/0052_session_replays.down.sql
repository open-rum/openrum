DROP TABLE IF EXISTS session_replay_segments;
DROP TABLE IF EXISTS session_replays;
ALTER TABLE projects DROP COLUMN IF EXISTS replay_settings;
