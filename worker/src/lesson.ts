// Lesson plans: which scene, tier, twist and review words a session uses (CURRICULUM.md §4, §5, §7), or a word
// workshop (§3b), and the Lesson block that goes into the system prompt after the fixed rules (§8).

import curriculum from "../../curriculum/scenes.json";
import tiersPrompt from "../../prompts/tiers.md";
import kanjiData from "../../app/src/data/kanji.json";
import { FORM_INFO, VOCAB, classOf, entryOf, formItemId, formLabel, formTarget, formsFor, isVerb, parseFormId, pickForms, type FormKey, type FormTarget } from "./forms";

export interface Scene {
  id: string;
  order: number;
  type: string; // scene | chat | free
  /** free chats: no roleplay, the learner talks as themselves */
  real?: boolean;
  stage: number;
  title: string;
  title_en: string;
  place: string;
  partner: { role: string; gender?: string; persona: string };
  goal_en: string;
  patterns: string[];
  produce: { id: string; word: string; reading: string; gloss: string; hook: string }[];
  recognize: string[];
  opening: string;
  flow: string[];
  twists: string[];
  smalltalk: string[];
  reviews_from: string[];
}
interface Pattern {
  frame: string;
  en: string;
  example: string;
  stage: number;
  rung?: number;
}

export const SCENES = curriculum.scenes as Scene[];
export const PATTERNS = curriculum.patterns as Record<string, Pattern>;
const sceneById = new Map(SCENES.map((s) => [s.id, s]));
export const getScene = (id: string) => sceneById.get(id);
/** sceneId of a word workshop: there's no scene, the teacher leads (CURRICULUM.md §3b). */
export const WORKSHOP = "workshop";

/** "## 0" … "## 3" sections of prompts/tiers.md. */
const TIER_TEXT: Record<number, string> = {};
for (const part of tiersPrompt.split(/^## /m).slice(1)) {
  const nl = part.indexOf("\n");
  TIER_TEXT[Number(part.slice(0, nl).trim())] = part.slice(nl + 1).trim();
}

/** 0 = first steps (yes/no only): never picked automatically, only when asked for (prompts/tiers.md). */
export type Tier = 0 | 1 | 2 | 3;
export interface PlanItem {
  id: string;
  word: string;
  reading: string;
  gloss: string;
  hook: string;
  /** workshop words: why it was picked */
  why?: string;
}
export interface LessonPlan {
  kind: "scene" | "workshop";
  sceneId: string; // WORKSHOP for workshops
  tier: Tier;
  twist: number; // index into scene.twists, -1 = none
  warmup: PlanItem[];
  cameos: PlanItem[];
  /** verb/adjective endings to draw out, each with the words to use it on (CURRICULUM.md §3a) */
  forms: FormTarget[];
  /** workshop words (3–5), or a free chat's review words (up to 6) */
  words: PlanItem[];
  reason: string; // why the picker chose this, shown in the app
}

// ---------- validation of a plan sent back by the app with each turn ----------
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
function parseItems(raw: unknown, max = 6): PlanItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, max)
    .map((i) => ({
      id: clip(i?.id, 80),
      word: clip(i?.word, 40),
      reading: clip(i?.reading, 40),
      gloss: clip(i?.gloss, 80),
      hook: clip(i?.hook, 200),
      ...(i?.why ? { why: clip(i.why, 80) } : {}),
    }))
    .filter((i) => i.word);
}
/** Form targets, rebuilt from the dictionary. A plan saved before endings were tracked on their own
 *  ({word, form}, id 'f:<word>#<form>') still parses: its word is the one to use the ending on. */
