// Familiarity (0-100): how well the learner knows an item, derived from what actually happened in the
// conversation rather than a separate judgment. Each time a word comes up:
//   - used with no correction in response → up
//   - corrected on it (the fix changed or supplied that word) → down
//   - asked what it means or how to say it → down
//   - heard it (partner/teacher line) and answered sensibly → a little up; answered off-base or didn't follow → down
//   - asked for that line to be broken down ([EXPLAIN]) → down, like not following it, except for words already known
// plus the grader's per-session outcome for target words, quiz answers, and warm-up answers (said and listening). Below HARD_BELOW a word
// counts as hard (shorter review intervals, picked for workshops and the end-of-lesson quiz).

import type { FormEntry } from "./forms";
export const FAMILIARITY_NEW = 40;
/** English loanwords start higher: ホテル (a plain loan) you can often guess; コンビニ (shortened/Japan-made) less so. */
export const LOAN_START = [FAMILIARITY_NEW, 50, 60];
/** Where a never-seen word starts, by its loan class (vocab-index entry [7]). */
export const startFamiliarity = (loan: number | undefined) => LOAN_START[loan ?? 0] ?? FAMILIARITY_NEW;
export const HARD_BELOW = 35;
export const KNOWN_FROM = 75;
export const clampFam = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
export const isHard = (familiarity: number) => familiarity < HARD_BELOW;

/** The grader's one-per-session outcome, as a familiarity change. */
export const OUTCOME_DELTA: Record<string, number> = {
  confident: 12,
  understood: 8,
  helped: 3,
  corrected_simple: -8,
  avoided: -6,
  corrected_significant: -15,
  asked: -15,
  misunderstood: -12,
  failed_repeat: -25,
};

export interface Usage {
  uses: number; // said it, and the reply didn't correct that sentence
  slips: number; // corrected on it
  asks: number; // asked what it is / how to say it
  heard: number; // in a line you answered sensibly (recognition)
  missed: number; // in a line you answered off-base or didn't follow
  /** endings only: a longer ending built on it used right (食べないといけない for ない) */
  implied?: number;
}
export const NO_USAGE: Usage = { uses: 0, slips: 0, asks: 0, heard: 0, missed: 0, implied: 0 };
const PER_USE = 6;
const PER_SLIP = -10;
const PER_ASK = -12;
const PER_HEARD = 3;
const PER_MISSED = -8;
const PER_IMPLIED = 2;
const SESSION_MIN = -35;
const SESSION_MAX = 25;

/**
 * Familiarity after one session. The grader's outcome already stands for one event of its kind, so the
 * transcript counts add only what goes beyond it (three clean uses of a `confident` word add two more uses).
 */
export function nextFamiliarity(prev: number | null, outcome: string | null, u: Usage): number {
  const base = prev ?? FAMILIARITY_NEW;
  const delta = outcome ? OUTCOME_DELTA[outcome] ?? 0 : 0;
  const uses = Math.max(0, u.uses - (outcome === "confident" ? 1 : 0));
  const slips = Math.max(0, u.slips - (outcome?.startsWith("corrected") || outcome === "failed_repeat" ? 1 : 0));
  const asks = Math.max(0, u.asks - (outcome === "asked" ? 1 : 0));
  const heard = Math.max(0, u.heard - (outcome === "understood" ? 1 : 0));
  const missed = Math.max(0, u.missed - (outcome === "misunderstood" ? 1 : 0));
  const fromTranscript =
    Math.min(18, uses * PER_USE) +
    Math.max(-25, slips * PER_SLIP) +
    Math.max(-24, asks * PER_ASK) +
    Math.min(9, heard * PER_HEARD) +
    Math.max(-16, missed * PER_MISSED) +
    Math.min(6, (u.implied ?? 0) * PER_IMPLIED);
  return clampFam(base + Math.max(SESSION_MIN, Math.min(SESSION_MAX, delta + fromTranscript)));
}

/** A usage-only outcome, for tracked words that came up but weren't graded targets. */
export function outcomeFromUsage(u: Usage): string | null {
  if (u.asks) return "asked";
  if (u.slips) return "corrected_simple";
  if (u.uses) return "confident";
  if (u.missed) return "missed_hearing";
  if (u.heard) return "heard";
  if (u.implied) return "implied";
  return null;
}

