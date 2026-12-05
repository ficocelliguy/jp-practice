// The learner's own data: the My words screen (list, mark hard/known, edit hooks), memory hooks saved during
// workshops, the quick-check warm-up (CURRICULUM.md §5a), and JSON export/import of everything in D1.

import { ALL_ENTRIES, entryOf, parseFormId, formGloss, formReading, formText, isVerb } from "./forms";
import { FAIL_EVENTS, addDays, intervalDays, isDay } from "./lesson";
import { KNOWN_FROM, NO_USAGE, isHard, nextFamiliarity } from "./familiarity";
import { schedule } from "./review";

type Env = { DB: D1Database };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
async function body<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}
const today = (v: unknown) => (isDay(v) ? v : new Date().toISOString().slice(0, 10));
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ---------- My words ----------
interface WordRow {
  id: string;
  kind: string;
  text: string;
  reading: string;
  gloss: string;
  box: number;
  hard: number;
  due: string;
  last_seen: string | null;
  hook: string;
  hook_source: string;
  seen: number;
  confident: number;
  helped: number;
  corrected: number;
  asked: number;
  misunderstood: number;
  familiarity: number;
  uses: number;
  slips: number;
  asks: number;
  quiz_right: number;
  quiz_wrong: number;
  last_outcome: string;
}

/** GET: every tracked item, with its last slip (the latest event that meant you didn't have it). */
export async function handleWords(env: Env): Promise<Response> {
  const [items, slips] = await Promise.all([
    env.DB.prepare(
      `SELECT id, kind, text, reading, gloss, box, hard, due, last_seen, hook, hook_source, seen, confident, helped, corrected, asked,
       misunderstood, familiarity, uses, slips, asks, heard, missed, quiz_right, quiz_wrong, last_outcome FROM items`,
    ).all<WordRow>(),
    env.DB.prepare(
      `SELECT item_id, event, MAX(created) AS at FROM item_events
       WHERE event IN (${[...FAIL_EVENTS, "corrected_simple", "avoided", "quiz_miss"].flatMap((e) => [`'${e}'`, `'seen_${e}'`]).join(",")}) GROUP BY item_id`,
    ).all<{ item_id: string; event: string; at: string }>(),
  ]);
  const slip = new Map(slips.results.map((s) => [s.item_id, { event: s.event, at: s.at.slice(0, 10) }]));
  const words = items.results.map((r) => {
    const f = r.kind === "form" ? parseFormId(r.id) : null;
    return {
      ...r,
      hard: Boolean(r.hard),
      // An ending ('f:te') is listed as 〜て; an irregular word's form ('f:来る|くる#te') under its word.
      // An irregular word's form ('f:来る|くる#te') is a word of its own: 来て, きて.
      ...(f
        ? { text: formText(r.id), form: f.form, formLabel: formGloss(r.id), ...(f.wordId ? { wordId: f.wordId, reading: formReading(r.id), gloss: formGloss(r.id) } : {}) }
        : {}),
      slip: slip.get(r.id) ?? null,
    };
  });
  return json({ words });
}

/**
 * POST {id?, word?, gloss?, action: "hard" | "unhard" | "known" | "hook", hook?, today?}. A word that isn't tracked
 * yet (tapped in the transcript) is added, by its dictionary entry when there is one.
 */
