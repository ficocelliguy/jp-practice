// Rapid-fire vocab checks, English → you say the Japanese, run in the app with no model call: the recognizer's
// text is matched against the word locally, and how fast you started answering decides instant vs hesitant.
// - warm-up (CURRICULUM.md §5a): before the lesson, new dictionary words; instant → box 5, hesitant → box 3,
//   misses stay new.
// - quiz: after a lesson that had no warm-up, ~5 words from that session you know least; answers move their
//   familiarity and box.

import { localDay, post } from "./lesson";

export interface QcWord {
  id: string;
  word: string;
  reading: string;
  prompt: string; // short English, e.g. "to go"
  /**
   * "listen": you hear the Japanese and say what it means in English. "recall": the same, for a word you missed
   * in an earlier warm-up (understood → rusty, missed → new). Default: English → you say the Japanese.
   */
  dir?: "produce" | "listen" | "recall";
  /** listen: every dictionary sense ("delicious; tasty"), any of which counts. */
  gloss?: string;
}
export type QcResult = "instant" | "hesitant" | "miss";

/** Started answering within this long after the prompt (and without a filler) = instant. */
export const INSTANT_MS = 3000;
/** No answer this long after the prompt = miss. */
export const ANSWER_TIMEOUT_MS = 7000;

export interface QcStatus {
  runs: number;
  remaining: number;
  /** words checked so far, all runs */
  checked: number;
  /** share of recent English → Japanese answers you had (known, shaky or rusty) */
  hitRate: number | null;
  /** still finding words you have */
  active: boolean;
}
/** Heard in Japanese, answered in English. */
export const byEar = (w: QcWord) => w.dir === "listen" || w.dir === "recall";
export const fetchQuickcheck = (passcode: string) => post<{ words: QcWord[] } & QcStatus>("/api/quickcheck", passcode, {});
export const sendQuickcheck = (passcode: string, results: { id: string; result: QcResult }[]) =>
  post<QcStatus & { saved: number; moves?: { id: string; famFrom: number; famTo: number }[] }>("/api/quickcheck/result", passcode, { today: localDay(), results });
export const judgeMeaning = (passcode: string, w: QcWord, answer: string) =>
  post<{ ok: boolean }>("/api/judge", passcode, { word: w.word, reading: w.reading, gloss: w.gloss ?? w.prompt, answer });
export const fetchQuiz = (passcode: string, sessionId?: string) =>
  post<{ words: QcWord[] }>("/api/quiz", passcode, { today: localDay(), sessionId });
export const sendQuiz = (passcode: string, sessionId: string | undefined, results: { id: string; result: QcResult }[]) =>
  post<{ moves: { id: string; result: QcResult; famFrom: number; famTo: number }[] }>("/api/quiz/result", passcode, {
    today: localDay(),
    sessionId,
    results,
  });

const toHiragana = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const norm = (s: string) => toHiragana(s.normalize("NFKC")).replace(/[\s。、！？!?.,・「」『』ー〜]/g, "");
const HAS_KANJI = /\p{Script=Han}/u;

/**
 * Did the learner say the word? Accepts the written form, the reading, or (for verbs and adjectives) a
 * conjugated form: 行きます / 行った for 行く, 高かった for 高い, by their stems. The recognizer may
 * write a word in kanji or kana, so both are tried, on every alternative it offered.
 */
export function matches(heard: string[], w: QcWord): boolean {
  const word = norm(w.word);
  const reading = norm(w.reading);
  const keys = [word, reading];
  // Stem of a word ending in kana (食べる → 食べ, 行く → 行, 高い → 高): only when it still has a kanji, or is
  // at least two kana long, so a lone kana never matches by accident.
  const stem = (s: string) => s.slice(0, -1);
  if (/[ぁ-ん]$/.test(word) && word.length > 1) {
    const s = stem(word);
    if (HAS_KANJI.test(s) || s.length >= 2) keys.push(s);
  }
  if (reading.length >= 3) keys.push(stem(reading));
  // Two-kana verbs (いく, のむ, する, みる): the stem alone is one kana, so match the conjugated forms instead.
  if (reading.length === 2 && /^to /i.test(w.prompt)) keys.push(...shortVerbForms(reading));
  return heard.some((h) => {
    const t = norm(h);
    return keys.some((k) => k && t.includes(k));
  });
}

