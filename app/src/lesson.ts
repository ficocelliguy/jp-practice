// Lesson plan (scene or word workshop, tier, review words, verb forms) from the Worker, the lesson card above
// the transcript, and the wrap-up card shown after a session is graded.

export interface PlanItem {
  id: string;
  word: string;
  reading: string;
  gloss: string;
  hook: string;
  why?: string;
}
/** An ending to practise ('f:te') with the words to use it on, or an irregular word's form ('f:来る|くる#te'). */
export interface FormTarget {
  id: string;
  form: string;
  /** an irregular form, spelled out (来て) */
  text?: string;
  words: { word: string; reading: string }[];
}
export interface LessonPlan {
  kind: "scene" | "workshop";
  sceneId: string; // "workshop" for a word workshop
  tier: 0 | 1 | 2 | 3;
  twist: number;
  warmup: PlanItem[];
  cameos: PlanItem[];
  forms: FormTarget[];
  words: PlanItem[];
  reason: string;
}
export const WORKSHOP = "workshop";
import type { QcStatus } from "./quickcheck";
export type QuickcheckStatus = QcStatus;
export interface SceneInfo {
  id: string;
  type: string;
  /** free chats with no roleplay */
  real?: boolean;
  stage: number;
  title: string;
  title_en: string;
  role: string;
  gender: string;
  goal_en: string;
  tierReached: number;
  runs: number;
}
interface Move {
  id: string;
  text: string;
  kind: string;
  outcome: string;
  from: number | null;
  to: number;
  hard: boolean;
  famFrom: number | null;
  famTo: number;
  usage?: { uses: number; slips: number; asks: number; heard: number; missed: number; implied?: number };
}
export interface SessionResult {
  kind?: "scene" | "workshop";
  sceneId: string;
  tier: number;
  tierPassed: boolean;
  produceUsed: number;
  produceTotal: number;
  summary_en: string;
  remember: { ja: string; en: string }[];
  corrections: { said: string; correct: string; kind: string; note_en: string }[];
  moves: Move[];
}