export async function handleWordUpdate(req: Request, env: Env): Promise<Response> {
  const b = await body<{ id?: unknown; word?: unknown; gloss?: unknown; reading?: unknown; action?: unknown; hook?: unknown; today?: unknown }>(req);
  if (!b) return json({ error: "bad_json" }, 400);
  const action = b.action;
  if (action !== "hard" && action !== "unhard" && action !== "known" && action !== "hook") return json({ error: "bad_action" }, 400);
  const day = today(b.today);
  const row = await resolveItem(env.DB, str(b.id, 120), str(b.word, 40), str(b.reading, 40), str(b.gloss, 80));
  if (!row) return json({ error: "unknown_word" }, 400);
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  if (row.isNew) {
    stmts.push(
      env.DB.prepare(
        "INSERT INTO items (id, kind, text, reading, gloss, box, due, hook, hook_source) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8)",
      ).bind(row.id, row.kind, row.text, row.reading, row.gloss, addDays(day, 1), row.hook, row.hook ? "starter" : ""),
    );
  }
  if (action === "hard") {
    stmts.push(
      env.DB.prepare(
        "UPDATE items SET hard = 1, familiarity = MIN(familiarity, 25), box = MIN(box, 2), due = MIN(due, ?2) WHERE id = ?1",
      ).bind(row.id, addDays(day, 1)),
    );
  } else if (action === "unhard") {
    stmts.push(env.DB.prepare("UPDATE items SET hard = 0, familiarity = MAX(familiarity, 40) WHERE id = ?1").bind(row.id));
  } else if (action === "known") {
    stmts.push(
      env.DB.prepare("UPDATE items SET box = 6, hard = 0, familiarity = MAX(familiarity, 90), due = ?2 WHERE id = ?1").bind(row.id, addDays(day, 30)),
    );
  } else {
    const hook = str(b.hook, 300);
    stmts.push(env.DB.prepare("UPDATE items SET hook = ?2, hook_source = ?3 WHERE id = ?1").bind(row.id, hook, hook ? "learner" : ""));
  }
  if (action !== "hook") {
    stmts.push(
      env.DB.prepare("INSERT INTO item_events (item_id, session_id, event, created) VALUES (?1, 'manual', ?2, ?3)").bind(row.id, `marked_${action}`, now),
    );
  }
  await env.DB.batch(stmts);
  const updated = await env.DB.prepare("SELECT id, box, hard, due, hook, hook_source, familiarity FROM items WHERE id = ?1").bind(row.id).first();
  return json({ item: updated });
}

/** POST {word, hook, source: "learner" | "teacher", id?, today?}: a [HOOK] line from a workshop. */
export async function handleHook(req: Request, env: Env): Promise<Response> {
  const b = await body<{ id?: unknown; word?: unknown; hook?: unknown; source?: unknown; today?: unknown }>(req);
  const hook = str(b?.hook, 300);
  if (!b || !hook) return json({ error: "bad_request" }, 400);
  const source = b.source === "teacher" ? "teacher" : "learner";
  const row = await resolveItem(env.DB, str(b.id, 120), str(b.word, 40), "", "");
  if (!row) return json({ error: "unknown_word" }, 400);
  const day = today(b.today);
  await env.DB.prepare(
    `INSERT INTO items (id, kind, text, reading, gloss, box, due, hook, hook_source) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8)
     ON CONFLICT(id) DO UPDATE SET hook = ?7, hook_source = ?8`,
  )
    .bind(row.id, row.kind, row.text, row.reading, row.gloss, addDays(day, 1), hook, source)
    .run();
  return json({ id: row.id, word: row.text, hook, source });
}

/** An item by id, else by dictionary word, else a new incidental 'w:<word>' (only with a gloss). */
async function resolveItem(db: D1Database, id: string, word: string, reading: string, gloss: string) {
  if (id) {
    const r = await db.prepare("SELECT id, kind, text, reading, gloss, hook FROM items WHERE id = ?1").bind(id).first<{
      id: string;
      kind: string;
      text: string;
      reading: string;
      gloss: string;
      hook: string;
    }>();
    if (r) return { ...r, isNew: false };
  }
  if (!word) return null;
  const e = entryOf(word, reading);
  const wid = e ? e[0] : `w:${word}`;
  const r = await db.prepare("SELECT id, kind, text, reading, gloss, hook FROM items WHERE id = ?1").bind(wid).first<{
    id: string;
    kind: string;
    text: string;
    reading: string;
    gloss: string;
    hook: string;
  }>();
  if (r) return { ...r, isNew: false };
  if (e) return { id: e[0], kind: "produce", text: word, reading: e[1], gloss: e[2].split(";")[0], hook: e[3], isNew: true };
  if (!gloss) return null;
  return { id: wid, kind: "incidental", text: word, reading, gloss, hook: "", isNew: true };
}

