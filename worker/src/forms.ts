// Verb and adjective form families (CURRICULUM.md §3a, §5). Knowing 食べます doesn't mean you can say 食べて
// or 食べた, so each verb/adjective also gets one tracked item per form family, scheduled like a word.
// Item ids: 'f:<word id>#<form>', e.g. 'f:食べる|たべる#te'.

import vocabIndex from "../../curriculum/vocab-index.json";
import vocabHomographs from "../../curriculum/vocab-homographs.json";

/** [id, reading, gloss, hook, class ("v1" | "v5" | "vk" | "vs" | "i" | "na" | ""), pri, jlpt, English loan (0-2), origin "lang|word|flags"] */
export type IndexEntry = [string, string, string, string, string, number, number, number, string];
export const VOCAB = vocabIndex as unknown as Record<string, IndexEntry>;
const HOMOGRAPHS = vocabHomographs as unknown as Record<string, IndexEntry>;

/** A dictionary word's entry; the reading picks between homographs (辛い: からい spicy, つらい painful). */
export const entryOf = (word: string, reading = ""): IndexEntry | undefined => HOMOGRAPHS[`${word}|${reading}`] ?? VOCAB[word];

/** Every dictionary entry as [word, entry], homographs' other readings included. */
export const ALL_ENTRIES: [string, IndexEntry][] = [
  ...Object.entries(VOCAB),
  ...Object.values(HOMOGRAPHS).map((e): [string, IndexEntry] => [e[0].split("|")[0], e]),
];

export const VERB_FORMS = ["masu", "masen", "mashita", "te", "nai", "ta", "tai"] as const;
export const ADJ_FORMS = ["neg", "past", "te"] as const;
export type FormKey = (typeof VERB_FORMS)[number] | (typeof ADJ_FORMS)[number];
export const ALL_FORMS = [...new Set<string>([...VERB_FORMS, ...ADJ_FORMS])] as FormKey[];

/** Short label, with an example on 食べる / 高い / 静か, for the prompt and the app. */
/** Conjugation classes with form families: verbs (ichidan, godan, 来る, する) and adjectives. */
export const isVerb = (cls: string) => cls === "v1" || cls === "v5" || cls === "vk" || cls === "vs";

export const FORM_LABEL: Record<"v" | "i" | "na", Partial<Record<FormKey, string>>> = {
  v: {
    masu: "ます (食べます)",
    masen: "ません (食べません)",
    mashita: "ました (食べました)",
    te: "て (食べて: 〜てください, 〜てから, 〜ています)",
    nai: "ない (食べない: 〜ないでください, 〜なければ)",
    ta: "た (食べた: 〜たことがあります, 〜たら, 〜た後で)",
    tai: "たい (食べたいです)",
  },
  i: { neg: "くない (高くないです)", past: "かった (高かったです)", te: "くて (高くて、…)" },
  na: { neg: "じゃない (静かじゃないです)", past: "でした (静かでした)", te: "で (静かで、…)" },
};

export function formsFor(cls: string): FormKey[] {
  return isVerb(cls) ? [...VERB_FORMS] : cls === "i" || cls === "na" ? [...ADJ_FORMS] : [];
}

export const formId = (wordId: string, form: FormKey) => `f:${wordId}#${form}`;

/** 'f:食べる|たべる#te' → {wordId, word, reading, form}. */
export function parseFormId(id: string): { wordId: string; word: string; reading: string; form: FormKey } | null {
  const m = /^f:(.+)#(\w+)$/.exec(id);
  if (!m || !ALL_FORMS.includes(m[2] as FormKey)) return null;
  const [word, reading = ""] = m[1].split("|");
  return { wordId: m[1], word, reading, form: m[2] as FormKey };
}

/** Conjugation class of a dictionary word. */
export const classOf = (word: string, reading = "") => entryOf(word, reading)?.[4] ?? "";

export function formLabel(word: string, form: FormKey): string {
  const cls = classOf(word);
  return FORM_LABEL[isVerb(cls) ? "v" : (cls as "i" | "na")]?.[form] ?? form;
}

const I_ROW: Record<string, string> = { う: "い", く: "き", ぐ: "ぎ", す: "し", つ: "ち", ぬ: "に", ぶ: "び", む: "み", る: "り" };
const A_ROW: Record<string, string> = { う: "わ", く: "か", ぐ: "が", す: "さ", つ: "た", ぬ: "な", ぶ: "ば", む: "ま", る: "ら" };
const TE: Record<string, string> = { う: "って", つ: "って", る: "って", く: "いて", ぐ: "いで", す: "して", ぬ: "んで", ぶ: "んで", む: "んで" };

