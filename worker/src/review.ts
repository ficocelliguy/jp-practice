// End of a session: grade the transcript (one Haiku call), move tracked items through the Leitner boxes,
// update the scene's tier, and save the session (CURRICULUM.md §5, §7).

import Anthropic from "@anthropic-ai/sdk";
import reviewPrompt from "../../prompts/review.md";
import { ALL_FORMS, entryOf, formGloss, formItemId, formReading, formTable, formText, parseFormId, type FormKey } from "./forms";
import { NO_USAGE, countUsage, isHard, normJa, nextFamiliarity, outcomeFromUsage, startFamiliarity, type Usage } from "./familiarity";
import { PATTERNS, WORKSHOP, addDays, getScene, intervalDays, isDay, parsePlan, type LessonPlan } from "./lesson";

const PRODUCE_OUTCOMES = [
  "confident",
  "helped",
  "corrected_simple",
  "corrected_significant",
  "failed_repeat",
  "asked",
  "avoided",
  "not_used",
] as const;
const RECOGNIZE_OUTCOMES = ["understood", "misunderstood"] as const;
type Outcome = (typeof PRODUCE_OUTCOMES)[number] | (typeof RECOGNIZE_OUTCOMES)[number];

const str = { type: "string" };
const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: { id: str, outcome: { type: "string", enum: [...PRODUCE_OUTCOMES, ...RECOGNIZE_OUTCOMES] } },
        required: ["id", "outcome"],
        additionalProperties: false,
      },
    },
    incidental: {
      type: "array",
      items: {
        type: "object",
        properties: {
          word: str,
          reading: str,
          gloss: str,
          outcome: { type: "string", enum: ["confident", "helped", "corrected_simple", "corrected_significant", "failed_repeat", "asked", "misunderstood"] },
        },
        required: ["word", "reading", "gloss", "outcome"],
        additionalProperties: false,
      },
    },
    forms: {
      type: "array",
      items: {
        type: "object",
        properties: { word: str, form: { type: "string", enum: ALL_FORMS }, outcome: { type: "string", enum: [...PRODUCE_OUTCOMES] } },
        required: ["word", "form", "outcome"],
        additionalProperties: false,
      },
    },
    corrections: {
      type: "array",
      items: {
        type: "object",
        properties: { said: str, correct: str, kind: { type: "string", enum: ["simple", "significant"] }, note_en: str },
        required: ["said", "correct", "kind", "note_en"],
        additionalProperties: false,
      },
    },
    offbase: { type: "array", items: str },
    summary_en: str,
    remember: {
      type: "array",
      items: { type: "object", properties: { ja: str, en: str }, required: ["ja", "en"], additionalProperties: false },
    },
  },
  required: ["items", "forms", "incidental", "corrections", "offbase", "summary_en", "remember"],
  additionalProperties: false,
};

export interface Review {
  items: { id: string; outcome: Outcome }[];
  forms?: { word: string; form: FormKey; outcome: Outcome }[];
  incidental: { word: string; reading: string; gloss: string; outcome: Outcome }[];
  corrections: { said: string; correct: string; kind: "simple" | "significant"; note_en: string }[];
  /** learner lines that answered something other than what was said (didn't understand it) */
  offbase?: string[];
  summary_en: string;
  remember: { ja: string; en: string }[];
}

interface Target {
  id: string;
  kind: "produce" | "pattern" | "recognize" | "form";
  text: string;
  reading: string;
  gloss: string;
  hook: string;
  /** warm-up/cameo items were picked because they were due */
  review: boolean;
}

