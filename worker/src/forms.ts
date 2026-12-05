// Verb and adjective endings (CURRICULUM.md §3a, §5). An ending (て, ません, たほうがいい…) is one skill, whatever
// word it goes on: 食べて and 行って are both practice of the て form. So each ending is tracked as its own item,
// credited when you use it with any verb or adjective, and a lesson practises one across several words.
// Item ids: 'f:<form>', e.g. 'f:te', 'f:hougaii', 'f:i-neg'.
//
// The exception is a conjugation you can't work out from the rule, which you have to learn like a word of its
// own: する's して/した/しない/できる, 来る's 来て/来た/こない/来られる, 行く's 行って/行った, ある's ない, いい's
// よくない/よかった/よくて. Each is its own item, shown as that word: 'f:<word id>#<form>', e.g. 'f:来る|くる#te'
// (来て). Their ます-stem forms (します, 来ます, したい) take the standard ending, so they count toward it.
//
// A longer ending contains shorter ones: 食べないといけない is "must", built on ない. Using it is a full use of
// "must" and a small boost (`implied`) for ない; when the shorter one is an irregular word form (来てください
// holds 来て), saying it right is a full use of that word too.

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

/** Base forms, then combinations built on them (〜ています, 〜てください, 〜たことがあります…). */
export const VERB_BASE = ["masu", "masen", "mashita", "te", "nai", "ta", "tai", "pot"] as const;
export const VERB_COMBOS = [
  "masendeshita", "masenka", "mashou", "teiru", "tekudasai", "temoii", "tekara", "temiru", "temoraeru", "teshimau",
  "naidekudasai", "takotogaaru", "taato", "tara", "hougaii", "naihougaii", "nakereba", "tewaikenai",
] as const;
export const VERB_FORMS = [...VERB_BASE, ...VERB_COMBOS] as const;
export const I_FORMS = ["i-neg", "i-past", "i-te"] as const;
export const NA_FORMS = ["na-neg", "na-past", "na-te"] as const;
export type FormKey = (typeof VERB_BASE)[number] | (typeof VERB_COMBOS)[number] | (typeof I_FORMS)[number] | (typeof NA_FORMS)[number];
export const ALL_FORMS: FormKey[] = [...VERB_FORMS, ...I_FORMS, ...NA_FORMS];

/** The order new endings are brought in: the everyday polite ones first, the longer constructions later. */
export const LEARN_ORDER: FormKey[] = [
  "masu", "masen", "mashita", "tai", "i-neg", "na-neg", "tekudasai", "i-past", "na-past", "masendeshita", "mashou",
  "masenka", "te", "temoii", "teiru", "nai", "naidekudasai", "ta", "takotogaaru", "i-te", "na-te", "tekara", "taato",
  "temiru", "pot", "temoraeru", "tara", "hougaii", "naihougaii", "nakereba", "tewaikenai", "teshimau",
];