function parseForms(raw: unknown): FormTarget[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 4)
    .map((f) => {
      if (typeof f?.form !== "string") return null;
      const words = (Array.isArray(f.words) ? f.words : [f])
        .slice(0, 3)
        .filter((w: unknown) => typeof (w as { word?: unknown })?.word === "string")
        .map((w: { word: string; reading?: unknown }) => ({ word: w.word.slice(0, 40), reading: typeof w.reading === "string" ? w.reading.slice(0, 40) : "" }));
      // Old shape: the word's own item if that form is irregular, else the ending's.
      const id = !Array.isArray(f.words)
        ? formItemId(words[0]?.word ?? "", f.form, words[0]?.reading)
        : typeof f.id === "string" && parseFormId(f.id)?.form === f.form
          ? f.id
          : `f:${f.form}`;
      return id ? formTarget(id, words) : null;
    })
    .filter((f): f is FormTarget => f !== null);
}
export function parsePlan(raw: unknown): LessonPlan | null {
  const r = raw as Partial<LessonPlan> | null;
  if (!r) return null;
  if (r.kind === "workshop" || r.sceneId === WORKSHOP) {
    const words = parseItems(r.words, 5);
    if (!words.length) return null;
    return { kind: "workshop", sceneId: WORKSHOP, tier: 2, twist: -1, warmup: [], cameos: [], forms: parseForms(r.forms), words, reason: clip(r.reason, 200) };
  }
  const scene = typeof r.sceneId === "string" ? getScene(r.sceneId) : undefined;
  if (!scene) return null;
  const tier = ([0, 1, 2, 3] as const).find((t) => t === r.tier) ?? 2;
  const twist = Number.isInteger(r.twist) && r.twist! >= 0 && r.twist! < scene.twists.length ? r.twist! : -1;
  return {
    kind: "scene",
    sceneId: scene.id,
    tier,
    twist,
    warmup: parseItems(r.warmup),
    cameos: parseItems(r.cameos),
    forms: parseForms(r.forms),
    words: scene.type === "free" ? parseItems(r.words, FREE_WORDS) : [],
    reason: clip(r.reason, 200),
  };
}

// ---------- the Lesson block ----------
const fmtItem = (i: PlanItem) =>
  `${i.word}${i.reading && i.reading !== i.word ? ` (${i.reading})` : ""} = ${i.gloss}${i.hook ? `; memory hook: ${i.hook}` : ""}`;

function formLines(forms: FormTarget[]): string[] {
  if (!forms.length) return [];
  return [
    "",
    "Verb/adjective endings to draw out (ask questions whose natural answer needs the ending; over the session, give the learner a chance to use it with each word listed, as the scene allows; never name the form or turn it into a drill):",
    ...forms.map((f) =>
      parseFormId(f.id)?.wordId
        ? `- ${f.words[0].word}, irregular: ${formLabel(f.form, f.words[0].word, f.words[0].reading)}`
        : `- ${formLabel(f.form)}, with: ${f.words.map((w) => w.word).join(", ")}`,
    ),
  ];
}

export function lessonBlock(plan: LessonPlan): string {
  if (plan.kind === "workshop") return workshopBlock(plan);
  const s = getScene(plan.sceneId)!;
  if (s.type === "free") return freeBlock(plan, s);
  const lines = [
    "## Lesson",
    `Scene: ${s.title} (${s.title_en}). Place: ${s.place}.`,
    `Partner: ${s.partner.role}. ${s.partner.persona}`,
    `Learner's goal: ${s.goal_en}`,
  ];
  if (s.type === "chat") {
    lines.push(
      "This is a conversation with a person, not a transaction. The partner shares things about themselves too and asks follow-ups (どうして, どんな), so it feels like a chat, not an interview.",
    );
  }
  lines.push(`Flow: ${s.flow.join(" → ")}`, `Opening line (adapt freely): ${s.opening}`, "", TIER_TEXT[plan.tier] ?? "");
  if (plan.tier === 3 && plan.twist >= 0) lines.push(`Twist: ${s.twists[plan.twist]}`);
  if (plan.tier >= 2 && s.smalltalk.length) lines.push(`Small-talk questions to choose from: ${s.smalltalk.join(" / ")}`);
  lines.push("", "Patterns to draw out (the learner should get to use these):", ...patternLines(s));
  lines.push("", "Produce words (the learner should say these):", ...s.produce.map((w) => `- ${fmtItem({ ...w, hook: "" })}`));
  lines.push("", "Recognize phrases (the partner says these; the learner only needs to understand):", ...s.recognize.map((r) => `- ${r}`));
  lines.push(...formLines(plan.forms));
  if (plan.warmup.length) lines.push("", "Review words (picked because they fit this scene; the learner says each one, or hears the partner use it and has to understand it):", ...plan.warmup.map((w) => `- ${fmtItem(w)}`));
  if (plan.cameos.length) lines.push("", "Cameo words (review; only if natural):", ...plan.cameos.map((w) => `- ${fmtItem({ ...w, hook: "" })}`));
  return lines.join("\n");
}