function targetsFor(plan: LessonPlan): Target[] {
  const out: Target[] = [];
  const seen = new Set<string>();
  const add = (t: Target) => !seen.has(t.id) && (seen.add(t.id), out.push(t));
  if (plan.kind === "workshop") {
    for (const w of plan.words) add({ id: w.id, kind: "produce", text: w.word, reading: w.reading, gloss: w.gloss, hook: w.hook, review: false });
    return out;
  }
  const s = getScene(plan.sceneId)!;
  // A free chat's words are the plan's (picked from the review pile), not the scene's.
  for (const w of s.type === "free" ? plan.words : s.produce) add({ id: w.id, kind: "produce", text: w.word, reading: w.reading, gloss: w.gloss, hook: w.hook, review: false });
  for (const w of [...plan.warmup, ...plan.cameos])
    add({ id: w.id, kind: "produce", text: w.word, reading: w.reading, gloss: w.gloss, hook: w.hook, review: true });
  for (const id of s.patterns) {
    const p = PATTERNS[id];
    if (p) add({ id: `p:${id}`, kind: "pattern", text: p.frame, reading: "", gloss: p.en, hook: "", review: false });
  }
  for (const r of s.recognize) add({ id: `r:${r}`, kind: "recognize", text: r, reading: "", gloss: "", hook: "", review: false });
  return out;
}

/** A form item as a target: '〜て' for an ending, the word for an irregular one. */
function formItemTarget(id: string): Target {
  const f = parseFormId(id)!;
  return { id, kind: "form", text: formText(id), reading: formReading(id), gloss: formGloss(id), hook: "", review: true };
}

/** Worst first: on a tie between outcomes, the worse one wins. */
const SEVERITY: Outcome[] = ["failed_repeat", "corrected_significant", "asked", "corrected_simple", "avoided", "helped", "confident"];
/**
 * One grade for an ending from the grader's per-word ones: the most common, the worse on a tie (て right with
 * three verbs and corrected on one is still confident; the slip is in the transcript counts). not_used only
 * if it never came up at all.
 */
export function combineOutcomes(outcomes: Outcome[]): Outcome {
  const used = outcomes.filter((o) => o !== "not_used");
  if (!used.length) return outcomes[0] ?? "not_used";
  const n = (o: Outcome) => used.filter((x) => x === o).length;
  return [...new Set(used)].sort((a, b) => n(b) - n(a) || SEVERITY.indexOf(a) - SEVERITY.indexOf(b))[0];
}

// ---------- scheduling ----------
interface ItemRow {
  id: string;
  box: number;
  due: string;
  familiarity: number;
}
interface Move {
  id: string;
  text: string;
  kind: string;
  outcome: Outcome;
  from: number | null; // null = new item
  to: number;
  hard: boolean;
  /** familiarity before (null = new) and after */
  famFrom: number | null;
  famTo: number;
  usage?: Usage;
}

/**
 * Leitner rules from CURRICULUM.md §5: when the item comes back. How well it's known (and so whether it's
 * hard) is its familiarity score, from familiarity.ts.
 */
export function schedule(row: { box: number; due: string } | null, outcome: string, today: string): number {
  // First time seen: placement-style start (§7a).
  if (!row) return { confident: 4, understood: 3, helped: 2 }[outcome] ?? 1;
  let { box } = row;
  const wasDue = row.due <= today;
  const drop = (n: number) => {
    const to = Math.max(0, box - n);
    box = row.box === 6 ? 3 : to; // one slip after a month isn't never knowing it: back to 3, not 0 (§5)
  };
  switch (outcome) {
    case "confident":
      box = Math.min(6, box + (wasDue && box >= 2 ? 2 : 1));
      break;
    case "understood":
      box = Math.min(6, box + 1);
      break;
    case "corrected_simple":
    case "avoided":
    case "missed_hearing":
      drop(1);
      break;
    case "corrected_significant":
    case "asked":
    case "misunderstood":
      drop(2);
      break;
    case "failed_repeat":
      box = row.box === 6 ? 3 : 0;
      break;
    default:
      break; // helped, heard: due date moves out, box stays
  }
  return box;
}

const COUNTER: Partial<Record<Outcome, string>> = {
  confident: "confident",
  understood: "confident",
  helped: "helped",
  corrected_simple: "corrected",
  corrected_significant: "corrected",
  failed_repeat: "corrected",
  asked: "asked",
  misunderstood: "misunderstood",
};

// ---------- the endpoint ----------
export type Turn = { role: "user" | "assistant"; content: string };
const MODEL = "claude-haiku-5-5";