// ---------- finding words in what the learner said ----------
const toHiragana = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
export const normJa = (s: string) => toHiragana(s.normalize("NFKC")).replace(/[\s。、！？!?.,・「」『』〜]/g, "");
const HAS_KANJI = /\p{Script=Han}/u;

/**
 * Strings that show a word was said: the written form, the reading, and for verbs/adjectives a stem so
 * conjugations match (食べました → 食べ, 行った → 行). `strict` (for words that aren't this session's targets)
 * drops short kana-only keys that would match inside other words.
 */
export function wordKeys(word: string, reading: string, strict = false): string[] {
  const w = normJa(word);
  const r = normJa(reading);
  const keys = new Set<string>();
  const ok = (k: string) => k && (HAS_KANJI.test(k) || k.length >= (strict ? 3 : 2));
  if (ok(w)) keys.add(w);
  if (r && r !== w && ok(r)) keys.add(r);
  if (/[ぁ-ん]$/.test(w) && w.length > 1) {
    const stem = w.slice(0, -1);
    if (HAS_KANJI.test(stem)) keys.add(stem);
    else if (stem.length >= (strict ? 3 : 2)) for (const k of kanaStems(w)) keys.add(k);
  }
  if (!strict && r.length >= 3 && /[うくぐすつぬぶむるい]$/.test(r)) for (const k of kanaStems(r)) keys.add(k);
  return [...keys];
}

/**
 * Where a conjugation stem counts as the verb: not right after お/ご (keigo like お持ちですか or お待ちください
 * hides the plain verb from a beginner) and not inside a kanji compound (行 in 旅行, 持 in 気持ち).
 */
function stemPattern(stem: string): RegExp {
  const after = HAS_KANJI.test(stem.at(-1)!) ? String.raw`(?!\p{Script=Han})` : "";
  return new RegExp(String.raw`(?<![おご\p{Script=Han}])` + esc(stem) + after, "u");
}

/** A kana word's conjugation stems. A bare い-adjective stem is often another word (からい → から, あまい →
 *  あまり, やすい → やすみ), so those get their conjugated endings instead (からくない, からかった, からそう). */
function kanaStems(s: string): string[] {
  const stem = s.slice(0, -1);
  return s.endsWith("い") ? ["く", "かっ", "そう", "すぎ"].map((e) => stem + e) : [stem];
}