/** One spelling's forms; null: a spelling this class can't conjugate (not ending as the class expects). */
function conjugate(s: string, cls: string): Partial<Record<FormKey, string[]>> | null {
  const verb = (stem: string, te: string, nai: string): Partial<Record<FormKey, string[]>> => ({
    masu: [stem + "ます"],
    masen: [stem + "ません"],
    mashita: [stem + "ました"],
    te: [te],
    nai: [nai + "ない", nai + "なかった"],
    ta: [te.slice(0, -1) + (te.endsWith("で") ? "だ" : "た")],
    tai: [stem + "たい", stem + "たく"],
  });
  const last = s.slice(-1);
  const body = s.slice(0, -1);
  switch (cls) {
    case "v1":
      return last === "る" ? verb(body, body + "て", body) : null;
    case "v5": {
      if (!I_ROW[last]) return null;
      const iku = /(行|い|ゆ)く$/.test(s); // 行く: 行って, not 行いて
      const forms = verb(body + I_ROW[last], body + (iku ? "って" : TE[last]), body + A_ROW[last]);
      if (s === "ある") delete forms.nai; // its negative is plain ない, which would match everything
      return forms;
    }
    case "vk": {
      if (!s.endsWith("る")) return null;
      const k = s.slice(0, -2); // 来る / くる → "" (+ 来 or き/こ)
      const kanji = s.endsWith("来る");
      return verb(k + (kanji ? "来" : "き"), k + (kanji ? "来て" : "きて"), k + (kanji ? "来" : "こ"));
    }
    case "vs": {
      const n = s.endsWith("する") ? s.slice(0, -2) : s; // する itself, 勉強する, or the noun 散歩
      return verb(n + "し", n + "して", n + "し");
    }
    case "i": {
      if (last !== "い") return null;
      const stem = s.endsWith("いい") ? s.slice(0, -2) + "よ" : body; // いい → よくない, かっこいい → かっこよかった
      return { neg: [stem + "くない", stem + "くなかった", stem + "くありません"], past: [stem + "かった"], te: [stem + "くて"] };
    }
    case "na":
      return { neg: [s + "じゃな", s + "ではな", s + "じゃありません"], past: [s + "でした", s + "だった"], te: [s + "で"] };
  }
  return null;
}

/**
 * Strings in a transcript that show each form of a verb/adjective was said, for both its written form and its
 * reading, as [form, key] pairs. A pair with form "" is a decoy: a longer form that contains a shorter one's key
 * (静かです contains 静かで, 食べたい contains 食べた), so matching longest first and blanking each match
 * credits the right form. Kana-only keys need 3 characters, so みて doesn't match inside other words.
 */
export function formKeys(word: string, reading: string, cls: string): [FormKey | "", string][] {
  const out = new Map<string, FormKey | "">();
  for (const s of new Set([word, reading])) {
    const forms = s && conjugate(s, cls);
    if (!forms) continue;
    for (const [f, keys] of Object.entries(forms) as [FormKey, string[]][]) for (const k of keys) out.set(k, f);
    if (cls === "na") for (const d of ["です", "だ", "な", "に"]) if (!out.has(s + d)) out.set(s + d, "");
  }
  return [...out].filter(([k]) => /\p{Script=Han}/u.test(k) || k.length >= 3).map(([k, f]) => [f, k]);
}

/** Which forms a (normalized) line says, given formKeys' pairs: longest key first, each match blanked out. */
export function formsSaid(text: string, keys: [FormKey | "", string][]): Set<FormKey> {
  let t = text;
  const out = new Set<FormKey>();
  for (const [f, k] of [...keys].sort((a, b) => b[1].length - a[1].length)) {
    if (!t.includes(k)) continue;
    if (f) out.add(f);
    t = t.split(k).join("□".repeat(k.length));
  }
  return out;
}

export interface FormTarget {
  id: string; // form item id
  word: string;
  reading: string;
  form: FormKey;
}

export function formTarget(word: string, form: FormKey, reading = ""): FormTarget | null {
  const e = entryOf(word, reading);
  if (!e || !formsFor(e[4]).includes(form)) return null;
  return { id: formId(e[0], form), word, reading: e[1], form };
}

/**
 * Up to `n` forms to draw out this session: due or hard form items first (weakest first), then forms never
 * tracked yet for the given verbs/adjectives (the session's own words), one per word, so a weak family
 * comes back even when the dictionary word is solid.
 */
export async function pickForms(db: D1Database, today: string, words: { word: string; reading: string }[], n = 3): Promise<FormTarget[]> {
  const out: FormTarget[] = [];
  const due = (
    await db
      .prepare("SELECT id FROM items WHERE kind = 'form' AND due <= ?1 ORDER BY hard DESC, box ASC, due ASC LIMIT 10")
      .bind(today)
      .all<{ id: string }>()
  ).results;
  const usedWords = new Set<string>();
  for (const r of due) {
    const f = parseFormId(r.id);
    const t = f && formTarget(f.word, f.form, f.reading);
    if (!t || usedWords.has(t.word)) continue;
    out.push(t);
    usedWords.add(t.word);
    if (out.length >= Math.min(2, n)) break; // leave room for one new form
  }
  const candidates = words.flatMap(({ word, reading }) => {
    const e = entryOf(word, reading);
    return e && formsFor(e[4]).length && !usedWords.has(word) ? [{ word, e }] : [];
  });
  if (out.length < n && candidates.length) {
    const ids = candidates.flatMap(({ e }) => formsFor(e[4]).map((f) => formId(e[0], f)));
    const tracked = new Set<string>();
    for (let i = 0; i < ids.length; i += 90) {
      const chunk = ids.slice(i, i + 90);
      const rows = await db
        .prepare(`SELECT id FROM items WHERE id IN (${chunk.map((_, j) => `?${j + 1}`).join(",")})`)
        .bind(...chunk)
        .all<{ id: string }>();
      for (const r of rows.results) tracked.add(r.id);
    }
    // Rotate through the families so not every session asks for て.
    const offset = Number(today.replace(/-/g, "")) % 7;
    for (const { word, e } of candidates) {
      if (out.length >= n) break;
      const families = formsFor(e[4]).filter((f) => f !== "masu"); // ます comes up on its own
      const fresh = families.filter((f) => !tracked.has(formId(e[0], f)));
      if (!fresh.length) continue;
      const t = formTarget(word, fresh[(offset + out.length) % fresh.length], e[1]);
      if (t) out.push(t), usedWords.add(word);
    }
  }
  return out.slice(0, n);
}
