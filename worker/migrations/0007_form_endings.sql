-- Verb/adjective endings are tracked once per ending ('f:te'), not per word ('f:食べる|たべる#te'): 食べて and
-- 食べる's て are the same skill. Only irregular forms keep a per-word item: する's and 来る's て/た/ない, 行く's
-- て/た, ある's ない, and いい's (worker/src/forms.ts isIrregular); their ます-stem forms count toward the ending.
-- Adjective endings are split by kind: 'f:i-neg', 'f:na-neg'.
-- Several words' rows for one ending: one is kept (renamed) and the rest dropped; their events all move over.
CREATE TABLE _form_map AS
SELECT old,
  CASE
    WHEN (w IN ('する', '来る') AND f IN ('te', 'ta', 'nai')) OR w LIKE '%いい' OR w LIKE '%良い' OR (w = '行く' AND f IN ('te', 'ta')) OR (w = 'ある' AND f = 'nai') THEN old
    WHEN f IN ('neg', 'past', 'te') AND substr(w, -1) = 'い' THEN 'f:i-' || f
    WHEN f IN ('neg', 'past') OR (f = 'te' AND substr(w, -1) NOT IN ('う', 'く', 'ぐ', 'す', 'つ', 'ぬ', 'ぶ', 'む', 'る')) THEN 'f:na-' || f
    ELSE 'f:' || f
  END AS new
FROM (
  SELECT id AS old, substr(id, 3, instr(id, '|') - 3) AS w, substr(id, instr(id, '#') + 1) AS f
  FROM items WHERE kind = 'form' AND id LIKE 'f:%|%#%'
);

UPDATE item_events SET item_id = (SELECT new FROM _form_map WHERE old = item_id)
WHERE item_id IN (SELECT old FROM _form_map WHERE new != old);

UPDATE OR IGNORE items SET id = (SELECT new FROM _form_map WHERE old = id), text = '', reading = '', gloss = ''
WHERE id IN (SELECT old FROM _form_map WHERE new != old);

DELETE FROM items WHERE id IN (SELECT old FROM _form_map WHERE new != old);

DROP TABLE _form_map;
