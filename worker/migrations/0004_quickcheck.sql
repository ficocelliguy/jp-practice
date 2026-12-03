-- Quick-check warm-up (CURRICULUM.md §5a): every dictionary word asked once, so it isn't asked again.
-- Instant/hesitant answers also create an `items` row (box 5 / box 3); a miss leaves the word new.
CREATE TABLE IF NOT EXISTS quickcheck (
  word_id TEXT PRIMARY KEY,  -- vocab id 'word|reading'
  result TEXT NOT NULL,      -- instant | hesitant | miss
  checked TEXT NOT NULL      -- 'YYYY-MM-DD'; distinct days = warm-up runs so far
);
