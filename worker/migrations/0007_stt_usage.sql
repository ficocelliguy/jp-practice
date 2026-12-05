-- Seconds of audio sent to Soniox speech-to-text per calendar month (UTC), for the hard monthly cap.
CREATE TABLE IF NOT EXISTS stt_usage (
  month TEXT PRIMARY KEY, -- 'YYYY-MM'
  seconds INTEGER NOT NULL DEFAULT 0
);