function patternLines(s: Scene): string[] {
  const out: string[] = [];
  for (const id of s.patterns) {
    const p = PATTERNS[id];
    if (p) out.push(`- ${p.frame}: ${p.en}. e.g. ${p.example}${p.rung ? ` (sentence-building step ${p.rung})` : ""}`);
  }
  return out;
}

/** A free chat: no task, no fixed words; the words are the learner's review pile (CURRICULUM.md §3c). */
function freeBlock(plan: LessonPlan, s: Scene): string {
  const lines = ["## Lesson", `${s.title}: ${s.title_en}.`];
  if (s.real) {
    lines.push(
      "No roleplay and no invented setting: the learner is talking as themselves about their real life. The partner is a friendly conversation partner with no made-up backstory: it reacts, shares opinions and what it knows about Japan, and asks follow-ups, but doesn't invent a personal life for itself, and never invents facts about the learner (ask instead).",
      `Partner: ${s.partner.persona}`,
    );
  } else {
    lines.push(
      `Place: ${s.place}.`,
      `Partner: ${s.partner.role}. ${s.partner.persona}`,
      "The partner shares things about their own life too, so it feels like a chat, not an interview.",
    );
  }
  lines.push(
    `What the learner was told: ${s.goal_en}`,
    "This is a free conversation, not a task: there's nothing to buy or finish. Follow the learner's lead; when they bring something up, go with it, and when a topic runs dry, move to a new one.",
    `Topic ideas (use any, or none): ${s.flow.join(" / ")}`,
    `Opening line (adapt freely): ${s.opening}`,
    "Ending: after about ten to twelve learner turns, once the words below have had their chance, the partner wraps up naturally and says goodbye; end that reply as for [WRAPUP].",
    "",
    TIER_TEXT[plan.tier] ?? "",
  );
  const patterns = patternLines(s);
  if (patterns.length) lines.push("", "Patterns to draw out if the conversation allows:", ...patterns);
  if (plan.words.length)
    lines.push(
      "",
      "Words to reinforce (review words the learner is working on): steer topics so the learner has a natural reason to say each one. Never name the words or quiz them. If the learner reaches for one and can't find it, the partner rephrases first; then the teacher may hint, with the memory hook in English if one is listed:",
      ...plan.words.map((w) => `- ${fmtItem(w)}`),
    );
  if (s.recognize.length) lines.push("", "Phrases the partner might say (the learner only needs to understand):", ...s.recognize.map((r) => `- ${r}`));
  lines.push(...formLines(plan.forms));
  return lines.join("\n");
}

// ---------- kanji pieces for workshops ("Pieces" activity, from the app's KANJIDIC2/KRADFILE/KanjiVG subset) ----------
type TreeNode = string | [string, ...TreeNode[]];
interface KanjiEntry {
  m: string[];
  c?: string[];
  t?: TreeNode[];
}
const KANJI = kanjiData as unknown as {
  kanji: Record<string, KanjiEntry>;
  parts: Record<string, { g: string; m: string }>;
  glyphs?: Record<string, string>;
};
const partMeaning = new Map<string, string>();
for (const p of Object.values(KANJI.parts)) partMeaning.set(p.g, p.m);
for (const [g, m] of Object.entries(KANJI.glyphs ?? {})) partMeaning.set(g, m);

/** 休 (rest) = 亻 person + 木 tree. Empty when the kanji has no useful split. */
export function kanjiPieces(word: string): string[] {
  const out: string[] = [];
  for (const ch of new Set([...word].filter((c) => /\p{Script=Han}/u.test(c)))) {
    const k = KANJI.kanji[ch];
    if (!k) continue;
    const pieces = (k.t?.map((n) => (Array.isArray(n) ? n[0] : n)) ?? k.c ?? []).filter((p) => p !== ch);
    if (pieces.length < 2 || pieces.length > 4) continue;
    const named = pieces.map((p) => `${p} ${(KANJI.kanji[p]?.m[0] ?? partMeaning.get(p) ?? "").split(";")[0]}`.trim());
    out.push(`${ch} (${k.m[0]}) = ${named.join(" + ")}`);
  }
  return out;
}

const LADDER: FormKey[] = ["masu", "mashita", "te", "teiru", "tai", "ta", "takotogaaru", "tara"];

