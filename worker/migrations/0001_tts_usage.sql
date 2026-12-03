-- Characters sent to Google Text-to-Speech per calendar month (UTC), for the hard monthly cap.
CREATE TABLE IF NOT EXISTS tts_usage (
  month TEXT PRIMARY KEY, -- 'YYYY-MM'
  chars INTEGER NOT NULL DEFAULT 0
);
