// Verb and adjective form families (CURRICULUM.md §3a, §5). Knowing 食べます doesn't mean you can say 食べて
// or 食べた, so each verb/adjective also gets one tracked item per form family, scheduled like a word.
// Item ids: 'f:<word id>#<form>', e.g. 'f:食べる|たべる#te'.

import vocabIndex from "../../curriculum/vocab-index.json";

/** [id, reading, gloss, hook, class ("v" | "i" | "na" | ""), pri, jlpt, English loan (0-2), origin "lang|word|flags"] */
export type IndexEntry = [string, string, string, string, string, number, number, number, string];
export const VOCAB = vocabIndex as unknown as Record<string, IndexEntry>;

export const VERB_FORMS = ["masu", "masen", "mashita", "te", "nai", "ta", "tai"] as const;
export const ADJ_FORMS = ["neg", "past", "te"] as const;
export type FormKey = (typeof VERB_FORMS)[number] | (typeof ADJ_FORMS)[number];
export const ALL_FORMS = [...new Set<string>([...VERB_FORMS, ...ADJ_FORMS])] as FormKey[];

/** Short label, with an example on 食べる / 高い / 静か, for the prompt and the app. */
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
  return cls === "v" ? [...VERB_FORMS] : cls === "i" || cls === "na" ? [...ADJ_FORMS] : [];
}

export const formId = (wordId: string, form: FormKey) => `f:${wordId}#${form}`;

/** 'f:食べる|たべる#te' → {wordId, word, form}. */
export function parseFormId(id: string): { wordId: string; word: string; form: FormKey } | null {
  const m = /^f:(.+)#(\w+)$/.exec(id);
  if (!m || !ALL_FORMS.includes(m[2] as FormKey)) return null;
  return { wordId: m[1], word: m[1].split("|")[0], form: m[2] as FormKey };
}

/** Conjugation class of a dictionary word, by surface form. */
export const classOf = (word: string) => VOCAB[word]?.[4] ?? "";

export function formLabel(word: string, form: FormKey): string {
  const cls = classOf(word) as "v" | "i" | "na";
  return FORM_LABEL[cls]?.[form] ?? form;
}

export interface FormTarget {
  id: string; // form item id
  word: string;
  reading: string;
  form: FormKey;
}

export function formTarget(word: string, form: FormKey): FormTarget | null {
  const e = VOCAB[word];
  if (!e || !formsFor(e[4]).includes(form)) return null;
  return { id: formId(e[0], form), word, reading: e[1], form };
}

/**
 * Up to `n` forms to draw out this session: due or hard form items first (weakest first), then forms never
 * tracked yet for the given verbs/adjectives (the session's own words), one per word, so a weak family
 * comes back even when the dictionary word is solid.
 */
export async function pickForms(db: D1Database, today: string, words: string[], n = 3): Promise<FormTarget[]> {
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
    const t = f && formTarget(f.word, f.form);
    if (!t || usedWords.has(t.word)) continue;
    out.push(t);
    usedWords.add(t.word);
    if (out.length >= Math.min(2, n)) break; // leave room for one new form
  }
  const candidates = words.filter((w) => formsFor(classOf(w)).length && !usedWords.has(w));
  if (out.length < n && candidates.length) {
    const ids = candidates.flatMap((w) => formsFor(classOf(w)).map((f) => formId(VOCAB[w][0], f)));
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
    for (const w of candidates) {
      if (out.length >= n) break;
      const families = formsFor(classOf(w)).filter((f) => f !== "masu"); // ます comes up on its own
      const fresh = families.filter((f) => !tracked.has(formId(VOCAB[w][0], f)));
      if (!fresh.length) continue;
      const t = formTarget(w, fresh[(offset + out.length) % fresh.length]);
      if (t) out.push(t), usedWords.add(w);
    }
  }
  return out.slice(0, n);
}
