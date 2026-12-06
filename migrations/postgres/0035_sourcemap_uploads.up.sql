-- Native multipart uploads of Source Maps larger than one upload request. Parts reach
-- different API replicas, so the storage upload id and each stored part's ETag live here
-- until completion. There is deliberately no foreign key to sourcemap_artifacts: an
-- upload whose artifact or project was deleted must stay listed until the Worker aborts
-- it in object storage.
CREATE TABLE sourcemap_uploads (
  artifact_id UUID PRIMARY KEY,
  object_key TEXT NOT NULL CHECK (char_length(object_key) BETWEEN 1 AND 2048),
  upload_id TEXT NOT NULL CHECK (char_length(upload_id) BETWEEN 1 AND 1024),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX sourcemap_uploads_created_idx ON sourcemap_uploads (created_at);

CREATE TABLE sourcemap_upload_parts (
  artifact_id UUID NOT NULL REFERENCES sourcemap_uploads(artifact_id) ON DELETE CASCADE,
  part_number INTEGER NOT NULL CHECK (part_number BETWEEN 1 AND 10000),
  etag TEXT NOT NULL CHECK (char_length(etag) BETWEEN 1 AND 1024),
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (artifact_id, part_number)
);
