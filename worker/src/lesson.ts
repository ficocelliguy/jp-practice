// Lesson plans: which scene, tier, twist and review words a session uses (CURRICULUM.md §4, §5, §7), and the
// Lesson block that goes into the system prompt after the fixed rules (§8).

import curriculum from "../../curriculum/scenes.json";
import tiersPrompt from "../../prompts/tiers.md";

export interface Scene {
  id: string;
  order: number;
  type: string; // scene | chat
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

/** "## 1" … "## 3" sections of prompts/tiers.md. */
const TIER_TEXT: Record<number, string> = {};
for (const part of tiersPrompt.split(/^## /m).slice(1)) {
  const nl = part.indexOf("\n");
  TIER_TEXT[Number(part.slice(0, nl).trim())] = part.slice(nl + 1).trim();
}

export type Tier = 1 | 2 | 3;
export interface PlanItem {
  id: string;
  word: string;
  reading: string;
  gloss: string;
  hook: string;
}
export interface LessonPlan {
  sceneId: string;
  tier: Tier;
  twist: number; // index into scene.twists, -1 = none
  warmup: PlanItem[];
  cameos: PlanItem[];
  reason: string; // why the picker chose this, shown in the app
}

// ---------- validation of a plan sent back by the app with each turn ----------
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
function parseItems(raw: unknown): PlanItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 6).map((i) => ({
    id: clip(i?.id, 80),
    word: clip(i?.word, 40),
    reading: clip(i?.reading, 40),
    gloss: clip(i?.gloss, 80),
    hook: clip(i?.hook, 200),
  })).filter((i) => i.word);
}
export function parsePlan(raw: unknown): LessonPlan | null {
  const r = raw as Partial<LessonPlan> | null;
  const scene = r && typeof r.sceneId === "string" ? getScene(r.sceneId) : undefined;
  if (!r || !scene) return null;
  const tier = ([1, 2, 3] as const).find((t) => t === r.tier) ?? 2;
  const twist = Number.isInteger(r.twist) && r.twist! >= 0 && r.twist! < scene.twists.length ? r.twist! : -1;
  return { sceneId: scene.id, tier, twist, warmup: parseItems(r.warmup), cameos: parseItems(r.cameos), reason: clip(r.reason, 200) };
}

// ---------- the Lesson block ----------
const fmtItem = (i: PlanItem) =>
  `${i.word}${i.reading && i.reading !== i.word ? ` (${i.reading})` : ""} = ${i.gloss}${i.hook ? `; memory hook: ${i.hook}` : ""}`;

export function lessonBlock(plan: LessonPlan): string {
  const s = getScene(plan.sceneId)!;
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
  lines.push("", "Patterns to draw out (the learner should get to use these):");
  for (const id of s.patterns) {
    const p = PATTERNS[id];
    if (p) lines.push(`- ${p.frame}: ${p.en}. e.g. ${p.example}${p.rung ? ` (sentence-building step ${p.rung})` : ""}`);
  }
  lines.push("", "Produce words (the learner should say these):", ...s.produce.map((w) => `- ${fmtItem({ ...w, hook: "" })}`));
  lines.push("", "Recognize phrases (the partner says these; the learner only needs to understand):", ...s.recognize.map((r) => `- ${r}`));
  if (plan.warmup.length) lines.push("", "Warm-up words (review; bring these back first):", ...plan.warmup.map((w) => `- ${fmtItem(w)}`));
  if (plan.cameos.length) lines.push("", "Cameo words (review; only if natural):", ...plan.cameos.map((w) => `- ${fmtItem({ ...w, hook: "" })}`));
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

/** Default tier for a scene never run before: stage-1 scenes double as placement (§7a), so they start at 2. */
const firstTier = (s: Scene): Tier => (s.stage <= 1 ? 2 : 1);

export async function pickLesson(
  db: D1Database,
  opts: { sceneId?: string; tier?: number; today: string; exclude?: string },
): Promise<LessonPlan> {
  const progress = new Map(
    (await db.prepare("SELECT scene_id, tier_reached, runs, last_run FROM scene_progress").all<ProgressRow>()).results.map((r) => [
      r.scene_id,
      r,
    ]),
  );
  const recent = (
    await db.prepare("SELECT scene_id FROM sessions ORDER BY ended DESC LIMIT 3").all<{ scene_id: string }>()
  ).results.map((r) => getScene(r.scene_id));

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
    const lastWasNew = recent[0] && progress.get(recent[0].id)?.runs === 1;
    // Replay: run before, not yet tier 3, not run today.
    const replay = candidates
      .filter((s) => {
        const p = progress.get(s.id);
        return p?.runs && p.tier_reached < 3 && p.last_run !== opts.today;
      })
      .sort((a, b) => (progress.get(a.id)!.last_run ?? "").localeCompare(progress.get(b.id)!.last_run ?? ""))[0];
    // Small talk is woven in: a chat when the last two sessions were both roleplay scenes.
    const chatDue = recent.length >= 2 && recent.slice(0, 2).every((s) => s?.type === "scene");
    const nextChat = unrun.find((s) => s.type === "chat" && s.stage <= Math.max(stage, 1));
    const nextScene = unrun.find((s) => s.type === "scene");
    if (lastWasNew && replay) {
      scene = replay;
      reason = `Replay (last run ${progress.get(replay.id)!.last_run}).`;
    } else if (chatDue && nextChat) {
      scene = nextChat;
      reason = "Small-talk session (the last two were roleplay scenes).";
    } else if (nextScene ?? nextChat) {
      scene = (nextScene ?? nextChat)!;
      reason = progress.size ? "Next new scene." : "First session: placement at tier 2.";
    } else {
      scene = replay ?? candidates[0];
      reason = "Review.";
    }
  }
  const p = progress.get(scene.id);
  tier = ([1, 2, 3] as const).find((t) => t === opts.tier) ?? (p?.runs ? (Math.min(3, Math.max(1, p.tier_reached + 1)) as Tier) : firstTier(scene));
  const twist = tier === 3 && scene.twists.length ? Math.floor(Math.random() * scene.twists.length) : -1;

  // Review words: due produce items not already targets in this scene, hard first, most overdue first.
  const own = new Set(scene.produce.map((w) => w.id));
  const due = (
    await db
      .prepare(
        "SELECT id, text, reading, gloss, hook, due, hard FROM items WHERE kind IN ('produce', 'incidental') AND due <= ?1 ORDER BY hard DESC, due ASC, box ASC LIMIT 20",
      )
      .bind(opts.today)
      .all<ItemRow>()
  ).results.filter((r) => !own.has(r.id));
  const toItem = (r: ItemRow): PlanItem => ({ id: r.id, word: r.text, reading: r.reading, gloss: r.gloss, hook: r.hook });
  return {
    sceneId: scene.id,
    tier,
    twist,
    warmup: due.slice(0, 3).map(toItem),
    cameos: due.slice(3, 7).map(toItem),
    reason,
  };
}