/** Today in the phone's time zone, so "due today" matches the learner's day. */
export function localDay(d = new Date()): string {
  const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

export async function post<T>(path: string, passcode: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-passcode": passcode },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(res.status === 401 ? "wrong passcode" : data.error ?? `HTTP ${res.status}`);
  return data;
}

export const fetchPlan = (passcode: string, opts: { sceneId?: string; tier?: number; exclude?: string } = {}) =>
  post<{ plan: LessonPlan; scenes: SceneInfo[]; quickcheck?: QuickcheckStatus }>("/api/lesson/plan", passcode, { today: localDay(), ...opts });

export const endSession = (passcode: string, body: unknown) =>
  post<SessionResult | { skipped: string }>("/api/session/end", passcode, body);

export const sendFeedback = (
  passcode: string,
  body: { text: string; sessionId?: string; sceneId?: string; context: { role: string; content: string }[]; log?: object },
) => post<{ id: number }>("/api/feedback", passcode, body);

/** A [HOOK] line from a workshop: `word | learner | the hook`. */
export const saveHook = (passcode: string, body: { word: string; id?: string; hook: string; source: string }) =>
  post<{ id: string; word: string; hook: string }>("/api/hook", passcode, { ...body, today: localDay() });

// ---------- verb/adjective forms ----------
// Mirrors FORM_INFO in worker/src/forms.ts.
const FORM_SHORT: Record<string, string> = {
  masu: "ます",
  masen: "ません",
  mashita: "ました",
  masendeshita: "ませんでした",
  masenka: "ませんか",
  mashou: "ましょう",
  te: "て",
  teiru: "ています",
  tekudasai: "てください",
  temoii: "てもいいですか",
  tekara: "てから",
  temiru: "てみる",
  temoraeru: "てもらえますか",
  teshimau: "てしまう",
  nai: "ない",
  naidekudasai: "ないでください",
  ta: "た",
  takotogaaru: "たことがあります",
  taato: "た後で",
  tai: "たい",
  tara: "たら",
  hougaii: "たほうがいい",
  naihougaii: "ないほうがいい",
  nakereba: "なければなりません",
  tewaikenai: "てはいけません",
  pot: "られる / える",
  "i-neg": "くない",
  "i-past": "かった",
  "i-te": "くて",
  "na-neg": "じゃない",
  "na-past": "でした",
  "na-te": "で",
};
export const formName = (form: string) => FORM_SHORT[form] ?? form;
/** An irregular word's own form item ('f:来る|くる#te', shown as 来て), as against an ending's ('f:te'). */
const isWordForm = (id: string) => /^f:.+#/.test(id);
/** How a form target reads on the lesson card: "〜て (行く、買う)", or "来て" for an irregular one. */
export const formTargetText = (f: FormTarget) =>
  isWordForm(f.id) ? f.text ?? `${f.words?.[0]?.word ?? ""}·${formName(f.form)}` : `〜${formName(f.form)} (${(f.words ?? []).map((w) => w.word).join("、")})`;

// ---------- lesson card ----------
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const TIER_NAME = { 0: "first steps", 1: "guided", 2: "natural", 3: "real" } as const;

export class LessonCard {
  private sceneSel = $<HTMLSelectElement>("scene-select");
  private tierSel = $<HTMLSelectElement>("tier-select");

  constructor(onChange: (opts: { sceneId?: string; tier?: number }) => void) {
    const changed = () =>
      onChange({ sceneId: this.sceneSel.value || undefined, tier: this.tierSel.value ? Number(this.tierSel.value) : undefined });
    this.sceneSel.addEventListener("change", changed);
    this.tierSel.addEventListener("change", changed);
  }

  render(plan: LessonPlan, scenes: SceneInfo[], picked: boolean) {
    const s = scenes.find((x) => x.id === plan.sceneId);
    const workshop = plan.kind === "workshop";
    $("lesson").hidden = false;
    $("lesson-title").textContent = workshop ? "言葉の練習" : s?.title ?? plan.sceneId;
    $("lesson-tier").textContent = workshop ? "Workshop" : `Tier ${plan.tier} · ${TIER_NAME[plan.tier]}`;
    $("lesson-tier").hidden = false;
    // Japanese words go in their own lang="ja" spans so main.ts can make them tappable.
    const jaList = (words: string[]): (Node | string)[] =>
      words.flatMap((w, i) => [...(i ? ["、"] : []), Object.assign(el("span", "ja", w), { lang: "ja" })]);
    $("lesson-sub").replaceChildren(
      ...(workshop
        ? ["Word workshop: ", ...jaList(plan.words.map((w) => w.word)), ". Uses, memory hooks, then a short chat."]
        : s
          ? s.type === "free"
            ? [`${s.title_en}. ${s.goal_en}`]
            : [`${s.type === "chat" ? "Chat" : "Scene"}: ${s.title_en}. ${s.goal_en}`]
          : []),
    );
    const review = [...plan.warmup, ...plan.cameos];
    const reviewParts: (Node | string)[] = [];
    const add = (parts: (Node | string)[]) => reviewParts.push(...(reviewParts.length ? [" "] : []), ...parts);
    if (plan.reason) add([plan.reason]);
    if (review.length) add(["Review: ", ...jaList(review.map((w) => w.word))]);
    if (!workshop && plan.words.length) add(["Words: ", ...jaList(plan.words.map((w) => w.word))]);
    if (plan.forms.length) add(["Endings: ", ...jaList(plan.forms.map(formTargetText))]);
    $("lesson-review").replaceChildren(...reviewParts);

    const label = (x: SceneInfo) => {
      const mark = x.tierReached ? ` ${"★".repeat(x.tierReached)}` : x.runs ? " ·" : "";
      return `${x.type === "chat" ? "💬 " : ""}${x.title} (${x.title_en.replace(/^(Free|Real) chat: /, "")})${mark}`;
    };
    // Free chats get their own group at the end (stage -1 is just the key).
    const groups = new Map<number, SceneInfo[]>();
    for (const x of scenes) {
      const key = x.type === "free" ? -1 : x.stage;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(x);
    }
    const free = groups.get(-1);
    groups.delete(-1);
    if (free) groups.set(-1, free);
    this.sceneSel.replaceChildren(
      new Option("Auto (recommended)", ""),
      new Option("📝 Word workshop (no roleplay)", WORKSHOP),
      ...[...groups].map(([stage, list]) => {
        const g = document.createElement("optgroup");
        g.label = stage === -1 ? "Free chats (your review words)" : `Stage ${stage}`;
        g.append(...list.map((x) => new Option(label(x), x.id)));
        return g;
      }),
    );
    if (picked) this.sceneSel.value = plan.sceneId;
    this.tierSel.disabled = this.sceneSel.disabled || workshop;
  }

  setEnabled(on: boolean) {
    this.sceneSel.disabled = !on;
    this.tierSel.disabled = !on || this.sceneSel.value === WORKSHOP;
  }

  /** The quick-check line above "Change lesson" (empty hides it). */
  setQuickcheck(text: string) {
    const el = $("lesson-qc");
    el.textContent = text;
    el.hidden = !text;
  }
}

// ---------- wrap-up card ----------
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const OUTCOME_EN: Record<string, string> = {
  confident: "said it on your own",
  understood: "understood",
  helped: "with a hint",
  corrected_simple: "small fix",
  corrected_significant: "needed a repeat",
  failed_repeat: "missed the repeat",
  asked: "asked about it",
  avoided: "went around it",
  misunderstood: "didn't catch it",
  heard: "understood it when you heard it",
  missed_hearing: "lost the thread when you heard it",
};
/** "used 2× · corrected 1× · heard 3×" from the transcript counts. */
function usageText(u: Move["usage"]): string {
  if (!u) return "";
  const parts = [
    u.uses && `used ${u.uses}×`,
    u.slips && `corrected ${u.slips}×`,
    u.asks && `asked ${u.asks}×`,
    u.heard && `understood ${u.heard}×`,
    u.missed && `missed ${u.missed}×`,
    u.implied && `inside a longer ending ${u.implied}×`,
  ].filter(Boolean);
  return parts.join(" · ");
}
const GOOD = new Set(["confident", "understood"]);

export function renderWrapup(r: SessionResult, scenes: SceneInfo[], hooks: { word: string; hook: string }[] = []): HTMLElement {
  const card = el("section", "wrapup");
  const scene = scenes.find((s) => s.id === r.sceneId);
  const workshop = r.kind === "workshop" || r.sceneId === WORKSHOP;
  card.append(el("h3", "", `おつかれさまでした: ${workshop ? "言葉の練習" : scene?.title ?? r.sceneId}`));
  card.append(
    workshop
      ? el("p", "tier", `${r.produceUsed}/${r.produceTotal} workshop words came up.`)
      : el(
          "p",
          r.tierPassed ? "tier ok" : "tier",
          r.tierPassed
            ? `Tier ${r.tier} passed (${r.produceUsed}/${r.produceTotal} words used).${r.tier < 3 ? ` Next time: tier ${r.tier + 1}.` : ""}`
            : `Tier ${r.tier} not passed yet: ${r.produceUsed}/${r.produceTotal} words used (need 80%, and at most one big correction).`,
        ),
  );
  if (r.summary_en) card.append(el("p", "", r.summary_en));

  if (r.remember.length) {
    card.append(el("h4", "", "Remember"));
    const ul = el("ul");
    for (const m of r.remember) {
      const li = el("li");
      const ja = el("span", "ja", m.ja);
      ja.lang = "ja";
      li.append(ja, ` ${m.en}`);
      ul.append(li);
    }
    card.append(ul);
  }

  if (r.corrections.length) {
    card.append(el("h4", "", "Corrections"));
    const ul = el("ul");
    for (const c of r.corrections) {
      const li = el("li", c.kind === "significant" ? "big" : "");
      const said = el("s", "", c.said);
      const fix = el("span", "ja", c.correct);
      said.lang = fix.lang = "ja";
      li.append(said, " → ", fix, el("div", "muted", c.note_en));
      ul.append(li);
    }
    card.append(ul);
  }

  if (hooks.length) {
    card.append(el("h4", "", "Your memory hooks"));
    const ul = el("ul");
    for (const h of hooks) {
      const li = el("li");
      const w = el("span", "ja", h.word);
      w.lang = "ja";
      li.append(w, ` ${h.hook}`);
      ul.append(li);
    }
    card.append(ul);
  }

  // An irregular form (来て) is a word of its own; endings (〜て) get their own list.
  const words = r.moves.filter((m) => m.kind !== "pattern" && (m.kind !== "form" || isWordForm(m.id)));
  // Grouped by which way familiarity moved, so the counts behind it decide, not only the grader's one word.
  const up = words.filter((m) => m.famTo > (m.famFrom ?? 40) || (m.famFrom == null && GOOD.has(m.outcome)));
  const down = words.filter((m) => !up.includes(m));
  const list = (title: string, ms: Move[]) => {
    if (!ms.length) return;
    card.append(el("h4", "", title));
    const ul = el("ul", "moves");
    for (const m of ms) {
      const li = el("li");
      const w = el("span", "ja", m.text);
      w.lang = "ja";
      const fam = m.famFrom == null ? `familiarity ${m.famTo}` : `familiarity ${m.famFrom} → ${m.famTo}`;
      const counts = usageText(m.usage);
      li.append(w, el("span", "muted", ` ${counts || (OUTCOME_EN[m.outcome] ?? m.outcome)} · ${fam}${m.hard ? " · hard" : ""}`));
      ul.append(li);
    }
    card.append(ul);
  };
  list("Practice these", down);
  list("You've got these", up);
  const forms = r.moves.filter((m) => m.kind === "form" && !isWordForm(m.id));
  list("Verb and adjective endings", forms);
  const patterns = r.moves.filter((m) => m.kind === "pattern" && GOOD.has(m.outcome));
  if (patterns.length) card.append(el("p", "muted", `Patterns used well: ${patterns.map((p) => p.text).join(" · ")}`));
  return card;
}