export async function handleSessionEnd(req: Request, env: { ANTHROPIC_API_KEY: string; DB: D1Database }): Promise<Response> {
  let body: { sessionId?: unknown; plan?: unknown; history?: unknown; context?: unknown; started?: unknown; today?: unknown; model?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const plan = parsePlan(body.plan);
  const sessionId = typeof body.sessionId === "string" && /^[\w-]{8,64}$/.test(body.sessionId) ? body.sessionId : "";
  const history = turns(body.history, 200);
  // Turns already graded by an earlier call for this session (Stop, then Resume): context only.
  const context = turns(body.context, 40);
  if (!plan || !sessionId || !history.length) return json({ error: "bad_request" }, 400);
  const today = isDay(body.today) ? body.today : new Date().toISOString().slice(0, 10);
  const started = typeof body.started === "string" ? body.started.slice(0, 40) : new Date().toISOString();
  const learnerTurns = history.filter((t) => t.role === "user" && !/^\[(START|SILENCE|WRAPUP)\]$|^\[EXPLAIN\]/.test(t.content)).length;
  if (learnerTurns < (context.length ? 1 : 2)) return json({ skipped: "too_short", learnerTurns });

  const targets = targetsFor(plan);
  const lines = (ts: Turn[]) => ts.map((t) => (t.role === "user" ? `LEARNER: ${t.content}` : t.content)).join("\n");
  const transcript = lines(history);

  // 1. Grade.
  let review: Review;
  try {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: 4000,
      system: [{ type: "text", text: reviewPrompt, cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: JSON.stringify({
            ...(context.length ? { earlier: lines(context) } : {}),
            ...(plan.kind === "workshop" ? { mode: "workshop" } : {}),
            ...(plan.forms.length ? { form_targets: plan.forms.flatMap((f) => f.words.map(({ word }) => ({ word, form: f.form }))) } : {}),
            transcript,
            targets: targets.map(({ id, kind, text }) => ({ id, kind, text })),
          }),
        },
      ],
      thinking: { type: "disabled" },
      output_config: { effort: "low", format: { type: "json_schema", schema: REVIEW_SCHEMA } },
    });
    if (msg.stop_reason !== "end_turn") return json({ error: `review stopped: ${msg.stop_reason}` }, 502);
    review = JSON.parse(msg.content.map((b) => (b.type === "text" ? b.text : "")).join("")) as Review;
  } catch (err) {
    const m = err instanceof Anthropic.APIError ? `${err.status ?? ""} ${err.message}` : (err as Error)?.message ?? "error";
    return json({ error: m.replace(/\s+/g, " ").slice(0, 300) }, 502);
  }

  const save = () =>
    saveReview(env.DB, review, {
      sessionId,
      plan,
      history,
      started,
      today,
      learnerTurns,
      model: typeof body.model === "string" ? body.model.slice(0, 20) : "",
      continued: context.length > 0,
    });
  // The grading is already paid for: a transient D1 error gets one retry (the writes are one batch, so a
  // failed attempt left nothing half-saved), and a lasting one is reported instead of a bare 500.
  try {
    return json(await save());
  } catch {
    await new Promise((r) => setTimeout(r, 500));
    try {
      return json(await save());
    } catch (err) {
      return json({ error: `save failed: ${((err as Error)?.message ?? "error").replace(/\s+/g, " ").slice(0, 300)}` }, 500);
    }
  }
}

