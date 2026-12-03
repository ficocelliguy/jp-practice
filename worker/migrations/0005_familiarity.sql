-- Familiarity (0-100): how well you know an item, moved by what happened each time it came up: up for a use with
-- no correction in response or for answering sensibly when you heard it, down for being corrected on it, asking
-- what it is/how to say it, or answering off-base when you heard it. Words under 35 are
-- "hard" (the `hard` column mirrors that); the Leitner box still decides when an item comes back.
ALTER TABLE items ADD COLUMN familiarity INTEGER NOT NULL DEFAULT 40;
ALTER TABLE items ADD COLUMN uses INTEGER NOT NULL DEFAULT 0;        -- uses with no correction in response
ALTER TABLE items ADD COLUMN slips INTEGER NOT NULL DEFAULT 0;       -- times corrected on it
ALTER TABLE items ADD COLUMN asks INTEGER NOT NULL DEFAULT 0;        -- times asked what it means / how to say it
ALTER TABLE items ADD COLUMN heard INTEGER NOT NULL DEFAULT 0;       -- heard it and answered sensibly (understood)
ALTER TABLE items ADD COLUMN missed INTEGER NOT NULL DEFAULT 0;      -- heard it and answered off-base / didn't follow
ALTER TABLE items ADD COLUMN quiz_right INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN quiz_wrong INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN last_outcome TEXT NOT NULL DEFAULT '';
-- Existing items: a starting score from their box, capped for ones already marked hard.
UPDATE items SET familiarity = CASE WHEN hard = 1 THEN MIN(30, 20 + box * 12) ELSE 20 + box * 12 END;

-- What each event did to familiarity, and the counts behind it ({"uses":2,"slips":1,"asks":0,"heard":3,"missed":0}).
ALTER TABLE item_events ADD COLUMN familiarity_before INTEGER;
ALTER TABLE item_events ADD COLUMN familiarity_after INTEGER;
ALTER TABLE item_events ADD COLUMN detail TEXT NOT NULL DEFAULT '';