function workshopBlock(plan: LessonPlan): string {
  const lines = ["## Workshop", "Today's words:"];
  for (const w of plan.words) {
    lines.push(`- ${w.word}${w.reading && w.reading !== w.word ? ` (${w.reading})` : ""} = ${w.gloss}${w.why ? ` [${w.why}]` : ""}`);
    lines.push(`  Memory hook: ${w.hook || "none yet (make one together)"}`);
    const pieces = kanjiPieces(w.word);
    if (pieces.length) lines.push(`  Kanji pieces: ${pieces.join("; ")}`);
    const cls = classOf(w.word, w.reading);
    if (formsFor(cls).length)
      lines.push(`  ${isVerb(cls) ? "Verb" : "Adjective"}: good for the form ladder (${(isVerb(cls) ? LADDER : formsFor(cls)).map((f) => FORM_INFO[f].short).join(", ")}).`);
  }
  lines.push(...formLines(plan.forms));
  return lines.join("\n");
}

// ---------- the picker ----------
const INTERVAL_DAYS = [0, 1, 2, 4, 7, 14, 30];
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function intervalDays(box: number, hard: boolean): number {
  const days = INTERVAL_DAYS[Math.max(0, Math.min(6, box))];
  return hard ? Math.ceil(days / 2) : days;
}
export const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

interface ProgressRow {
  scene_id: string;
  tier_reached: number;
  runs: number;
  last_run: string | null;
}
interface ItemRow {
  id: string;
  text: string;
  reading: string;
  gloss: string;
  hook: string;
  due: string;
  hard: number;
}
const toItem = (r: ItemRow): PlanItem => ({ id: r.id, word: r.text, reading: r.reading, gloss: r.gloss, hook: r.hook });

/** Default tier for a scene never run before: stage-1 scenes double as placement (§7a), so they start at 2. */
const firstTier = (s: Scene): Tier => (s.stage <= 1 ? 2 : 1);

/** Outcomes that mean the learner didn't have the word. */
export const FAIL_EVENTS = ["corrected_significant", "failed_repeat", "asked", "misunderstood"];
const HARD_PILE = 8; // more hard words than this → a workshop moves up (§7)
const WORKSHOP_SIZE = 4;
const FREE_WORDS = 6;
const FIT_CANDIDATES = 15;

/** Picks the review words that would come up naturally in a scene: candidate ids, best first, at most 3. */
export type FitPicker = (scene: Scene, candidates: PlanItem[]) => Promise<string[]>;

/** The scene's Japanese text, for sceneFit (flow is English notes). */
const sceneText = (s: Scene) => [s.place, s.partner.persona, s.opening, ...s.recognize, ...s.twists, ...s.smalltalk].join(" ");

/**
 * Fallback fit check: a word fits when it (or, for a verb or adjective, its stem) appears in the scene's text,
 * or it's a target word of a scene this one reviews from. Keeps the candidates' order (most urgent first).
 */
export function sceneFit(scene: Scene, candidates: PlanItem[]): string[] {
  const text = sceneText(scene);
  const related = new Set(scene.reviews_from.flatMap((id) => getScene(id)?.produce.map((w) => w.id) ?? []));
  return candidates
    .filter((c) => {
      if (related.has(c.id)) return true;
      if (!/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(c.word)) return false;
      if (text.includes(c.word)) return true;
      const stem = classOf(c.word, c.reading) ? c.word.slice(0, -1) : "";
      return /\p{Script=Han}/u.test(stem) && text.includes(stem);
    })
    .map((c) => c.id)
    .slice(0, 3);
}

