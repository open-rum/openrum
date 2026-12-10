-- Share of successful static resource loads (script, stylesheet, image, font,
-- other) the Browser SDK reports. Failed loads are always reported. Older SDKs
-- ignore the field in /api/v1/sdk/config; newer SDKs fall back to their own
-- default (0.1) when an older server leaves it out.
ALTER TABLE projects
  ADD COLUMN resource_sample_rate DOUBLE PRECISION NOT NULL DEFAULT 0.1
    CHECK (resource_sample_rate BETWEEN 0 AND 1);
