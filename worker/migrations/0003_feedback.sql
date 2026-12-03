-- Spoken app feedback ("note to teacher") keeps the lesson it came from and the last few turns.
ALTER TABLE requests ADD COLUMN session_id TEXT;
ALTER TABLE requests ADD COLUMN scene_id TEXT;
ALTER TABLE requests ADD COLUMN context_json TEXT NOT NULL DEFAULT '[]';
