// Lesson plan (scene, tier, review words) from the Worker, the lesson card above the transcript, and the
// wrap-up card shown after a session is graded.

export interface PlanItem {
  id: string;
  word: string;
  reading: string;
  gloss: string;
  hook: string;
}
export interface LessonPlan {
  sceneId: string;
  tier: 1 | 2 | 3;
  twist: number;
  warmup: PlanItem[];
  cameos: PlanItem[];
  reason: string;
}
export interface SceneInfo {
  id: string;
  type: string;
  stage: number;
  title: string;
  title_en: string;
  role: string;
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
}
export interface SessionResult {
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

async function post<T>(path: string, passcode: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-passcode": passcode },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(res.status === 401 ? "wrong passcode" : data.error ?? `HTTP ${res.status}`);
  return data;
}

export const fetchPlan = (passcode: string, opts: { sceneId?: string; tier?: number; exclude?: string } = {}) =>
  post<{ plan: LessonPlan; scenes: SceneInfo[] }>("/api/lesson/plan", passcode, { today: localDay(), ...opts });

export const endSession = (passcode: string, body: unknown) =>
  post<SessionResult | { skipped: string }>("/api/session/end", passcode, body);

export const sendFeedback = (
  passcode: string,
  body: { text: string; sessionId?: string; sceneId?: string; context: { role: string; content: string }[] },
) => post<{ id: number }>("/api/feedback", passcode, body);

// ---------- lesson card ----------
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const TIER_NAME = { 1: "guided", 2: "natural", 3: "real" } as const;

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
    $("lesson").hidden = false;
    $("lesson-title").textContent = s?.title ?? plan.sceneId;
    $("lesson-tier").textContent = `Tier ${plan.tier} · ${TIER_NAME[plan.tier]}`;
    $("lesson-sub").textContent = s ? `${s.type === "chat" ? "Chat" : "Scene"}: ${s.title_en}. ${s.goal_en}` : "";
    const review = [...plan.warmup, ...plan.cameos];
    $("lesson-review").textContent = [plan.reason, review.length ? `Review: ${review.map((w) => w.word).join("、")}` : ""]
      .filter(Boolean)
      .join(" ");

    const label = (x: SceneInfo) => {
      const mark = x.tierReached ? ` ${"★".repeat(x.tierReached)}` : x.runs ? " ·" : "";
      return `${x.type === "chat" ? "💬 " : ""}${x.title} (${x.title_en})${mark}`;
    };
    const groups = new Map<number, SceneInfo[]>();
    for (const x of scenes) (groups.get(x.stage) ?? groups.set(x.stage, []).get(x.stage)!).push(x);
    this.sceneSel.replaceChildren(
      new Option("Auto (recommended)", ""),
      ...[...groups].map(([stage, list]) => {
        const g = document.createElement("optgroup");
        g.label = `Stage ${stage}`;
        g.append(...list.map((x) => new Option(label(x), x.id)));
        return g;
      }),
    );
    if (picked) this.sceneSel.value = plan.sceneId;
  }

  setEnabled(on: boolean) {
    this.sceneSel.disabled = !on;
    this.tierSel.disabled = !on;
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
};
const GOOD = new Set(["confident", "understood"]);

export function renderWrapup(r: SessionResult, scenes: SceneInfo[]): HTMLElement {
  const card = el("section", "wrapup");
  const scene = scenes.find((s) => s.id === r.sceneId);
  card.append(el("h3", "", `おつかれさまでした: ${scene?.title ?? r.sceneId}`));
  card.append(
    el(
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

  const words = r.moves.filter((m) => m.kind !== "pattern");
  const up = words.filter((m) => GOOD.has(m.outcome));
  const down = words.filter((m) => !GOOD.has(m.outcome));
  const list = (title: string, ms: Move[]) => {
    if (!ms.length) return;
    card.append(el("h4", "", title));
    const ul = el("ul", "moves");
    for (const m of ms) {
      const li = el("li");
      const w = el("span", "ja", m.text);
      w.lang = "ja";
      const box = m.from == null ? `new → box ${m.to}` : `box ${m.from} → ${m.to}`;
      li.append(w, el("span", "muted", ` ${OUTCOME_EN[m.outcome] ?? m.outcome} · ${box}${m.hard ? " · hard" : ""}`));
      ul.append(li);
    }
    card.append(ul);
  };
  list("Practice these", down);
  list("You've got these", up);
  const patterns = r.moves.filter((m) => m.kind === "pattern" && GOOD.has(m.outcome));
  if (patterns.length) card.append(el("p", "muted", `Patterns used well: ${patterns.map((p) => p.text).join(" · ")}`));
  return card;
}