// ---------- quick-check warm-up (CURRICULUM.md §5a) ----------
const QUICKCHECK_SIZE = 15;
/** Of those, how many are listening checks: you hear a word you already have and say what it means. */
const QUICKCHECK_LISTEN = 4;
/**
 * Rusty checks: words you missed in an earlier warm-up, played in Japanese for you to give the meaning. Known when
 * heard → rusty (Duolingo taught it, it faded); missed again → new. Up to this many a run, oldest first; while any
 * are waiting, plain listening checks drop to QUICKCHECK_LISTEN_MIN so the backlog drains.
 */
const QUICKCHECK_RECALL = 5;
const QUICKCHECK_LISTEN_MIN = 2;
/**
 * The warm-up keeps running while it still finds words you have: it stops once fewer than QUICKCHECK_MIN_HIT of
 * the last QUICKCHECK_WINDOW English → Japanese answers were known, shaky or rusty (the edge of what Duolingo
 * left you with). Words further down the list are introduced in lessons instead.
 */
const QUICKCHECK_WINDOW = 30;
const QUICKCHECK_MIN_HIT = 0.4;
/** A missed word you knew when you heard it later: back tomorrow, a little below a new word's familiarity. */
const RUSTY_FAMILIARITY = 45;

/** Short spoken English prompt from a dictionary gloss: "to come (spatially or temporally); to approach" → "to come". */
function promptFor(gloss: string, cls: string): string {
  let g = gloss.split(";")[0].trim();
  if (g.length > 28) g = g.replace(/\s*\([^)]*\)/g, "").trim();
  if (isVerb(cls) && !/^to /i.test(g)) g = `to ${g}`;
  return g;
}

/** Dictionary words not tracked or checked yet, most likely known first: pri 1, then N5 before N4, list order. */
async function quickcheckPool(db: D1Database) {
  const [items, checked] = await Promise.all([
    db.prepare("SELECT id FROM items").all<{ id: string }>(),
    db.prepare("SELECT word_id FROM quickcheck").all<{ word_id: string }>(),
  ]);
  const skip = new Set([...items.results.map((r) => r.id), ...checked.results.map((r) => r.word_id)]);
  return ALL_ENTRIES
    .map(([word, e], order) => ({ word, e, order }))
    .filter(({ e }) => e[5] === 1 && !skip.has(e[0]))
    .sort((a, b) => (b.e[6] || 0) - (a.e[6] || 0) || a.order - b.order);
}

export async function quickcheckStatus(
  db: D1Database,
): Promise<{ runs: number; remaining: number; checked: number; hitRate: number | null; active: boolean }> {
  const [runs, checked, recent] = await Promise.all([
    db.prepare("SELECT COUNT(DISTINCT checked) AS n FROM quickcheck").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) AS n FROM quickcheck").first<{ n: number }>(),
    // rowid order = answer order (a word is asked once; a rusty check UPDATEs its row, keeping the rowid)
    db.prepare("SELECT result FROM quickcheck ORDER BY rowid DESC LIMIT ?1").bind(QUICKCHECK_WINDOW).all<{ result: string }>(),
  ]);
  const remaining = (await quickcheckPool(db)).length;
  const r = recent.results;
  // A miss still waiting for its rusty check counts as a miss until then.
  const hitRate = r.length ? r.filter((x) => x.result === "instant" || x.result === "hesitant" || x.result === "rusty").length / r.length : null;
  const active = remaining > 0 && (r.length < QUICKCHECK_WINDOW || (hitRate ?? 1) >= QUICKCHECK_MIN_HIT);
  return { runs: runs?.n ?? 0, remaining, checked: checked?.n ?? 0, hitRate, active };
}

/**
 * Words you already have, for listening checks: never listened to first, then longest ago, random within that.
 * gloss carries every dictionary sense, so an answer matching any of them counts.
 */