function turns(raw: unknown, max: number): Turn[] {
  return Array.isArray(raw)
    ? (raw as Turn[])
        .filter((t) => t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string")
        .slice(-max)
        .map((t) => ({ role: t.role, content: t.content.slice(0, 2000) }))
    : [];
}

/** Apply a graded review: Leitner updates, item events, scene tier, and the session row. A continued
 *  review covers only the turns after an earlier save of the same session; the session row and the
 *  scene tier then count both parts, and the scene run isn't counted twice. */
export async function saveReview(
  db: D1Database,
  review: Review,
  s: {
    sessionId: string;
    plan: LessonPlan;
    history: Turn[];
    started: string;
    today: string;
    learnerTurns: number;
    model: string;
    continued?: boolean;
  },
) {
  const { sessionId, plan, started, today } = s;
  const prev = s.continued
    ? await db
        .prepare("SELECT turns, review_json, transcript_json FROM sessions WHERE id = ?1")
        .bind(sessionId)
        .first<{ turns: number; review_json: string; transcript_json: string }>()
    : null;
  const prevReview = prev ? (JSON.parse(prev.review_json) as Review) : null;
  const history = prev ? [...(JSON.parse(prev.transcript_json) as Turn[]), ...s.history] : s.history;
  const learnerTurns = (prev?.turns ?? 0) + s.learnerTurns;
  const scene = plan.kind === "workshop" ? null : getScene(plan.sceneId)!;
  const produceTargets = scene && scene.type !== "free" ? scene.produce : plan.words;
  const targets = targetsFor(plan);
  // 2. Schedule. Only outcomes for known targets count; recognize outcomes only for recognize targets.
  const byId = new Map(targets.map((t) => [t.id, t]));
  const graded = new Map<string, { target: Target; outcome: Outcome | null }>();
  for (const g of review.items ?? []) {
    const target = byId.get(g.id);
    if (!target) continue;
    const isRec = (RECOGNIZE_OUTCOMES as readonly string[]).includes(g.outcome);
    if (isRec !== (target.kind === "recognize")) continue;
    graded.set(g.id, { target, outcome: g.outcome });
  }
  // Scene words that never came up still enter the review pool.
  for (const t of targets) if (t.kind === "produce" && !t.review && !graded.has(t.id)) graded.set(t.id, { target: t, outcome: "not_used" });
  // Verb/adjective endings (CURRICULUM.md §5): only dictionary verbs/adjectives, only forms of their class.
  // Each (word, form) the grader lists counts toward that ending's item (or the word's own, if irregular), so
  // several words with て make one grade for て. A listed form that never came up doesn't enter the pool
  // (review: true), like a review word.
  const formGrades = new Map<string, Outcome[]>();
  for (const f of (review.forms ?? []).slice(0, 12)) {
    const id = formItemId(f.word, f.form);
    if (id) formGrades.set(id, [...(formGrades.get(id) ?? []), f.outcome]);
  }
  for (const [id, outcomes] of formGrades) {
    if (graded.has(id)) continue;
    graded.set(id, { target: formItemTarget(id), outcome: combineOutcomes(outcomes) });
  }
  // Words picked up along the way: dictionary words keep their dictionary id; others get 'w:<word>'.
  for (const w of (review.incidental ?? []).slice(0, 12)) {
    if (!w.word || targets.some((t) => t.text === w.word)) continue;
    const dict = entryOf(w.word, w.reading);
    const target: Target = dict
      ? { id: dict[0], kind: "produce", text: w.word, reading: dict[1], gloss: dict[2], hook: dict[3], review: false }
      : { id: `w:${w.word.slice(0, 40)}`, kind: "produce", text: w.word.slice(0, 40), reading: w.reading.slice(0, 40), gloss: w.gloss.slice(0, 80), hook: "", review: false };
    if (!graded.has(target.id)) graded.set(target.id, { target, outcome: w.outcome });
  }

  // Words you already track that came up on their own count too: every use, correction and question is
  // read off the transcript (familiarity.ts), not only the targets the grader looked at.
  const tracked = (
    await db.prepare("SELECT id, text, reading, gloss, hook, kind, familiarity FROM items WHERE kind IN ('produce', 'incidental', 'form')").all<{
      id: string;
      text: string;
      reading: string;
      gloss: string;
      hook: string;
      kind: string;
      familiarity: number | null;
    }>()
  ).results;
  const famOf = new Map(tracked.map((r) => [r.id, r.familiarity ?? undefined]));
  const wordList = [
    ...[...graded.values()]
      .filter((g) => g.target.kind === "produce" || g.target.kind === "form")
      .map((g) => ({ id: g.target.id, word: g.target.text, reading: g.target.reading, form: g.target.kind === "form", fam: famOf.get(g.target.id) })),
    ...tracked
      .filter((r) => !graded.has(r.id))
      .map((r) => ({ id: r.id, word: r.text, reading: r.reading, strict: true, form: r.kind === "form", fam: r.familiarity ?? undefined })),
  ];
  // Every ending on every dictionary word that may come up, so an ending counts whatever word it's on. Every
  // ending in the transcript or the corrections is looked for, tracked or not: using one right moves its
  // familiarity up, being corrected on it (the fix has it, your line didn't) moves it down, from the first time.
  const said = [...s.history.map((t) => t.content), ...(review.corrections ?? []).map((c) => c.correct)].join(" ");
  const table = formTable(normJa(said));
  const listed = new Set(wordList.map((w) => w.id));
  const endings = [...new Set(table.flatMap((e) => [e.id, ...e.also, ...e.implied]))].filter((id) => id && !listed.has(id));
  wordList.push(...endings.map((id) => ({ id, word: formText(id), reading: "", form: true, fam: undefined })));
  const usage = countUsage(s.history, wordList, review.corrections ?? [], review.offbase ?? [], table);
  let extra = 0;
  for (const r of tracked) {
    const u = usage.get(r.id);
    if (graded.has(r.id) || !u || extra >= 30) continue;
    extra++;
    graded.set(r.id, {
      target: r.kind === "form" ? formItemTarget(r.id) : { id: r.id, kind: "produce", text: r.text, reading: r.reading, gloss: r.gloss, hook: r.hook, review: true },
      outcome: null, // no grade: familiarity and box follow the counts alone
    });
  }

  for (const id of endings) {
    const u = usage.get(id);
    if (u && (u.uses || u.slips || u.asks || u.implied)) graded.set(id, { target: formItemTarget(id), outcome: null });
  }

  const ids = [...graded.keys()];
  const existing = new Map<string, ItemRow>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const rows = await db.prepare(
      `SELECT id, box, due, familiarity FROM items WHERE id IN (${chunk.map((_, j) => `?${j + 1}`).join(",")})`,
    )
      .bind(...chunk)
      .all<ItemRow>();
    for (const r of rows.results) existing.set(r.id, r);
  }

  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  const moves: Move[] = [];
  for (const [id, { target, outcome: graderOutcome }] of graded) {
    const row = existing.get(id) ?? null;
    const u = usage.get(id) ?? NO_USAGE;
    // The grader's outcome when there is one; otherwise what the counts say. A grader's not_used loses to
    // a use it missed (the transcript is the evidence).
    const outcome = (graderOutcome && graderOutcome !== "not_used" ? graderOutcome : outcomeFromUsage(u)) ?? graderOutcome;
    // A target that never came up: new scene words still enter the pool (box 1), known ones are left alone.
    if (!outcome || outcome === "not_used") {
      if (!row && target.kind === "produce" && !target.review) {
        stmts.push(
          db.prepare(
            "INSERT OR IGNORE INTO items (id, kind, text, reading, gloss, box, due, hook, hook_source, familiarity) VALUES (?1, 'produce', ?2, ?3, ?4, 1, ?5, ?6, ?7, ?8)",
          ).bind(id, target.text, target.reading, target.gloss, addDays(today, 1), target.hook, target.hook ? "starter" : "", startFamiliarity(entryOf(target.text, target.reading)?.[7])),
        );
      }
      continue;
    }
    const box = schedule(row, outcome, today);
    const fam = nextFamiliarity(row?.familiarity ?? (target.kind === "form" ? null : startFamiliarity(entryOf(target.text, target.reading)?.[7])), outcome, u);
    const hard = isHard(fam);
    const due = addDays(today, intervalDays(box, hard));
    const counter = COUNTER[outcome as Outcome];
    const kind = id.startsWith("w:") ? "incidental" : target.kind;
    stmts.push(
      db.prepare(
        `INSERT INTO items (id, kind, text, reading, gloss, box, hard, due, last_seen, hook, hook_source, seen, familiarity, uses, slips, asks, last_outcome, heard, missed${counter ? `, ${counter}` : ""})
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, ?12, ?13, ?14, ?15, ?16, ?17, ?18${counter ? ", 1" : ""})
         ON CONFLICT(id) DO UPDATE SET box = ?6, hard = ?7, due = ?8, last_seen = ?9, seen = seen + 1, familiarity = ?12,
           uses = uses + ?13, slips = slips + ?14, asks = asks + ?15, last_outcome = ?16, heard = heard + ?17, missed = missed + ?18${
             counter ? `, ${counter} = ${counter} + 1` : ""
           }`,
      ).bind(id, kind, target.text, target.reading, target.gloss, box, hard ? 1 : 0, due, today, target.hook, target.hook ? "starter" : "", fam, u.uses, u.slips, u.asks, outcome, u.heard, u.missed),
      db.prepare(
        `INSERT INTO item_events (item_id, session_id, event, box_before, box_after, created, familiarity_before, familiarity_after, detail)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
      ).bind(id, sessionId, graderOutcome && graderOutcome !== "not_used" ? outcome : `seen_${outcome}`, row?.box ?? null, box, now, row?.familiarity ?? null, fam, JSON.stringify(u)),
    );
    moves.push({ id, text: target.text, kind, outcome: outcome as Outcome, from: row?.box ?? null, to: box, hard, famFrom: row?.familiarity ?? null, famTo: fam, usage: u });
  }

  // 3. Scene tier (§7a): ≤1 significant correction and ≥80% of the scene's produce words used. Workshops
  // have no tier; the same count tells how many workshop words came up.
  const allCorrections = [...(prevReview?.corrections ?? []), ...(review.corrections ?? [])];
  const significant = allCorrections.filter((c) => c.kind === "significant").length;
  const USED = ["confident", "helped", "corrected_simple"];
  const prevOutcome = new Map((prevReview?.items ?? []).map((i) => [i.id, i.outcome as string]));
  // The transcript-corrected outcome (moves), not the grader's raw one: a use the grader missed still counts.
  const finalOutcome = new Map(moves.map((m) => [m.id, m.outcome as string]));
  const used = produceTargets.filter(
    (w) => USED.includes(finalOutcome.get(w.id) ?? "") || USED.includes(prevOutcome.get(w.id) ?? ""),
  ).length;
  // Saved as one review for the whole session: newer outcomes win, except a not_used one.
  const merged: Review = prevReview
    ? {
        items: [
          ...prevReview.items.filter((i) => !review.items.some((n) => n.id === i.id && n.outcome !== "not_used")),
          ...review.items.filter((n) => n.outcome !== "not_used" || !prevOutcome.has(n.id)),
        ],
        forms: [...(prevReview.forms ?? []), ...(review.forms ?? [])],
        incidental: [...(prevReview.incidental ?? []), ...(review.incidental ?? [])],
        corrections: allCorrections,
        summary_en: review.summary_en,
        remember: review.remember,
      }
    : review;
  const tierPassed = scene !== null && significant <= 1 && used >= Math.ceil(produceTargets.length * 0.8);
  if (scene) {
    stmts.push(
      db.prepare(
        `INSERT INTO scene_progress (scene_id, tier_reached, runs, last_run) VALUES (?1, ?2, 1, ?3)
         ON CONFLICT(scene_id) DO UPDATE SET runs = runs + ?4, last_run = ?3, tier_reached = MAX(tier_reached, ?2)`,
      ).bind(scene.id, tierPassed ? plan.tier : 0, today, prev ? 0 : 1),
    );
  }
  stmts.push(
    db.prepare(
      `INSERT OR REPLACE INTO sessions (id, started, ended, scene_id, tier, twist, model, turns, tier_passed, summary_en, plan_json, review_json, transcript_json)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
    ).bind(
      sessionId,
      started,
      now,
      scene?.id ?? WORKSHOP,
      plan.tier,
      plan.twist,
      s.model,
      learnerTurns,
      tierPassed ? 1 : 0,
      (review.summary_en ?? "").slice(0, 1000),
      JSON.stringify(plan),
      JSON.stringify(merged),
      JSON.stringify(history),
    ),
  );
  await db.batch(stmts);

  return {
    kind: plan.kind,
    sceneId: scene?.id ?? WORKSHOP,
    tier: plan.tier,
    tierPassed,
    produceUsed: used,
    produceTotal: produceTargets.length,
    summary_en: review.summary_en,
    remember: review.remember ?? [],
    corrections: review.corrections ?? [],
    moves,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