export async function pickLesson(
  db: D1Database,
  opts: { sceneId?: string; tier?: number; today: string; exclude?: string; fit?: FitPicker },
): Promise<LessonPlan> {
  const progress = new Map(
    (await db.prepare("SELECT scene_id, tier_reached, runs, last_run FROM scene_progress").all<ProgressRow>()).results.map((r) => [
      r.scene_id,
      r,
    ]),
  );
  const recentRows = (
    await db.prepare("SELECT id, scene_id FROM sessions ORDER BY ended DESC LIMIT 3").all<{ id: string; scene_id: string }>()
  ).results;
  const recent = recentRows.map((r) => ({ id: r.scene_id, type: r.scene_id === WORKSHOP ? "workshop" : getScene(r.scene_id)?.type }));

  // ---- workshop? (asked for, or §7's rules: big hard pile, a word failed twice running, or ~1 in 4) ----
  if (opts.sceneId === WORKSHOP) {
    const w = await workshopPlan(db, opts.today, "Your choice.");
    if (w) return w;
  } else if (!opts.sceneId && opts.exclude !== WORKSHOP && recent[0] && recent[0].type !== "workshop") {
    const hardCount = (await db.prepare("SELECT COUNT(*) AS n FROM items WHERE hard = 1 AND kind != 'form'").first<{ n: number }>())?.n ?? 0;
    const repeated = recentRows.length >= 2 ? await failedTwice(db, recentRows[0].id, recentRows[1].id) : [];
    const total = (await db.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>())?.n ?? 0;
    const reason =
      hardCount > HARD_PILE
        ? `Word workshop: ${hardCount} words are marked hard.`
        : repeated.length
          ? `Word workshop: ${repeated.slice(0, 2).join("、")} tripped you up two sessions running.`
          : total >= 3 && recent.length >= 3 && recent.every((r) => r.type !== "workshop")
            ? "Word workshop (about one session in four)."
            : "";
    if (reason) {
      const w = await workshopPlan(db, opts.today, reason, repeated);
      if (w) return w;
    }
  }

  let scene: Scene | undefined;
  let tier: Tier | undefined;
  let reason = "";
  const requested = opts.sceneId ? getScene(opts.sceneId) : undefined;
  if (requested) {
    scene = requested;
    reason = "Your choice.";
  } else {
    const candidates = SCENES.filter((s) => s.id !== opts.exclude);
    const unrun = candidates.filter((s) => !progress.get(s.id)?.runs);
    // The stage you're on = the lowest stage that still has unrun roleplay scenes.
    const stage = Math.min(...unrun.filter((s) => s.type === "scene").map((s) => s.stage), 9);
    const lastScene = recent.find((r) => r.type !== "workshop");
    const lastWasNew = lastScene && progress.get(lastScene.id)?.runs === 1;
    // Replay: run before, not yet tier 3, not run today.
    const replay = candidates
      .filter((s) => {
        const p = progress.get(s.id);
        return s.type !== "free" && p?.runs && p.tier_reached < 3 && p.last_run !== opts.today;
      })
      .sort((a, b) => (progress.get(a.id)!.last_run ?? "").localeCompare(progress.get(b.id)!.last_run ?? ""))[0];
    // Small talk is woven in: a chat when the last two sessions were both roleplay scenes.
    const chatDue = recent.length >= 2 && recent.slice(0, 2).every((s) => s.type === "scene");
    const nextChat = unrun.find((s) => s.type === "chat" && s.stage <= Math.max(stage, 1));
    // Lowest stage first, so scenes added later to an earlier stage aren't queued behind stage 4.
    const nextScene = unrun.find((s) => s.type === "scene" && s.stage === stage);
    const leastRecent = (type: string) =>
      candidates
        .filter((s) => s.type === type && progress.get(s.id)?.last_run !== opts.today)
        .sort((a, b) => (progress.get(a.id)?.last_run ?? "").localeCompare(progress.get(b.id)?.last_run ?? ""))[0];
    // Structured chats: the next new one, or once those are used up, the one run longest ago, so they rotate.
    const slotChat = nextChat ?? leastRecent("chat");
    // Free chats (§3c): never-run ones first, then the one run longest ago. Chat slots alternate between
    // structured and free chats.
    const nextFree = leastRecent("free");
    let lastChatType: string | undefined;
    if (chatDue && slotChat && nextFree) {
      const rows = (await db.prepare("SELECT scene_id FROM sessions ORDER BY ended DESC LIMIT 30").all<{ scene_id: string }>()).results;
      lastChatType = rows.map((r) => getScene(r.scene_id)?.type).find((t) => t === "chat" || t === "free");
    }
    if (lastWasNew && replay) {
      scene = replay;
      reason = `Replay (last run ${progress.get(replay.id)!.last_run}).`;
    } else if (chatDue && nextFree && (!slotChat || lastChatType === "chat")) {
      scene = nextFree;
      reason = "Free chat with your review words (the last two were roleplay scenes).";
    } else if (chatDue && slotChat) {
      scene = slotChat;
      reason = slotChat === nextChat ? "Small-talk session (the last two were roleplay scenes)." : `Small-talk session, again (last run ${progress.get(slotChat.id)!.last_run}).`;
    } else if (nextScene ?? nextChat) {
      scene = (nextScene ?? nextChat)!;
      reason = progress.size ? "Next new scene." : "First session: placement at tier 2.";
    } else {
      scene = replay ?? candidates[0];
      reason = "Review.";
    }
  }
  const p = progress.get(scene.id);
  tier = ([0, 1, 2, 3] as const).find((t) => t === opts.tier) ?? (p?.runs ? (Math.min(3, Math.max(1, p.tier_reached + 1)) as Tier) : firstTier(scene));
  const twist = tier === 3 && scene.twists.length ? Math.floor(Math.random() * scene.twists.length) : -1;
  if (scene.type === "free") {
    const words = await freeWords(db, opts.today);
    const forms = await pickForms(db, opts.today, words, tier <= 1 ? 1 : 2);
    return { kind: "scene", sceneId: scene.id, tier, twist: -1, warmup: [], cameos: [], forms, words, reason };
  }

  // Review words: 2–3 of the words you're working on (due or hard, not already this scene's targets) that fit
  // the scene naturally. opts.fit (a model call) judges the fit; without it, or if it fails, sceneFit's text match.
  const own = new Set(scene.produce.map((w) => w.id));
  const candidates = (
    await db
      .prepare(
        "SELECT id, text, reading, gloss, hook, due, hard FROM items WHERE kind IN ('produce', 'incidental') AND (due <= ?1 OR hard = 1) ORDER BY hard DESC, familiarity ASC, due ASC LIMIT 25",
      )
      .bind(opts.today)
      .all<ItemRow>()
  ).results
    .filter((r) => !own.has(r.id))
    .slice(0, FIT_CANDIDATES)
    .map(toItem);
  let review: PlanItem[] = [];
  if (candidates.length) {
    let ids: string[] | null = null;
    if (opts.fit) ids = await opts.fit(scene, candidates).catch(() => null);
    ids ??= sceneFit(scene, candidates);
    review = [...new Set(ids)].flatMap((id) => candidates.filter((c) => c.id === id)).slice(0, 3);
  }
  // Forms: weak/due ones first, then a new form of one of this scene's verbs or adjectives.
  const forms = await pickForms(db, opts.today, scene.produce, tier <= 1 ? 1 : 2);
  return {
    kind: "scene",
    sceneId: scene.id,
    tier,
    twist,
    warmup: review,
    cameos: [],
    forms,
    words: [],
    reason,
  };
}