async function listenWords(db: D1Database, n: number) {
  const rows = (
    await db
      .prepare(
        `SELECT i.id, i.text, i.reading, i.gloss FROM items i
         LEFT JOIN (SELECT item_id, MAX(created) AS last FROM item_events WHERE event LIKE 'listen_%' GROUP BY item_id) l
           ON l.item_id = i.id
         WHERE i.kind IN ('produce', 'incidental') AND i.gloss != ''
         ORDER BY l.last IS NOT NULL, l.last ASC, RANDOM() LIMIT ?1`,
      )
      .bind(n)
      .all<{ id: string; text: string; reading: string; gloss: string }>()
  ).results;
  return rows.map((r) => {
    const e = entryOf(r.text, r.reading);
    return { id: r.id, word: r.text, reading: r.reading, prompt: promptFor(e?.[2] ?? r.gloss, e?.[4] ?? ""), gloss: e?.[2] ?? r.gloss, dir: "listen" as const };
  });
}

/** Earlier warm-up misses still waiting for their rusty check, oldest first. */
async function recallWords(db: D1Database, n: number) {
  const rows = (
    await db
      .prepare("SELECT word_id FROM quickcheck WHERE result = 'miss' AND word_id NOT IN (SELECT id FROM items) ORDER BY rowid LIMIT ?1")
      .bind(n)
      .all<{ word_id: string }>()
  ).results;
  const byId = new Map(ALL_ENTRIES.map(([word, e]) => [e[0], { word, e }]));
  return rows.flatMap(({ word_id }) => {
    const hit = byId.get(word_id);
    if (!hit) return [];
    const { word, e } = hit;
    return [{ id: e[0], word, reading: e[1], prompt: promptFor(e[2], e[4]), gloss: e[2], dir: "recall" as const }];
  });
}

/**
 * POST: the next words to check: English → Japanese from the pool, with rusty checks (earlier misses) and
 * listening checks spread through.
 */
export async function handleQuickcheck(env: Env): Promise<Response> {
  const pool = await quickcheckPool(env.DB);
  const recall = await recallWords(env.DB, QUICKCHECK_RECALL);
  const listen = [
    ...recall,
    ...(await listenWords(env.DB, recall.length ? QUICKCHECK_LISTEN_MIN : QUICKCHECK_LISTEN)),
  ];
  const produce = pool
    .slice(0, QUICKCHECK_SIZE - listen.length)
    .map(({ word, e }) => ({ id: e[0], word, reading: e[1], prompt: promptFor(e[2], e[4]), gloss: e[2], dir: "produce" as const }));
  // Produce and listening words alternate while both last (rusty checks first); any left over go at the end.
  const words: (typeof produce[number] | typeof listen[number])[] = [];
  for (const w of produce) {
    words.push(w);
    if (listen.length) words.push(listen.shift()!);
  }
  words.push(...listen);
  return json({ words, ...(await quickcheckStatus(env.DB)) });
}

/** A listening-check answer as a grader outcome (familiarity.ts OUTCOME_DELTA): +8 / +3 / −12. */
const LISTEN_OUTCOME = { instant: "understood", hesitant: "helped", miss: "misunderstood" } as const;

/**
 * POST {today, results: [{id, result: "instant" | "hesitant" | "miss", dir?}]}. Produce: instant → box 5 (back
 * in two weeks, just to confirm); hesitant → box 3; miss → stays new, introduced normally. All are remembered so
 * they aren't asked again. Recall (dir "recall", an earlier miss you now hear in Japanese): understood → rusty,
 * tracked at RUSTY_FAMILIARITY and due tomorrow; missed → new, introduced normally. Listen (dir "listen", a
 * word you already have): moves its familiarity.
 */
