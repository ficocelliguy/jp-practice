-- Learning loop (CURRICULUM.md §5): tracked items, their raw events, lesson sessions, scene tiers, notes to the teacher.

-- One row per thing the learner is learning. id: vocab id 'word|reading' for dictionary words,
-- 'p:<pattern id>' for patterns, 'r:<phrase>' for recognize phrases, 'w:<surface>' for incidental words.
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                 -- produce | recognize | pattern | incidental
  text TEXT NOT NULL,                 -- what to show / say
  reading TEXT NOT NULL DEFAULT '',
  gloss TEXT NOT NULL DEFAULT '',
  box INTEGER NOT NULL DEFAULT 1,     -- Leitner box 0-6
  hard INTEGER NOT NULL DEFAULT 0,
  hard_streak INTEGER NOT NULL DEFAULT 0, -- confident uses in separate sessions since marked hard
  due TEXT NOT NULL,                  -- 'YYYY-MM-DD'
  last_seen TEXT,
  hook TEXT NOT NULL DEFAULT '',
  hook_source TEXT NOT NULL DEFAULT '', -- 'starter' | 'learner' | 'teacher'
  seen INTEGER NOT NULL DEFAULT 0,
  confident INTEGER NOT NULL DEFAULT 0,
  helped INTEGER NOT NULL DEFAULT 0,
  corrected INTEGER NOT NULL DEFAULT 0,
  asked INTEGER NOT NULL DEFAULT 0,
  misunderstood INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS items_due ON items (due);

-- Raw log, so the scheduling rules can be retuned later without losing history.
CREATE TABLE IF NOT EXISTS item_events (
  item_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  event TEXT NOT NULL,
  box_before INTEGER,
  box_after INTEGER,
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS item_events_item ON item_events (item_id);

-- One row per scene run.
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  started TEXT NOT NULL,
  ended TEXT NOT NULL,
  scene_id TEXT NOT NULL,
  tier INTEGER NOT NULL,
  twist INTEGER NOT NULL DEFAULT -1,
  model TEXT NOT NULL DEFAULT '',
  turns INTEGER NOT NULL DEFAULT 0,
  tier_passed INTEGER NOT NULL DEFAULT 0,
  summary_en TEXT NOT NULL DEFAULT '',
  plan_json TEXT NOT NULL DEFAULT '{}',
  review_json TEXT NOT NULL DEFAULT '{}',
  transcript_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS scene_progress (
  scene_id TEXT PRIMARY KEY,
  tier_reached INTEGER NOT NULL DEFAULT 0, -- highest tier passed
  runs INTEGER NOT NULL DEFAULT 0,
  last_run TEXT
);

-- "Note to teacher": requests made during lessons, for Claude Code to act on later.
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created TEXT NOT NULL,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
);