/** Whether a word is a verb or adjective (has forms to practice). */
const isConj = (i: { word: string; reading: string }) => Boolean(classOf(i.word, i.reading));

/**
 * Up to n items, in order, after `start`, keeping verbs/adjectives and other words to about half each; if one
 * kind runs out, the other fills the rest.
 */
export function mixKinds<T extends { word: string; reading: string }>(start: T[], items: T[], n: number): T[] {
  const out = [...start];
  const half = Math.ceil(n / 2);
  const count = (conj: boolean) => out.filter((t) => isConj(t) === conj).length;
  for (const t of items) if (out.length < n && !out.includes(t) && count(isConj(t)) < half) out.push(t);
  for (const t of items) if (out.length < n && !out.includes(t)) out.push(t);
  return out;
}

/** The most useful dictionary words not met yet, verbs/adjectives and other words alternating. */
function usefulNew(tracked: Set<string>): PlanItem[] {
  const conj: PlanItem[] = [];
  const other: PlanItem[] = [];
  for (const [word, e] of Object.entries(VOCAB)) {
    if (e[5] !== 1 || tracked.has(e[0])) continue;
    const list = e[4] ? conj : other;
    if (list.length < 12) list.push({ id: e[0], word, reading: e[1], gloss: e[2].split(";")[0], hook: e[3] });
  }
  return conj.flatMap((c, i) => [c, ...(other[i] ? [other[i]] : [])]).concat(other.slice(conj.length));
}

/**
 * A free chat's words (§3c): the review pile, hard first, then due, then least familiar, about half verbs and
 * adjectives and half other words. A learner with little to review gets the most useful words they haven't
 * met yet.
 */