export async function handleQuickcheckResult(req: Request, env: Env): Promise<Response> {
  const b = await body<{ today?: unknown; results?: unknown }>(req);
  if (!b || !Array.isArray(b.results)) return json({ error: "bad_request" }, 400);
  const day = today(b.today);
  const byId = new Map(ALL_ENTRIES.map(([word, e]) => [e[0], { word, e }]));
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  const moves: { id: string; result: string; famFrom: number; famTo: number }[] = [];
  let saved = 0;
  for (const r of b.results.slice(0, 60) as { id?: unknown; result?: unknown; dir?: unknown }[]) {
    const result = r?.result;
    if (r?.dir === "listen") {
      // Listening checks move familiarity on the recognition scale (understood / misunderstood), not the
      // production one: knowing a word when you hear it is weaker evidence than saying it. Box and due stay.
      if (typeof r.id !== "string" || !(typeof result === "string" && result in LISTEN_OUTCOME)) continue;
      const row = await env.DB.prepare("SELECT id, box, familiarity FROM items WHERE id = ?1")
        .bind(r.id)
        .first<{ id: string; box: number; familiarity: number }>();
      if (!row) continue;
      saved++;
      const fam = nextFamiliarity(row.familiarity, LISTEN_OUTCOME[result as keyof typeof LISTEN_OUTCOME], NO_USAGE);
      stmts.push(
        env.DB.prepare("UPDATE items SET familiarity = ?2, hard = ?3, last_seen = ?4, last_outcome = ?5 WHERE id = ?1").bind(
          row.id,
          fam,
          isHard(fam) ? 1 : 0,
          day,
          `listen_${result}`,
        ),
        env.DB.prepare(
          `INSERT INTO item_events (item_id, session_id, event, box_before, box_after, created, familiarity_before, familiarity_after)
           VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6, ?7)`,
        ).bind(row.id, `quickcheck:${day}`, `listen_${result}`, row.box, now, row.familiarity, fam),
      );
      moves.push({ id: row.id, result, famFrom: row.familiarity, famTo: fam });
      continue;
    }
    const hit = typeof r?.id === "string" ? byId.get(r.id) : undefined;
    if (!hit || (result !== "instant" && result !== "hesitant" && result !== "miss")) continue;
    if (r?.dir === "recall") {
      saved++;
      // UPDATE, not REPLACE: the row keeps its place (rowid) in the hit-rate window.
      if (result === "miss") {
        stmts.push(env.DB.prepare("UPDATE quickcheck SET result = 'new' WHERE word_id = ?1").bind(hit.e[0]));
        continue;
      }
      stmts.push(
        env.DB.prepare("UPDATE quickcheck SET result = 'rusty' WHERE word_id = ?1").bind(hit.e[0]),
        env.DB.prepare(
          `INSERT OR IGNORE INTO items (id, kind, text, reading, gloss, box, due, last_seen, hook, hook_source, seen, familiarity, quiz_wrong)
           VALUES (?1, 'produce', ?2, ?3, ?4, 1, ?5, ?6, ?7, ?8, 1, ?9, 1)`,
        ).bind(hit.e[0], hit.word, hit.e[1], hit.e[2].split(";")[0], addDays(day, 1), day, hit.e[3], hit.e[3] ? "starter" : "", RUSTY_FAMILIARITY),
        env.DB.prepare(
          "INSERT INTO item_events (item_id, session_id, event, box_before, box_after, created, familiarity_after) VALUES (?1, ?2, 'quickcheck_rusty', NULL, 1, ?3, ?4)",
        ).bind(hit.e[0], `quickcheck:${day}`, now, RUSTY_FAMILIARITY),
      );
      continue;
    }
    saved++;
    stmts.push(env.DB.prepare("INSERT OR REPLACE INTO quickcheck (word_id, result, checked) VALUES (?1, ?2, ?3)").bind(hit.e[0], result, day));
    if (result === "miss") continue;
    const box = result === "instant" ? 5 : 3;
    const familiarity = result === "instant" ? 80 : 55;
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO items (id, kind, text, reading, gloss, box, due, last_seen, hook, hook_source, seen, familiarity, quiz_right, ${result === "instant" ? "confident" : "helped"})
         VALUES (?1, 'produce', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10, 1, 1)`,
      ).bind(hit.e[0], hit.word, hit.e[1], hit.e[2].split(";")[0], box, addDays(day, box === 5 ? 14 : 4), day, hit.e[3], hit.e[3] ? "starter" : "", familiarity),
      env.DB.prepare(
        "INSERT INTO item_events (item_id, session_id, event, box_before, box_after, created, familiarity_after) VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6)",
      ).bind(hit.e[0], `quickcheck:${day}`, `quickcheck_${result}`, box, now, familiarity),
    );
  }
  if (stmts.length) await env.DB.batch(stmts);
  return json({ saved, moves, ...(await quickcheckStatus(env.DB)) });
}

// ---------- end-of-lesson quiz ----------
const QUIZ_SIZE = 5;
interface QuizRow {
  id: string;
  text: string;
  reading: string;
  gloss: string;
  familiarity: number;
}

/**
 * POST {today, sessionId?}: a few words to check at the end of a lesson that had no warm-up. Words from this
 * session first (least familiar first: the ones you were corrected on or asked about), then due words you
 * know least.
 */
export async function handleQuiz(req: Request, env: Env): Promise<Response> {
  const b = await body<{ today?: unknown; sessionId?: unknown }>(req);
  const day = today(b?.today);
  const sessionId = str(b?.sessionId, 64);
  const picked: QuizRow[] = [];
  const add = (rows: QuizRow[]) => {
    for (const r of rows) if (picked.length < QUIZ_SIZE && !picked.some((p) => p.id === r.id) && r.gloss) picked.push(r);
  };
  if (sessionId) {
    add(
      (
        await env.DB.prepare(
          `SELECT DISTINCT i.id, i.text, i.reading, i.gloss, i.familiarity FROM items i JOIN item_events e ON e.item_id = i.id
           WHERE e.session_id = ?1 AND i.kind IN ('produce', 'incidental') AND i.familiarity < ?2 ORDER BY i.familiarity ASC LIMIT 10`,
        )
          .bind(sessionId, KNOWN_FROM)
          .all<QuizRow>()
      ).results,
    );
  }
  if (picked.length < QUIZ_SIZE) {
    add(
      (
        await env.DB.prepare(
          `SELECT id, text, reading, gloss, familiarity FROM items WHERE kind IN ('produce', 'incidental') AND due <= ?1
           ORDER BY familiarity ASC, due ASC LIMIT 10`,
        )
          .bind(addDays(day, 1))
          .all<QuizRow>()
      ).results,
    );
  }
  const words = picked.map((r) => ({ id: r.id, word: r.text, reading: r.reading, prompt: promptFor(r.gloss, entryOf(r.text, r.reading)?.[4] ?? "") }));
  return json({ words });
}

/** POST {today, sessionId?, results: [{id, result: "instant" | "hesitant" | "miss"}]}: quiz answers move the word. */
export async function handleQuizResult(req: Request, env: Env): Promise<Response> {
  const b = await body<{ today?: unknown; sessionId?: unknown; results?: unknown }>(req);
  if (!b || !Array.isArray(b.results)) return json({ error: "bad_request" }, 400);
  const day = today(b.today);
  const sessionId = str(b.sessionId, 64) || `quiz:${day}`;
  const now = new Date().toISOString();
  const OUTCOME = { instant: "confident", hesitant: "helped", miss: "asked" } as const;
  const stmts: D1PreparedStatement[] = [];
  const moves: { id: string; result: string; famFrom: number; famTo: number }[] = [];
  for (const r of b.results.slice(0, 20) as { id?: unknown; result?: unknown }[]) {
    const result = r?.result as keyof typeof OUTCOME;
    if (typeof r?.id !== "string" || !(result in OUTCOME)) continue;
    const row = await env.DB.prepare("SELECT id, box, due, familiarity FROM items WHERE id = ?1")
      .bind(r.id)
      .first<{ id: string; box: number; due: string; familiarity: number }>();
    if (!row) continue;
    const outcome = OUTCOME[result];
    const box = schedule(row, outcome, day);
    const fam = nextFamiliarity(row.familiarity, outcome, NO_USAGE);
    const hard = isHard(fam);
    stmts.push(
      env.DB.prepare(
        `UPDATE items SET box = ?2, hard = ?3, due = ?4, familiarity = ?5, last_seen = ?6, last_outcome = ?7,
           ${result === "miss" ? "quiz_wrong = quiz_wrong + 1" : "quiz_right = quiz_right + 1"} WHERE id = ?1`,
      ).bind(row.id, box, hard ? 1 : 0, addDays(day, intervalDays(box, hard)), fam, day, `quiz_${result}`),
      env.DB.prepare(
        `INSERT INTO item_events (item_id, session_id, event, box_before, box_after, created, familiarity_before, familiarity_after)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      ).bind(row.id, sessionId, `quiz_${result}`, row.box, box, now, row.familiarity, fam),
    );
    moves.push({ id: row.id, result, famFrom: row.familiarity, famTo: fam });
  }
  if (stmts.length) await env.DB.batch(stmts);
  return json({ moves });
}

