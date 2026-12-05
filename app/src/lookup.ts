// Transcript annotations: furigana over kanji, tap a word → meaning, tap a kanji → readings + the
// components it is built from (with what each one means).
//
// Word tokens come from /api/annotate (Claude). Kanji data is a generated KANJIDIC2 + KRADFILE subset
// (pipeline/build-kanji.mjs), loaded on the first kanji lookup.

export interface Token {
  s: string; // surface, as in the line
  r: string; // reading (hiragana), "" when the surface has no kanji
  b: string; // dictionary form when it differs
  g: string; // English gloss
  n: string; // grammar note
}

interface KanjiEntry {
  m: string[];
  on: string[];
  kun: string[];
  s: number;
  g?: number;
  j?: number;
  f?: number;
  r?: number;
  c?: string[];
  t?: TreeNode[];
}
/** KanjiVG piece: a leaf "口" or a branch ["吾", ...pieces]. */
type TreeNode = string | [string, ...TreeNode[]];
const nodeChar = (n: TreeNode) => (Array.isArray(n) ? n[0] : n);
interface PartEntry {
  g: string; // glyph to show (KRADFILE uses stand-ins like 汁 for 氵)
  m: string;
  s: number;
}
interface KanjiData {
  kanji: Record<string, KanjiEntry>;
  parts: Record<string, PartEntry>;
  glyphs?: Record<string, string>;
}

const KANJI_RE = /[\p{Script=Han}々〆ヶ]/u;
const tokensOf = new WeakMap<HTMLElement, Token>();

// ---------- rendering ----------

const toHiragana = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/**
 * Splits a word's reading over its kanji runs, so okurigana stay unannotated:
 * 食べました/たべました → 食(た)べました; お茶/おちゃ → お茶(ちゃ). Falls back to one reading over the whole word.
 */