async function freeWords(db: D1Database, today: string): Promise<PlanItem[]> {
  const rows = (
    await db
      .prepare(
        `SELECT id, text, reading, gloss, hook, due, hard FROM items WHERE kind IN ('produce', 'incidental')
         ORDER BY hard DESC, (due <= ?1) DESC, familiarity ASC, due ASC LIMIT 24`,
      )
      .bind(today)
      .all<ItemRow>()
  ).results;
  const words = mixKinds([], rows.map(toItem), FREE_WORDS);
  if (words.length >= 4) return words;
  const tracked = new Set(
    (await db.prepare("SELECT id FROM items WHERE kind != 'form'").all<{ id: string }>()).results.map((r) => r.id),
  );
  return mixKinds(words, usefulNew(tracked), 4);
}

/** Words that came out badly in both of the last two sessions. */
async function failedTwice(db: D1Database, a: string, b: string): Promise<string[]> {
  const rows = (
    await db
      .prepare(
        `SELECT e.item_id AS id, i.text AS text FROM item_events e JOIN items i ON i.id = e.item_id
         WHERE e.session_id IN (?1, ?2) AND e.event IN (${FAIL_EVENTS.map((e) => `'${e}'`).join(",")}) AND i.kind != 'form'
         GROUP BY e.item_id HAVING COUNT(DISTINCT e.session_id) = 2`,
      )
      .bind(a, b)
      .all<{ id: string; text: string }>()
  ).results;
  return rows.map((r) => r.text);
}

/**
 * Workshop words (§3b): hard words first (ones that failed twice running before the rest), then words from
 * the next scenes you haven't run, then the most useful words not met yet; the new ones keep verbs/adjectives
 * and other words to about half each.
 * Null when there aren't at least 3 words to work on.
 */
async function workshopPlan(db: D1Database, today: string, reason: string, repeated: string[] = []): Promise<LessonPlan | null> {
  const words: PlanItem[] = [];
  const have = new Set<string>();
  const add = (i: PlanItem) => {
    if (words.length >= WORKSHOP_SIZE || have.has(i.id) || have.has(i.word)) return;
    have.add(i.id);
    have.add(i.word);
    words.push(i);
  };
  const hard = (
    await db
      .prepare(
        "SELECT id, text, reading, gloss, hook, due, hard FROM items WHERE hard = 1 AND kind IN ('produce', 'incidental') ORDER BY familiarity ASC, due ASC LIMIT 12",
      )
      .all<ItemRow>()
  ).results;
  hard.sort((x, y) => Number(repeated.includes(y.text)) - Number(repeated.includes(x.text)));
  for (const r of hard.slice(0, 3)) add({ ...toItem(r), why: repeated.includes(r.text) ? "missed two sessions running" : "marked hard" });

  // Not met yet: anything without an item row.
  const tracked = new Set(
    (await db.prepare("SELECT id FROM items WHERE kind != 'form'").all<{ id: string }>()).results.map((r) => r.id),
  );
  const progress = new Set(
    (await db.prepare("SELECT scene_id FROM scene_progress WHERE runs > 0").all<{ scene_id: string }>()).results.map((r) => r.scene_id),
  );
  const candidates: PlanItem[] = [];
  const seen = new Set(have);
  const fresh = (i: PlanItem) => {
    if (tracked.has(i.id) || seen.has(i.id) || seen.has(i.word)) return;
    seen.add(i.id).add(i.word);
    candidates.push(i);
  };
  for (const s of SCENES.filter((s) => !progress.has(s.id) && s.type !== "free").slice(0, 4)) {
    for (const w of s.produce) {
      const e = entryOf(w.word, w.reading);
      if (e) fresh({ id: e[0], word: w.word, reading: e[1], gloss: e[2].split(";")[0], hook: e[3], why: `coming up in ${s.title}` });
    }
  }
  for (const i of usefulNew(tracked)) fresh({ ...i, why: "useful word" });
  for (const i of mixKinds(words, candidates, WORKSHOP_SIZE).slice(words.length)) add(i);
  if (words.length < 3) return null;
  const forms = await pickForms(db, today, words, 2);
  return { kind: "workshop", sceneId: WORKSHOP, tier: 2, twist: -1, warmup: [], cameos: [], forms, words, reason };
}