// ---------- export / import ----------
/** Everything the learner has built up. tts_usage (a billing counter) stays out. */
const TABLES = ["items", "item_events", "sessions", "scene_progress", "requests", "quickcheck"] as const;
const EXPORT_VERSION = 1;
const CHUNK_CHARS = 250_000; // rows per INSERT … json_each(?) statement, by size (D1 caps a value at 2 MB)

export async function handleExport(env: Env): Promise<Response> {
  const tables: Record<string, unknown[]> = {};
  for (const t of TABLES) tables[t] = (await env.DB.prepare(`SELECT * FROM ${t}`).all()).results;
  const exported = new Date().toISOString();
  return new Response(JSON.stringify({ app: "jp-practice", version: EXPORT_VERSION, exported, tables }), {
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="jp-practice-${exported.slice(0, 10)}.json"`,
    },
  });
}

/**
 * POST an export file: replaces every exported table with the file's rows, in one transaction (all or
 * nothing). Tables missing from the file are left alone. Columns come from the live schema, so a backup
 * from before a migration still loads (new columns take their defaults).
 */
export async function handleImport(req: Request, env: Env): Promise<Response> {
  const b = await body<{ app?: unknown; version?: unknown; tables?: Record<string, unknown> }>(req);
  if (!b || b.app !== "jp-practice" || typeof b.tables !== "object" || !b.tables) return json({ error: "not a jp-practice export" }, 400);
  if (typeof b.version !== "number" || b.version > EXPORT_VERSION) return json({ error: "export is from a newer version" }, 400);
  const stmts: D1PreparedStatement[] = [];
  const counts: Record<string, number> = {};
  for (const t of TABLES) {
    const rows = b.tables[t];
    if (rows === undefined) continue;
    if (!Array.isArray(rows) || !rows.every((r) => r && typeof r === "object" && !Array.isArray(r))) {
      return json({ error: `bad rows in ${t}` }, 400);
    }
    const live = (await env.DB.prepare(`PRAGMA table_info(${t})`).all<{ name: string }>()).results.map((c) => c.name);
    stmts.push(env.DB.prepare(`DELETE FROM ${t}`));
    counts[t] = rows.length;
    if (!rows.length) continue;
    // Only columns the file has (a missing NOT NULL column then takes its default).
    const present = live.filter((c) => (rows as Record<string, unknown>[]).some((r) => c in r));
    const sel = present.map((c) => `json_extract(value, '$.${c}')`).join(", ");
    const sql = `INSERT INTO ${t} (${present.join(", ")}) SELECT ${sel} FROM json_each(?1)`;
    let chunk: unknown[] = [];
    let size = 0;
    const flush = () => {
      if (chunk.length) stmts.push(env.DB.prepare(sql).bind(JSON.stringify(chunk)));
      chunk = [];
      size = 0;
    };
    for (const r of rows as Record<string, unknown>[]) {
      const row = Object.fromEntries(present.map((c) => [c, r[c]]));
      const len = JSON.stringify(row).length;
      if (size + len > CHUNK_CHARS) flush();
      chunk.push(row);
      size += len;
    }
    flush();
  }
  if (!Object.keys(counts).length) return json({ error: "no tables in the file" }, 400);
  try {
    await env.DB.batch(stmts);
  } catch (e) {
    return json({ error: `import failed, nothing changed: ${String((e as Error).message).slice(0, 200)}` }, 400);
  }
  return json({ imported: counts });
}