/** Each ending: short name, an example on 食べる / 高い / 静か, and what it's for. */
export const FORM_INFO: Record<FormKey, { short: string; ex: string; en: string }> = {
  masu: { short: "ます", ex: "食べます", en: "polite: do / will do" },
  masen: { short: "ません", ex: "食べません", en: "polite: don't" },
  mashita: { short: "ました", ex: "食べました", en: "polite past: did (also ませんでした: didn't)" },
  masendeshita: { short: "ませんでした", ex: "食べませんでした", en: "polite past: didn't" },
  masenka: { short: "ませんか", ex: "食べませんか", en: "won't you ~? (an invitation)" },
  mashou: { short: "ましょう", ex: "食べましょう", en: "let's ~ / shall I ~?" },
  te: { short: "て", ex: "食べて、…", en: "joining actions: do ~ and …" },
  teiru: { short: "ています", ex: "食べています", en: "is doing / ongoing state" },
  tekudasai: { short: "てください", ex: "食べてください", en: "please do ~" },
  temoii: { short: "てもいいですか", ex: "食べてもいいですか", en: "may I ~? / it's OK to ~" },
  tekara: { short: "てから", ex: "食べてから", en: "after doing ~" },
  temiru: { short: "てみる", ex: "食べてみたい", en: "try ~ (and see)" },
  temoraeru: { short: "てもらえますか", ex: "見てもらえますか", en: "could you ~ for me?" },
  teshimau: { short: "てしまう", ex: "忘れてしまいました, 食べちゃった", en: "ended up ~ / ~ completely (often regret)" },
  nai: { short: "ない", ex: "食べない", en: "plain negative: don't" },
  naidekudasai: { short: "ないでください", ex: "食べないでください", en: "please don't ~" },
  ta: { short: "た", ex: "食べた", en: "plain past: did" },
  takotogaaru: { short: "たことがあります", ex: "食べたことがあります", en: "have done ~ before" },
  taato: { short: "た後で", ex: "食べた後で", en: "after ~ed" },
  tai: { short: "たい", ex: "食べたいです", en: "want to ~" },
  tara: { short: "たら", ex: "食べたら", en: "if / when ~" },
  hougaii: { short: "たほうがいい", ex: "食べたほうがいい", en: "should ~ / had better ~" },
  naihougaii: { short: "ないほうがいい", ex: "食べないほうがいい", en: "shouldn't ~ / had better not ~" },
  nakereba: { short: "なければなりません", ex: "食べなければなりません, 食べないといけない", en: "must ~ / have to ~" },
  tewaikenai: { short: "てはいけません", ex: "食べてはいけません, 食べちゃだめ", en: "must not ~" },
  pot: { short: "られる / える", ex: "食べられます, 飲めます", en: "can ~" },
  "i-neg": { short: "くない", ex: "高くないです", en: "not ~ (い-adjective)" },
  "i-past": { short: "かった", ex: "高かったです", en: "was ~ (い-adjective)" },
  "i-te": { short: "くて", ex: "高くて、…", en: "~ and … (い-adjective)" },
  "na-neg": { short: "じゃない", ex: "静かじゃないです", en: "not ~ (な-adjective)" },
  "na-past": { short: "でした", ex: "静かでした", en: "was ~ (な-adjective)" },
  "na-te": { short: "で", ex: "静かで、…", en: "~ and … (な-adjective)" },
};

/** Conjugation classes with endings: verbs (ichidan, godan, 来る, する) and adjectives. */
export const isVerb = (cls: string) => cls === "v1" || cls === "v5" || cls === "vk" || cls === "vs";

export function formsFor(cls: string): FormKey[] {
  return isVerb(cls) ? [...VERB_FORMS] : cls === "i" ? [...I_FORMS] : cls === "na" ? [...NA_FORMS] : [];
}

/** Forms on the ます stem: regular even for する and 来る once you know the stem (します, 来ます, したい). */
const MASU_STEM: FormKey[] = ["masu", "masen", "mashita", "tai"];

/**
 * A conjugation you can't get from the rule, so it's learned per word: する itself (its compounds, 散歩する,
 * follow once you know it) and 来る (て, た, ない, can-do), 行く's て/た forms, ある's ない, and いい (よくない,
 * かっこよかった). Only base forms: a combination (来てください, 行ったことがあります) is practice of that ending,
 * on whatever word, and of the irregular form inside it (see PARENTS).
 */
export function isIrregular(word: string, reading: string, cls: string, form: FormKey): boolean {
  if ((VERB_COMBOS as readonly string[]).includes(form) || MASU_STEM.includes(form)) return false;
  if (cls === "vk") return true;
  if (cls === "vs") return word === "する";
  if (cls === "i") return /(いい|良い)$/.test(word) || reading.endsWith("いい");
  if (word === "行く" || (cls === "v5" && reading === "いく")) return form === "te" || form === "ta";
  if (word === "ある") return form === "nai" || form === "pot";
  return false;
}