export function rubySegments(surface: string, reading: string): { text: string; rt?: string }[] {
  if (!reading || !KANJI_RE.test(surface)) return [{ text: surface }];
  const runs = surface.match(/[\p{Script=Han}々〆ヶ]+|[^\p{Script=Han}々〆ヶ]+/gu) ?? [surface];
  const pattern = runs
    .map((run) => (KANJI_RE.test(run) ? "(.+?)" : toHiragana(run).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("");
  const m = new RegExp(`^${pattern}$`, "u").exec(toHiragana(reading));
  if (!m) return [{ text: surface, rt: reading }];
  let g = 1;
  return runs.map((run) => (KANJI_RE.test(run) ? { text: run, rt: m[g++] } : { text: run }));
}

function appendRuby(parent: HTMLElement, text: string, rt?: string) {
  if (!rt) {
    parent.append(text);
    return;
  }
  const ruby = document.createElement("ruby");
  const rtEl = document.createElement("rt");
  rtEl.textContent = rt;
  ruby.append(text, rtEl);
  parent.append(ruby);
}

/** Plain text with each kanji tappable on its own (before or without word annotations). */
export function renderPlain(el: HTMLElement, text: string) {
  el.replaceChildren();
  for (const part of text.split(/([\p{Script=Han}々〆ヶ])/u)) {
    if (!part) continue;
    if (KANJI_RE.test(part) && part.length === 1 && part !== "ヶ") {
      const k = document.createElement("span");
      k.className = "k";
      k.textContent = part;
      el.append(k);
    } else el.append(part);
  }
}

/**
 * Renders a line as tappable words with furigana. Tokens are matched against the original text so the
 * line is never altered: text the tokens don't account for is kept as plain (kanji-tappable) text.
 */
export function renderTokens(el: HTMLElement, text: string, tokens: Token[]) {
  el.replaceChildren();
  let pos = 0;
  const plain = (upTo: number) => {
    if (upTo <= pos) return;
    const span = document.createElement("span");
    renderPlain(span, text.slice(pos, upTo));
    el.append(...span.childNodes);
    pos = upTo;
  };
  for (const t of tokens) {
    if (!t.s) continue;
    const at = text.indexOf(t.s, pos);
    if (at < 0 || at - pos > 8) continue; // token not found nearby: skip it rather than misplace it
    plain(at);
    if (!t.g && !t.r) {
      el.append(t.s); // punctuation
    } else {
      const w = document.createElement("span");
      w.className = "w";
      for (const seg of rubySegments(t.s, t.r)) appendRuby(w, seg.text, seg.rt);
      tokensOf.set(w, t);
      el.append(w);
    }
    pos = at + t.s.length;
  }
  plain(text.length);
}

// ---------- annotate API ----------
/** Natural English for one whole Japanese line. */
export async function translate(text: string, passcode: string): Promise<string> {
  const res = await fetch("/api/translate", {
    method: "POST",
    headers: { "content-type": "application/json", "x-passcode": passcode },
    body: JSON.stringify({ text: text.slice(0, 300) }),
  });
  const data = (await res.json().catch(() => ({}))) as { en?: string; error?: string };
  if (!res.ok || !data.en) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data.en;
}


export async function annotate(lines: string[], passcode: string): Promise<Token[][]> {
  const res = await fetch("/api/annotate", {
    method: "POST",
    headers: { "content-type": "application/json", "x-passcode": passcode },
    body: JSON.stringify({ lines }),
  });
  const data = (await res.json().catch(() => ({}))) as { lines?: Token[][]; error?: string };
  if (!res.ok || !data.lines) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data.lines;
}

// ---------- kanji data ----------

let kanjiData: Promise<KanjiData> | null = null;
function loadKanji(): Promise<KanjiData> {
  kanjiData ??= import("./data/kanji.json").then((m) => (m.default ?? m) as unknown as KanjiData);
  kanjiData.catch(() => (kanjiData = null)); // allow a retry after a network failure
  return kanjiData;
}

// ---------- loanword origins ----------

/** katakana word → "lang|source word|flags" (w = made in Japan, a = shortened), from JMdict (pipeline/build-vocab.mjs). */
let loanData: Promise<Record<string, string>> | null = null;
function loadLoans(): Promise<Record<string, string>> {
  loanData ??= import("./data/loans.json").then((m) => (m.default ?? m) as unknown as Record<string, string>);
  loanData.catch(() => (loanData = null));
  return loanData;
}
const LANG_EN: Record<string, string> = {
  eng: "English", por: "Portuguese", dut: "Dutch", ger: "German", fre: "French", ita: "Italian", spa: "Spanish",
  rus: "Russian", chi: "Chinese", kor: "Korean", lat: "Latin", grc: "Ancient Greek", gre: "Greek", ara: "Arabic",
  per: "Persian", san: "Sanskrit", hin: "Hindi", tha: "Thai", vie: "Vietnamese", ind: "Indonesian", may: "Malay",
  tgl: "Tagalog", fil: "Filipino", haw: "Hawaiian", ain: "Ainu", swe: "Swedish", nor: "Norwegian", dan: "Danish",
  fin: "Finnish", pol: "Polish", cze: "Czech", hun: "Hungarian", tur: "Turkish", heb: "Hebrew", yid: "Yiddish",
  epo: "Esperanto", ukr: "Ukrainian", mon: "Mongolian", tib: "Tibetan", afr: "Afrikaans",
};
/** "From English: card", "Japan-made English (salary + man)", "From Portuguese: pão". Null for non-loans. */
export async function loanOrigin(word: string): Promise<string | null> {
  if (!/^[ァ-ヶー・]+$/.test(word)) return null;
  const entry = (await loadLoans().catch(() => ({}) as Record<string, string>))[word];
  if (!entry) return null;
  const [lang, text, flags] = entry.split("|");
  const name = LANG_EN[lang] ?? lang;
  const how = flags.includes("w") ? `Japan-made ${name}` : flags.includes("a") ? `Shortened from ${name}` : `From ${name}`;
  return text ? `${how}: ${text}` : how;
}

/** The classical (Kangxi) radical for a number: the Kangxi Radicals block is in radical order. */
function kangxi(n: number): string {
  return String.fromCodePoint(0x2f00 + n - 1).normalize("NFKC");
}

/** Side/top forms of classical radicals, as KRADFILE components show them (人 is written 亻 in 休). */
const RADICAL_FORMS: Record<string, string> = {
  人: "亻𠆢", 水: "氵", 手: "扌", 心: "忄", 犬: "犭", 艸: "艹", 辵: "辶", 刀: "刂", 邑: "阝", 阜: "阝",
  火: "灬", 示: "礻", 衣: "衤", 网: "罒", 老: "耂", 小: "⺌",
};
const isRadicalForm = (glyph: string, radical: string) => glyph === radical || (RADICAL_FORMS[radical] ?? "").includes(glyph);

const glyphIndex = new WeakMap<KanjiData, Map<string, string>>();
/** KRADFILE parts by the glyph shown (氵 → water), built once. */
function partsByGlyph(data: KanjiData): Map<string, string> {
  let m = glyphIndex.get(data);
  if (!m) glyphIndex.set(data, (m = new Map(Object.values(data.parts).map((p) => [p.g, p.m]))));
  return m;
}

// ---------- sheet ----------

export interface SheetHooks {
  /** Speaks Japanese text, or returns false when it can't right now (e.g. mid-lesson, mic open). */
  speak(text: string): boolean;
  /** Mark a word hard in My words (added to the review pool if it isn't tracked yet). Resolves to a status line. */
  markHard?(word: { word: string; reading: string; gloss: string }): Promise<string>;
}

export class LookupSheet {
  private root: HTMLElement;
  private body: HTMLElement;
  private backBtn: HTMLButtonElement;
  private stack: (() => void | Promise<void>)[] = [];

  constructor(
    /** Taps on words (.w) and kanji (.k) anywhere inside this element open the sheet. */
    root: HTMLElement,
    private hooks: SheetHooks,
  ) {
    this.root = document.createElement("div");
    this.root.id = "lookup";
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="lookup-backdrop"></div>
      <section class="lookup-panel" role="dialog" aria-modal="true" aria-label="Look up">
        <header>
          <button type="button" class="lookup-back" aria-label="Back">‹ Back</button>
          <button type="button" class="lookup-close" aria-label="Close">✕</button>
        </header>
        <div class="lookup-body"></div>
      </section>`;
    document.body.append(this.root);
    this.body = this.root.querySelector(".lookup-body")!;
    this.backBtn = this.root.querySelector(".lookup-back")!;
    this.root.querySelector(".lookup-backdrop")!.addEventListener("click", () => this.close());
    this.root.querySelector(".lookup-close")!.addEventListener("click", () => this.close());
    this.backBtn.addEventListener("click", () => {
      this.stack.pop();
      this.stack.at(-1)?.();
      this.syncBack();
    });
    document.addEventListener("keydown", (e) => e.key === "Escape" && !this.root.hidden && this.close());

    root.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const w = target.closest<HTMLElement>(".w");
      const token = w && tokensOf.get(w);
      if (token) return this.open(() => this.showWord(token));
      const k = target.closest<HTMLElement>(".k");
      if (k?.textContent) return this.open(() => this.showKanji(k.textContent!));
    });
  }

  private open(view: () => void | Promise<void>) {
    this.stack = [view];
    this.root.hidden = false;
    this.syncBack();
    view();
  }

  private push(view: () => void | Promise<void>) {
    this.stack.push(view);
    this.syncBack();
    view();
  }

  private syncBack() {
    this.backBtn.style.visibility = this.stack.length > 1 ? "visible" : "hidden";
  }

  close() {
    this.root.hidden = true;
    this.stack = [];
  }

  private el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  private kanjiChips(text: string, data?: KanjiData): HTMLElement | null {
    const chars = [...new Set([...text].filter((c) => KANJI_RE.test(c) && c !== "々" && c !== "ヶ"))];
    if (!chars.length) return null;
    const wrap = this.el("div", "chips");
    for (const c of chars) {
      const b = this.el("button", "chip");
      b.type = "button";
      b.lang = "ja";
      b.append(this.el("span", "chip-char", c));
      const m = data?.kanji[c]?.m[0];
      if (m) b.append(this.el("span", "chip-meaning", m));
      b.addEventListener("click", () => this.push(() => this.showKanji(c)));
      wrap.append(b);
    }
    return wrap;
  }

  private async showWord(t: Token) {
    const head = this.el("div", "lookup-word");
    head.lang = "ja";
    for (const seg of rubySegments(t.s, t.r)) appendRuby(head, seg.text, seg.rt);

    const parts: HTMLElement[] = [head];
    if (t.r) parts.push(this.el("div", "lookup-reading", t.r));
    if (t.g) parts.push(this.el("div", "lookup-gloss", t.g));
    const origin = this.el("div", "lookup-origin");
    parts.push(origin);
    void loanOrigin(t.b || t.s).then((o) => o && (origin.textContent = `🌐 ${o}`));
    if (t.b && t.b !== t.s) {
      const base = this.el("div", "lookup-base");
      base.append("Dictionary form: ");
      base.append(Object.assign(this.el("span", undefined, t.b), { lang: "ja" }));
      parts.push(base);
    }
    if (t.n) parts.push(this.el("div", "lookup-note", t.n));

    const speak = this.el("button", "lookup-speak", "🔊 Say it");
    speak.type = "button";
    speak.addEventListener("click", () => {
      if (!this.hooks.speak(t.s)) speak.textContent = "🔊 (pause the lesson to play)";
    });
    parts.push(speak);
    const markHard = this.hooks.markHard;
    if (markHard && /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(t.s) && t.g) {
      const mark = this.el("button", "lookup-speak", "★ Mark as hard");
      mark.type = "button";
      mark.addEventListener("click", async () => {
        mark.disabled = true;
        // The dictionary form is what gets tracked; its reading isn't known here unless the surface is it.
        const word = t.b || t.s;
        mark.textContent = await markHard({ word, reading: t.b && t.b !== t.s ? "" : t.r, gloss: t.g }).catch(
          (e: Error) => `Couldn't save: ${e.message}`,
        );
      });
      parts.push(mark);
    }
    this.body.replaceChildren(...parts);

    // Kanji chips: from the word and its dictionary form, labelled once the data is in.
    const text = t.s + (t.b ?? "");
    if (![...text].some((c) => KANJI_RE.test(c))) return;
    const section = this.el("div", "lookup-section");
    section.append(this.el("h3", undefined, "Kanji"));
    section.append(this.kanjiChips(text)!);
    this.body.append(section);
    const data = await loadKanji().catch(() => undefined);
    if (data && this.stack.at(-1)) section.replaceChildren(this.el("h3", undefined, "Kanji"), this.kanjiChips(text, data)!);
  }

  /** Short meaning for a kanji, a radical shape or a KanjiVG piece, by the glyph shown. */
  private meaningOf(ch: string, data: KanjiData): string {
    const k = data.kanji[ch];
    if (k?.m.length) return k.m.slice(0, 2).join("; ");
    return partsByGlyph(data).get(ch) ?? data.glyphs?.[ch] ?? "";
  }

  /**
   * A piece: glyph over a short meaning. Kanji open on tap; the radical is highlighted.
   * KRADFILE parts arrive as stand-ins (化 for 亻), so they are shown by their real glyph and meaning.
   */
  private tile(ch: string, data: KanjiData, radical: string, kradPart = false): HTMLElement {
    const part = kradPart ? data.parts[ch] : undefined;
    const glyph = part?.g ?? ch;
    const tappable = Boolean(data.kanji[glyph]);
    const t = this.el(tappable ? "button" : "span", "tile");
    if (tappable) {
      (t as HTMLButtonElement).type = "button";
      t.addEventListener("click", () => this.push(() => this.showKanji(glyph)));
    }
    if (radical && (ch === radical || isRadicalForm(glyph, radical))) {
      t.classList.add("tile-radical");
      t.title = "radical";
    }
    t.append(Object.assign(this.el("span", "tile-glyph", glyph), { lang: "ja" }), this.el("span", "tile-meaning", part?.m ?? (this.meaningOf(glyph, data) || "–")));
    return t;
  }

  private kanjiHeader(c: string, k: KanjiEntry | undefined): HTMLElement {
    const head = this.el("div", "lookup-kanji-head");
    head.append(Object.assign(this.el("div", "lookup-kanji", c), { lang: "ja" }));
    const meta = this.el("div", "lookup-kanji-meta");
    meta.append(this.el("div", "lookup-gloss", k ? k.m.join(", ") : "Not in the offline dictionary"));
    if (k) {
      const facts = [`${k.s} strokes`, k.g ? (k.g <= 6 ? `grade ${k.g}` : k.g === 8 ? "jōyō" : "name kanji") : "", k.j ? `old JLPT ${k.j}` : ""];
      meta.append(this.el("div", "muted", facts.filter(Boolean).join(" · ")));
      const readings = this.el("div", "lookup-readings");
      readings.lang = "ja";
      if (k.on.length) {
        const line = this.el("div");
        line.append(this.el("span", "reading-label", "On"), k.on.join("、"));
        readings.append(line);
      }
      if (k.kun.length) {
        const line = this.el("div");
        line.append(this.el("span", "reading-label", "Kun"));
        k.kun.forEach((r, i) => {
          if (i) line.append("、");
          const [stem, oku] = r.split(".");
          line.append(stem);
          if (oku) line.append(this.el("span", "okurigana", oku));
        });
        readings.append(line);
      }
      meta.append(readings);
    }
    head.append(meta);
    return head;
  }

  private async showKanji(c: string) {
    this.body.replaceChildren(this.el("p", "muted", "Loading…"));
    let data: KanjiData;
    try {
      data = await loadKanji();
    } catch {
      this.body.replaceChildren(this.el("p", "muted", "Couldn't load the kanji dictionary. Check the connection and tap again."));
      return;
    }
    const k = data.kanji[c];
    const out: HTMLElement[] = [this.kanjiHeader(c, k)];
    if (!k) {
      this.body.replaceChildren(...out);
      return;
    }
    const radical = k.r ? kangxi(k.r) : "";

    // Larger pieces (KanjiVG): 語 = 言 + 吾, then 吾 = 五 + 口 on the next line, two levels deep.
    if (k.t?.length) {
      const section = this.el("div", "lookup-section");
      section.append(this.el("h3", undefined, "Made of"));
      const addLine = (whole: string, pieces: TreeNode[], depth: number) => {
        // One piece isn't a split (KanjiVG notes 口 inside 言); only show real combinations.
        if (pieces.length < 2 && depth > 0) return;
        const line = this.el("div", "formula");
        line.style.paddingLeft = `${depth * 1.2}em`;
        line.append(Object.assign(this.el("span", "formula-whole", whole), { lang: "ja" }), this.el("span", "formula-op", "="));
        pieces.forEach((n, i) => {
          if (i) line.append(this.el("span", "formula-op", "+"));
          line.append(this.tile(nodeChar(n), data, radical));
        });
        section.append(line);
        if (depth < 2) for (const n of pieces) if (Array.isArray(n)) addLine(n[0], n.slice(1) as TreeNode[], depth + 1);
      };
      addLine(c, k.t, 0);
      out.push(section);
    }

    // Smallest parts (KRADFILE), the radical first and marked.
    const comps = (k.c ?? []).filter((p) => p !== c);
    const isRad = (p: string) => Boolean(radical) && (p === radical || isRadicalForm(data.parts[p]?.g ?? p, radical));
    comps.sort((a, b) => Number(isRad(b)) - Number(isRad(a)));
    const section = this.el("div", "lookup-section");
    section.append(this.el("h3", undefined, k.t?.length ? "Radical & basic parts" : "Built from"));
    if (comps.length) {
      const row = this.el("div", "tiles");
      for (const p of comps) row.append(this.tile(p, data, radical, true));
      section.append(row);
    } else section.append(this.el("p", "muted", "This kanji is a basic part itself."));
    if (radical && !comps.some(isRad)) {
      const rm = this.meaningOf(radical, data);
      section.append(this.el("p", "muted", `Radical: ${radical}${rm ? ` (${rm})` : ""}`));
    }
    out.push(section);
    this.body.replaceChildren(...out);
  }
}