const I_ROW: Record<string, string> = { う: "い", く: "き", ぐ: "ぎ", す: "し", つ: "ち", ぬ: "に", ぶ: "び", む: "み", る: "り" };
/** Conjugated forms long enough to match safely, for a verb whose reading is two kana. */
function shortVerbForms(reading: string): string[] {
  if (reading === "する") return ["します", "して", "した", "しない", "しよう"];
  if (reading === "くる") return ["きます", "きて", "きた", "こない"];
  const [first, last] = [...reading];
  const forms: string[] = [];
  if (I_ROW[last]) forms.push(first + I_ROW[last]); // 行きます, 飲みます; for る also godan あります
  if (last === "る") forms.push(...["ま", "て", "た", "な"].map((s) => first + s)); // ichidan: みます, ねて
  return forms;
}

const STOP_WORDS = new Set(["to", "a", "an", "the", "be", "is", "its", "it", "something", "someone", "thing", "one", "of", "it's", "um", "uh", "like", "means", "mean", "that", "i", "think"]);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z' ]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/(ing|ed|es|s)$/, "") || w)
    .filter((w) => w && !STOP_WORDS.has(w));

/**
 * Listening check: does the English answer match one of the word's senses? Lenient on wording ("to eat",
 * "eating", "eat" all match "to eat"); anything this misses goes to judgeMeaning.
 */
export function matchesMeaning(heard: string, w: QcWord): boolean {
  const said = new Set(words(heard));
  if (!said.size) return false;
  const senses = (w.gloss ?? w.prompt).split(/[;,]/).map(words).filter((t) => t.length);
  return senses.some((t) => t.every((x) => said.has(x)) || (t.length >= 2 && [...said].every((x) => t.includes(x))));
}

/** "I don't know" in either language. */
export const DONT_KNOW = /^(わからない|わかりません|分からない|分かりません|知らない|知りません|しらない|しりません|パス|ぱす|pass|idontknow|dontknow|noidea|次|つぎ)$/;
/** Leave the warm-up and go to the lesson. */
export const SKIP_ALL = /^(skip|skipit|skipthis|skipall|スキップ|すきっぷ|もういい|もういいです|レッスン|lesson|gotothelesson|startthelesson)$/;

export class QuickCheck {
  private i = -1;
  readonly results: { id: string; result: QcResult; dir?: QcWord["dir"] }[] = [];

  constructor(
    readonly words: QcWord[],
    readonly mode: "warmup" | "quiz" = "warmup",
    /** quiz: the session it follows */
    readonly sessionId?: string,
  ) {}

  get current(): QcWord | undefined {
    return this.words[this.i];
  }
  /** 1-based number of the current word. */
  get position(): number {
    return this.i + 1;
  }
  get done(): boolean {
    return this.i >= this.words.length - 1;
  }
  next(): QcWord | undefined {
    this.i++;
    return this.current;
  }
  record(result: QcResult) {
    const w = this.current;
    if (w && !this.results.some((r) => r.id === w.id && r.dir === w.dir)) this.results.push({ id: w.id, result, dir: w.dir });
  }
  summary(): string {
    const said = this.results.filter((x) => !x.dir || x.dir === "produce");
    const heard = this.results.filter((x) => x.dir === "listen");
    const recall = this.results.filter((x) => x.dir === "recall");
    const n = (rs: typeof said, r: QcResult) => rs.filter((x) => x.result === r).length;
    if (this.mode === "quiz") return `Quiz: ${n(said, "instant")} right away, ${n(said, "hesitant")} after a moment, ${n(said, "miss")} missed.`;
    const listening = heard.length ? ` Listening: ${n(heard, "instant") + n(heard, "hesitant")} of ${heard.length} understood.` : "";
    const rusty = recall.length ? ` Earlier misses: ${recall.length - n(recall, "miss")} of ${recall.length} rusty, the rest new.` : "";
    return `Quick check: ${n(said, "instant")} known, ${n(said, "hesitant")} shaky, ${n(said, "miss")} missed (checked by ear next time).${listening}${rusty}`;
  }
}