/** The item a word's form counts toward: the ending's own, or the word's for an irregular one. Null: no such form. */
export function formItemId(word: string, form: FormKey, reading = ""): string | null {
  const e = entryOf(word, reading);
  if (!e || !formsFor(e[4]).includes(form)) return null;
  return isIrregular(word, e[1], e[4], form) ? `f:${e[0]}#${form}` : `f:${form}`;
}

/** 'f:te' → {form}; 'f:来る|くる#te' → {form, wordId, word, reading}. */
export function parseFormId(id: string): { form: FormKey; wordId?: string; word?: string; reading?: string } | null {
  const m = /^f:(?:(.+)#)?([\w-]+)$/.exec(id);
  if (!m || !ALL_FORMS.includes(m[2] as FormKey)) return null;
  if (!m[1]) return { form: m[2] as FormKey };
  const [word, reading = ""] = m[1].split("|");
  return { form: m[2] as FormKey, wordId: m[1], word, reading };
}

/** Conjugation class of a dictionary word. */
export const classOf = (word: string, reading = "") => entryOf(word, reading)?.[4] ?? "";

/** "て (食べて: 〜てください, …)"; for an irregular item, that word's own form: "て (来て: …)". */
export function formLabel(form: FormKey, word?: string, reading = ""): string {
  const info = FORM_INFO[form];
  const own = word ? conjugate(word, classOf(word, reading))?.[form]?.[0] : undefined;
  return `${info.short} (${own ?? info.ex}: ${info.en})`;
}

/** A word's form, spelled out (来る, て → 来て), or undefined if it has none. */
export function formSpelling(word: string, form: FormKey, reading = ""): string | undefined {
  if (word === "ある" && form === "nai") return "ない"; // left out of conjugate(): it would match everything
  return conjugate(word, classOf(word, reading))?.[form]?.[0];
}

/** What a form item is called in lists: '〜て' for an ending, the form itself for an irregular one (来て). */
export function formText(id: string): string {
  const f = parseFormId(id);
  if (!f) return id;
  if (!f.word) return `〜${FORM_INFO[f.form].short}`;
  return formSpelling(f.word, f.form, f.reading) ?? `${f.word}·${FORM_INFO[f.form].short}`;
}

/** An irregular form's reading (来て → きて). */
export function formReading(id: string): string {
  const f = parseFormId(id);
  if (!f?.word) return "";
  const r = f.reading || entryOf(f.word)?.[1] || "";
  return (f.word === "ある" && f.form === "nai" ? "ない" : conjugate(r, classOf(f.word, f.reading))?.[f.form]?.[0]) ?? "";
}

/** A form item's gloss: the ending's label, or for an irregular form its word's meaning and which form it is
 *  ("come: て form of 来る, joining actions: do ~ and …"). */
export function formGloss(id: string): string {
  const f = parseFormId(id);
  if (!f) return "";
  if (!f.word) return formLabel(f.form);
  const meaning = entryOf(f.word, f.reading)?.[2].split(";")[0] ?? "";
  return `${meaning ? `${meaning}: ` : ""}${FORM_INFO[f.form].short} form of ${f.word} (${FORM_INFO[f.form].en})`;
}

/** The shorter endings a longer one is built on: using the longer one counts a little toward these. */
export const PARENTS: Partial<Record<FormKey, FormKey[]>> = {
  masendeshita: ["masen"],
  masenka: ["masen"],
  mashou: ["masu"],
  teiru: ["te"],
  tekudasai: ["te"],
  temoii: ["te"],
  tekara: ["te"],
  temiru: ["te"],
  temoraeru: ["te"],
  teshimau: ["te"],
  tewaikenai: ["te"],
  naidekudasai: ["nai"],
  naihougaii: ["nai"],
  nakereba: ["nai"],
  takotogaaru: ["ta"],
  taato: ["ta"],
  tara: ["ta"],
  hougaii: ["ta"],
};

const I_ROW: Record<string, string> = { う: "い", く: "き", ぐ: "ぎ", す: "し", つ: "ち", ぬ: "に", ぶ: "び", む: "み", る: "り" };
const A_ROW: Record<string, string> = { う: "わ", く: "か", ぐ: "が", す: "さ", つ: "た", ぬ: "な", ぶ: "ば", む: "ま", る: "ら" };
const E_ROW: Record<string, string> = { う: "え", く: "け", ぐ: "げ", す: "せ", つ: "て", ぬ: "ね", ぶ: "べ", む: "め", る: "れ" };
const TE: Record<string, string> = { う: "って", つ: "って", る: "って", く: "いて", ぐ: "いで", す: "して", ぬ: "んで", ぶ: "んで", む: "んで" };

/** One spelling's forms; null: a spelling this class can't conjugate (not ending as the class expects). */
function conjugate(s: string, cls: string): Partial<Record<FormKey, string[]>> | null {
  /** stem: ます stem; te: て form; nai: ない stem; pot: potential stem (before る/ます) */
  const verb = (stem: string, te: string, nai: string, pot: string): Partial<Record<FormKey, string[]>> => {
    const ta = te.slice(0, -1) + (te.endsWith("で") ? "だ" : "た");
    const chau = te.slice(0, -1) + (te.endsWith("で") ? "じゃ" : "ちゃ"); // 食べちゃった, 飲んじゃう
    return {
      masu: [stem + "ます"],
      masen: [stem + "ません"],
      mashita: [stem + "ました"],
      masendeshita: [stem + "ませんでした"],
      masenka: [stem + "ませんか"],
      mashou: [stem + "ましょう"],
      te: [te],
      teiru: ["いる", "います", "いない", "いません", "いました", "る"].map((e) => te + e),
      tekudasai: [te + "くださ", te + "下さ"],
      temoii: [te + "もいい", te + "も良い", te + "も大丈夫"],
      tekara: [te + "から"],
      temiru: ["みる", "みます", "みたい", "みました", "みて", "見る", "見ます", "見たい", "見ました", "見て"].map((e) => te + e),
      temoraeru: [te + "もらえ", te + "貰え", te + "いただけ", te + "頂け", te + "くれませんか", te + "くれますか"],
      teshimau: [te + "しま", chau + "った", chau + "う", chau + "います", chau + "いました"],
      nai: [nai + "ない", nai + "なかった"],
      naidekudasai: [nai + "ないでくださ", nai + "ないで下さ"],
      ta: [ta],
      takotogaaru: ["ことがあ", "ことはあ", "ことがな", "ことはな", "事があ", "事がな"].map((e) => ta + e),
      taato: [ta + "後", ta + "あと"],
      tai: [stem + "たい", stem + "たく"],
      tara: [ta + "ら"],
      hougaii: [ta + "ほうが", ta + "方が", s + "べき"],
      naihougaii: [nai + "ないほうが", nai + "ない方が", s + "べきではな", s + "べきじゃな"],
      nakereba: ["なければ", "なきゃ", "なくては", "なくちゃ", "ないといけな", "ないとだめ", "ないと駄目"].map((e) => nai + e),
      tewaikenai: [te + "はいけな", te + "はいけません", te + "はだめ", te + "は駄目", chau + "だめ", chau + "いけな"],
      pot: ["る", "ます", "ません", "ない", "ました"].map((e) => pot + e),
    };
  };
  const last = s.slice(-1);
  const body = s.slice(0, -1);
  switch (cls) {
    case "v1":
      return last === "る" ? verb(body, body + "て", body, body + "られ") : null;
    case "v5": {
      if (!I_ROW[last]) return null;
      const iku = /(行|い|ゆ)く$/.test(s); // 行く: 行って, not 行いて
      const forms = verb(body + I_ROW[last], body + (iku ? "って" : TE[last]), body + A_ROW[last], body + E_ROW[last]);
      if (s === "ある") {
        // its negative is plain ない, which would match everything; it has no potential
        delete forms.nai, delete forms.nakereba, delete forms.naidekudasai, delete forms.naihougaii, delete forms.pot;
      }
      return forms;
    }
    case "vk": {
      if (!s.endsWith("る")) return null;
      const k = s.slice(0, -2); // 来る / くる → "" (+ 来 or き/こ)
      const kanji = s.endsWith("来る");
      return verb(k + (kanji ? "来" : "き"), k + (kanji ? "来て" : "きて"), k + (kanji ? "来" : "こ"), k + (kanji ? "来られ" : "こられ"));
    }
    case "vs": {
      const n = s.endsWith("する") ? s.slice(0, -2) : s; // する itself, 勉強する, or the noun 散歩
      return verb(n + "し", n + "して", n + "し", n + "でき");
    }
    case "i": {
      if (last !== "い") return null;
      const stem = s.endsWith("いい") ? s.slice(0, -2) + "よ" : body; // いい → よくない, かっこいい → かっこよかった
      return { "i-neg": [stem + "くない", stem + "くなかった", stem + "くありません"], "i-past": [stem + "かった"], "i-te": [stem + "くて"] };
    }
    case "na":
      return { "na-neg": [s + "じゃな", s + "ではな", s + "じゃありません"], "na-past": [s + "でした", s + "だった"], "na-te": [s + "で"] };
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

/** Which labels a (normalized) line says, given [label, key] pairs: longest key first, each match blanked out.
 *  `sorted`: the keys are already longest first (a big table checked against many lines). */
export function formsSaid<T extends string>(text: string, keys: [T | "", string][], sorted = false): Set<T> {
  let t = text;
  const out = new Set<T>();
  for (const [f, k] of sorted ? keys : [...keys].sort((a, b) => b[1].length - a[1].length)) {
    if (!t.includes(k)) continue;
    if (f) out.add(f);
    t = t.split(k).join("□".repeat(k.length));
  }
  return out;
}

/** The dictionary's verbs and adjectives, with the stem each spelling's forms all contain. */
let conjWords: { word: string; reading: string; cls: string; stems: string[] }[] | null = null;
const HAN = /\p{Script=Han}/u;

/** One key of the form table: the item it credits ("" = decoy), and what saying it also counts toward. */
export interface FormEntry {
  id: string;
  key: string;
  /** irregular word forms said inside it (来てください → 来て): a full use */
  also: string[];
  /** shorter endings it's built on (食べないといけない → ない): a small boost */
  implied: string[];
}

/**
 * The form table for every dictionary verb/adjective that may appear in `text` (hiragana-normalized, as normJa
 * makes it), so a line can be checked for any ending on any word. A key two words' forms share (入れます:
 * 入れる's ます, 入る's can-do) credits neither: it becomes a decoy.
 */
export function formTable(text: string): FormEntry[] {
  conjWords ??= ALL_ENTRIES.filter(([, e]) => formsFor(e[4]).length).map(([word, e]) => ({
    word,
    reading: e[1],
    cls: e[4],
    stems: [word, e[1]].map((s) => (e[4] === "na" ? s : e[4] === "vs" && s.endsWith("する") ? s.slice(0, -2) : s.slice(0, -1))),
  }));
  const byKey = new Map<string, FormEntry[]>();
  for (const w of conjWords) {
    if (!w.stems.some((st) => (!HAN.test(st) && st.length < 2) || text.includes(st))) continue;
    const itemId = (f: FormKey) => (isIrregular(w.word, w.reading, w.cls, f) ? `f:${entryOf(w.word, w.reading)![0]}#${f}` : `f:${f}`);
    for (const [f, key] of formKeys(w.word, w.reading, w.cls)) {
      const parents = f ? (PARENTS[f] ?? []).filter((p) => formsFor(w.cls).includes(p)).map(itemId) : [];
      const e: FormEntry = { id: f && itemId(f), key, also: parents.filter((p) => p.includes("#")), implied: parents.filter((p) => !p.includes("#")) };
      byKey.set(key, [...(byKey.get(key) ?? []), e]);
    }
  }
  return [...byKey].map(([key, es]) => {
    const real = es.filter((e) => e.id);
    return new Set(real.map((e) => e.id)).size === 1 ? real[0] : { id: "", key, also: [], implied: [] };
  });
}

/** An ending to practise this session, and the words to use it with (an irregular item: its own word). */
export interface FormTarget {
  id: string; // form item id
  form: FormKey;
  /** an irregular item's form, spelled out (来て) */
  text?: string;
  words: { word: string; reading: string }[];
}

/** Words (up to 3) that take `form` by the rule, from a list. */
function regularWords(form: FormKey, words: { word: string; reading: string }[]): { word: string; reading: string }[] {
  const out: { word: string; reading: string }[] = [];
  for (const w of words) {
    const e = entryOf(w.word, w.reading);
    if (!e || out.some((o) => o.word === w.word) || formItemId(w.word, form, e[1]) !== `f:${form}`) continue;
    out.push({ word: w.word, reading: e[1] });
    if (out.length >= 3) break;
  }
  return out;
}

/** A form target from its parts, checked against the dictionary; null if it doesn't hold together. */
export function formTarget(id: string, words: { word: string; reading?: string }[]): FormTarget | null {
  const f = parseFormId(id);
  if (!f) return null;
  if (f.wordId) {
    const e = entryOf(f.word!, f.reading);
    if (!e || formItemId(f.word!, f.form, e[1]) !== id) return null;
    return { id, form: f.form, text: formText(id), words: [{ word: f.word!, reading: e[1] }] };
  }
  const ws = regularWords(f.form, words.map((w) => ({ word: w.word, reading: w.reading ?? "" })));
  return ws.length ? { id, form: f.form, words: ws } : null;
}

/**
 * Up to `n` endings to draw out this session, each with words to use it on: due or hard ones first (weakest
 * first), then the next ending in LEARN_ORDER that today's words can take, then an irregular form of one of
 * today's words whose regular ending you've already met. An ending that's due but fits none of today's words
 * uses words you know well instead.
 */
export async function pickForms(db: D1Database, today: string, words: { word: string; reading: string }[], n = 3): Promise<FormTarget[]> {
  const out: FormTarget[] = [];
  const rows = (await db.prepare("SELECT id, due FROM items WHERE kind = 'form' ORDER BY hard DESC, box ASC, due ASC").all<{ id: string; due: string }>()).results;
  const tracked = new Set(rows.map((r) => r.id));
  const has = (id: string) => out.some((o) => o.id === id);
  let familiar: { word: string; reading: string }[] | null = null;
  for (const r of rows.filter((r) => r.due <= today)) {
    if (out.length >= Math.min(2, n)) break; // leave room for one new form
    let t = formTarget(r.id, words);
    if (!t && !parseFormId(r.id)?.wordId) {
      familiar ??= (
        await db
          .prepare("SELECT text AS word, reading FROM items WHERE kind = 'produce' AND familiarity >= 50 ORDER BY familiarity DESC LIMIT 60")
          .all<{ word: string; reading: string }>()
      ).results;
      t = formTarget(r.id, familiar);
    }
    if (t && !has(t.id)) out.push(t);
  }
  if (out.length < n) {
    for (const form of LEARN_ORDER) {
      if (form === "masu" || tracked.has(`f:${form}`) || has(`f:${form}`)) continue; // ます comes up on its own
      const t = formTarget(`f:${form}`, words);
      if (t) {
        out.push(t);
        break;
      }
    }
  }
  if (out.length < n) {
    outer: for (const w of words) {
      const e = entryOf(w.word, w.reading);
      for (const form of formsFor(e?.[4] ?? "")) {
        const id = formItemId(w.word, form, e![1]);
        if (!id?.includes("#") || tracked.has(id) || has(id) || !tracked.has(`f:${form}`)) continue;
        out.push(formTarget(id, [])!);
        break outer;
      }
    }
  }
  return out.slice(0, n);
}