export interface Turn {
  role: "user" | "assistant";
  content: string;
}
export interface Correction {
  said: string;
  correct: string;
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Does a quoted line (a correction's "said", an off-base flag) refer to this learner line? The quote may be a
 * fragment of the line; the line may only sit inside the quote when it's nearly all of it, so a short 「はい」
 * doesn't inherit a flag meant for a longer line that happens to contain it.
 */
const refersTo = (quote: string, line: string) =>
  Boolean(quote && line) && (line.includes(quote) || (quote.includes(line) && line.length >= quote.length * 0.8));
/** Asking what a word means, right after it: 何ですか / なんて / どういう意味 / 英語で, not 何時 / 何人 / 何か. */
const ASK_AFTER = "[^。？?]{0,4}?(何(?=です|だ|て|と|って|[？?]|$)|なん(?=です|だ|て)|どういう|意味|英語で)";
const MARKER = /^\[(START|SILENCE|WRAPUP)\]$/;
const EXPLAIN = /^\[EXPLAIN\]\s*(.*)$/s;
/** A reply showing the learner didn't follow what was just said. */
const LOST = /^(え|ええ|はい|あの)?[？?]?(わから|分から|わかりません|分かりません|知らない|しらない|もう一度|もういちど|もう一回|ゆっくり|何ですか|なんですか|何て|なんて|どういう|すみません[？?]?$)/;
const EN_QUESTION = /\b(what (does|is|was)|what's|how (do|would|can) (you|i) say|mean|meaning|in japanese|in english)\b/i;
/** Lines of a reply with a given tag: "[R] …" → text. */
const tagged = (reply: string, tags: string[]) =>
  reply
    .split("\n")
    .map((l) => /^\[(\w+)\]\s*(.*)$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m && tags.includes(m[1]))
    .map((m) => m[2]);

/**
 * Count, for each word, the clean uses, corrections and questions in a transcript. Uses the grader's list of
 * corrections (what was said → the fix) and the teacher's [R] lines to tell which learner lines were corrected.
 */
export function countUsage(
  history: Turn[],
  /** fam: current familiarity, if tracked. A known word (KNOWN_FROM+) in a line you asked to break down is
   *  probably not what you wanted explained, so it isn't marked down. form: a form item ('f:te', 'f:来る|くる#te'),
   *  found through `forms` rather than by its own text. */
  words: { id: string; word: string; reading: string; strict?: boolean; form?: boolean; fam?: number }[],
  corrections: Correction[],
  /** learner lines the grader judged off-base: they answered something other than what was said */
  offbase: string[] = [],
  /** forms.ts formTable: which ending a line used, on whichever word */
  forms: FormEntry[] = [],
): Map<string, Usage> {
  // A form item (f:tai) is found by its conjugations (食べたい, 行きたい), apart from the dictionary words:
  // 食べます is the word 食べる and the ます form, never the たい form.
  const formTable = forms.map((e) => ({ ...e, key: normJa(e.key) })).sort((a, b) => b.key.length - a.key.length);
  /** The form items a (normalized) line says, longest key first with each match blanked out, and the shorter
   *  endings each one is built on (parent id → the longer ones said). */
  const formsIn = (n: string) => {
    let t = n;
    const said = new Set<string>();
    const implied = new Map<string, string[]>();
    for (const e of formTable) {
      if (!t.includes(e.key)) continue;
      if (e.id) {
        said.add(e.id);
        for (const a of e.also) said.add(a);
        for (const p of e.implied) implied.set(p, [...(implied.get(p) ?? []), e.id]);
      }
      t = t.split(e.key).join("□".repeat(e.key.length));
    }
    return { said, implied };
  };
  const keyed = words
    .map((w) => ({
      id: w.id,
      word: w.word,
      reading: w.reading,
      fam: w.fam,
      form: Boolean(w.form),
      keys: w.form ? formTable.filter((e) => e.id === w.id || e.also.includes(w.id)).map((e) => e.key) : wordKeys(w.word, w.reading, w.strict),
    }))
    .filter((w) => w.keys.length);
  const formIds = new Set(keyed.filter((w) => w.form).map((w) => w.id));
  const out = new Map<string, Usage>();
  const bump = (id: string, k: keyof Usage) => {
    const u = out.get(id) ?? { ...NO_USAGE };
    u[k]++;
    out.set(id, u);
  };
  const fixes = corrections.map((c) => ({ said: normJa(c.said), correct: c.correct }));
  const offbaseN = offbase.map(normJa).filter(Boolean);
  // Longest keys first; each match is blanked out so a shorter word can't also match inside it
  // (カード inside ポイントカード, 金 inside 現金). Conjugation stems (持, 食べ) only count where they look
  // like the verb itself: see stemPattern.
  const byLength = keyed
    .filter((w) => !w.form)
    .flatMap((w) => {
      const whole = [normJa(w.word), normJa(w.reading)];
      return w.keys.map((k) => ({ id: w.id, k, re: whole.includes(k) ? null : stemPattern(k) }));
    })
    .sort((a, b) => b.k.length - a.k.length);
  const found = (raw: string): Set<string> => {
    const n = normJa(raw);
    let t = n;
    const ids = new Set<string>();
    for (const { id, k, re } of byLength) {
      if (re ? !re.test(t) : !t.includes(k)) continue;
      ids.add(id);
      t = re ? t.replace(new RegExp(re.source, "gu"), "□".repeat(k.length)) : t.split(k).join("□".repeat(k.length));
    }
    if (formIds.size) for (const id of formsIn(n).said) if (formIds.has(id)) ids.add(id);
    return ids;
  };

  for (let i = 0; i < history.length; i++) {
    const t = history[i];
    if (t.role !== "user" || MARKER.test(t.content)) continue;
    // Asked to break a line down: its words weren't followed, except ones already known well.
    const explain = EXPLAIN.exec(t.content);
    if (explain) {
      const ids = found(explain[1]);
      for (const w of keyed) if (ids.has(w.id) && !w.form && (w.fam ?? 0) < KNOWN_FROM) bump(w.id, "missed");
      continue;
    }
    // After a breakdown the partner repeats the line; following it then isn't fresh recognition.
    const afterExplain = EXPLAIN.test(history[i - 2]?.content ?? "");
    const prev = history[i - 1]?.role === "assistant" && !afterExplain ? history[i - 1].content : "";
    const reply = history[i + 1]?.role === "assistant" ? history[i + 1].content : "";
    // What the learner said: both transcripts of a mixed turn; [EN] turns are English.
    const english = t.content.startsWith("[EN]");
    const text = t.content.replace(/^\[(EN|ASR-JA|ASR-EN)\]\s*/gm, "");
    const n = normJa(text);

    // Recognition: the Japanese the partner/teacher just said, judged by how the learner answered it.
    const heardText = tagged(prev, ["P", "T", "R"]).join(" ");
    const inLineIds = found(text);
    if (heardText) {
      const heardIds = found(heardText);
      const lost =
        LOST.test(n) ||
        offbaseN.some((o) => refersTo(o, n)) ||
        ((english || /\[ASR-EN\]/.test(t.content)) && EN_QUESTION.test(text));
      for (const w of keyed) {
        // Saying it yourself is a use, below. An ending is tracked for saying it: hearing one proves little.
        if (!heardIds.has(w.id) || inLineIds.has(w.id) || w.form) continue;
        bump(w.id, lost ? "missed" : "heard");
      }
    }

    // Asked in English ("how do I say bag?"): the words the teacher answers with were asked about.
    if ((english || /\[ASR-EN\]/.test(t.content)) && EN_QUESTION.test(text)) {
      const answer = tagged(reply, ["T", "TE", "R"]).join(" ");
      const answerIds = found(answer);
      for (const w of keyed) if (answerIds.has(w.id) || inLineIds.has(w.id)) bump(w.id, "asks");
      continue;
    }
    if (english) continue;

    const repeatTargets = tagged(prev, ["R"]);
    const isRepeat = repeatTargets.some((r) => {
      const nr = normJa(r);
      return nr && (n.includes(nr.slice(0, 6)) || nr.includes(n.slice(0, 6)));
    });
    const rLines = tagged(reply, ["R"]);
    const fix = fixes.find((f) => refersTo(f.said, n));
    const corrected = Boolean(fix) || rLines.length > 0;
    const fixIds = found(fix ? fix.correct : rLines.join(" "));

    const clean = new Set<string>(); // used this line with no correction touching it
    for (const w of keyed) {
      const inLine = inLineIds.has(w.id);
      // Asked in Japanese: 「温めるは何ですか」「温めるってどういう意味」「〜は英語で何ですか」
      if (inLine && w.keys.some((k) => new RegExp(`${esc(k)}${ASK_AFTER}`).test(n))) {
        bump(w.id, "asks");
        continue;
      }
      // Corrected on it: the fix supplies the word and what they said didn't have it (wrong word, missing).
      if (corrected && fixIds.has(w.id) && !inLine) {
        bump(w.id, "slips");
        continue;
      }
      if (!inLine || isRepeat) continue; // a repeat-after-me attempt isn't a use of your own
      // Said it, and no correction touched it: a use. A fix to something else in the sentence (a particle,
      // another word's form) still leaves this word right; a fix that drops or replaces it is a slip.
      if (corrected && !fixIds.has(w.id)) bump(w.id, "slips");
      else bump(w.id, "uses"), clean.add(w.id);
    }
    // A longer ending used right counts a little toward the shorter ones it's built on (ないといけない → ない).
    if (formIds.size && !isRepeat)
      for (const [p, kids] of formsIn(n).implied) if (formIds.has(p) && !inLineIds.has(p) && kids.some((k) => clean.has(k))) bump(p, "implied");
  }
  return out;
}
