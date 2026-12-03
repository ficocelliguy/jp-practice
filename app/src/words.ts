// My words (CURRICULUM.md §5): everything being tracked, grouped by familiarity (struggling / learning /
// confident), with how each word has gone in conversation (uses, corrections, questions, understood/missed when
// heard, quiz answers), last-seen and the last slip. Mark a word hard or known, and write your own memory hook.

import { formName, localDay, post } from "./lesson";

export interface WordInfo {
  id: string;
  kind: string; // produce | incidental | pattern | recognize | form
  text: string;
  reading: string;
  gloss: string;
  box: number;
  hard: boolean;
  due: string;
  last_seen: string | null;
  hook: string;
  hook_source: string;
  seen: number;
  confident: number;
  helped: number;
  corrected: number;
  asked: number;
  misunderstood: number;
  familiarity: number;
  uses: number;
  slips: number;
  asks: number;
  heard: number;
  missed: number;
  quiz_right: number;
  quiz_wrong: number;
  last_outcome: string;
  form?: string;
  formLabel?: string;
  wordId?: string;
  slip: { event: string; at: string } | null;
}

export const fetchWords = (passcode: string) => post<{ words: WordInfo[] }>("/api/words", passcode);
export const updateWord = (
  passcode: string,
  body: { id?: string; word?: string; reading?: string; gloss?: string; action: "hard" | "unhard" | "known" | "hook"; hook?: string },
) => post<{ item: Partial<WordInfo> }>("/api/words/update", passcode, { ...body, today: localDay() });

const SLIP_EN: Record<string, string> = {
  corrected_simple: "small fix",
  corrected_significant: "needed a repeat",
  failed_repeat: "missed a repeat",
  asked: "asked about it",
  avoided: "went around it",
  misunderstood: "didn't catch it",
  missed_hearing: "lost the thread",
  quiz_miss: "missed in a quiz",
};
const KIND_EN: Record<string, string> = { pattern: "pattern", recognize: "to understand", incidental: "picked up" };

type Filter = "struggling" | "learning" | "confident" | "forms" | "all";
/** Familiarity bands (worker/src/familiarity.ts): under 35 is hard, 75+ is known. */
const groupOf = (w: WordInfo): Exclude<Filter, "forms" | "all"> =>
  w.hard || w.familiarity < 35 ? "struggling" : w.familiarity >= 75 ? "confident" : "learning";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const shortDay = (d: string | null) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";

export class WordsDialog {
  private dialog = document.getElementById("words") as HTMLDialogElement;
  private list = document.getElementById("words-list")!;
  private status = document.getElementById("words-status")!;
  private search = document.getElementById("words-search") as HTMLInputElement;
  private filter: Filter = "struggling";
  private words: WordInfo[] = [];

  constructor(private passcode: () => string) {
    document.getElementById("open-words")!.addEventListener("click", () => void this.open());
    document.getElementById("close-words")!.addEventListener("click", () => this.dialog.close());
    this.dialog.addEventListener("click", (e) => e.target === this.dialog && this.dialog.close());
    for (const b of this.dialog.querySelectorAll<HTMLButtonElement>("[data-filter]")) {
      b.addEventListener("click", () => {
        this.filter = b.dataset.filter as Filter;
        this.render();
      });
    }
    this.search.addEventListener("input", () => this.render());
  }

  async open() {
    this.dialog.showModal();
    if (!this.passcode()) {
      this.status.textContent = "Enter the passcode in Settings first.";
      return;
    }
    this.status.textContent = "Loading…";
    try {
      this.words = (await fetchWords(this.passcode())).words;
      this.render();
    } catch (e) {
      this.status.textContent = `Couldn't load your words: ${(e as Error).message}`;
    }
  }

  private render() {
    const words = this.words.filter((w) => w.kind !== "form");
    const forms = this.words.filter((w) => w.kind === "form");
    const counts = { struggling: 0, learning: 0, confident: 0 };
    for (const w of words) counts[groupOf(w)]++;
    for (const b of this.dialog.querySelectorAll<HTMLButtonElement>("[data-filter]")) {
      const f = b.dataset.filter as Filter;
      const n = f === "all" ? words.length : f === "forms" ? forms.length : counts[f];
      b.textContent = `${b.dataset.label} ${n}`;
      b.classList.toggle("on", f === this.filter);
    }
    this.status.textContent = this.words.length ? "" : "Nothing tracked yet. Words show up here after your first graded session.";

    const q = this.search.value.trim().toLowerCase();
    const hit = (w: WordInfo) => !q || [w.text, w.reading, w.gloss, w.hook].some((s) => s?.toLowerCase().includes(q));
    const formsOf = new Map<string, WordInfo[]>();
    for (const f of forms) if (f.wordId) (formsOf.get(f.wordId) ?? formsOf.set(f.wordId, []).get(f.wordId)!).push(f);

    let shown: WordInfo[];
    if (this.filter === "forms") shown = forms.filter(hit).sort((a, b) => a.familiarity - b.familiarity || a.text.localeCompare(b.text));
    else {
      shown = words.filter((w) => (this.filter === "all" || groupOf(w) === this.filter) && hit(w));
      shown.sort((a, b) =>
        this.filter === "struggling" || this.filter === "learning"
          ? a.familiarity - b.familiarity
          : (b.last_seen ?? "").localeCompare(a.last_seen ?? ""),
      );
    }
    this.list.replaceChildren(...shown.slice(0, 300).map((w) => this.row(w, this.filter === "forms" ? [] : formsOf.get(w.id) ?? [])));
    if (shown.length > 300) this.list.append(el("p", "muted", `…and ${shown.length - 300} more. Search to narrow it down.`));
    if (!shown.length && this.words.length) this.list.append(el("p", "muted", "Nothing here."));
  }

  private row(w: WordInfo, forms: WordInfo[]): HTMLElement {
    const li = el("div", `word-row${w.hard ? " hard" : ""}`);
    const head = el("div", "word-head");
    const word = el("span", "word-text ja", w.kind === "form" ? `${w.text}·${formName(w.form ?? "")}` : w.text);
    word.lang = "ja";
    head.append(word);
    if (w.reading && w.reading !== w.text) head.append(Object.assign(el("span", "word-reading", w.reading), { lang: "ja" }));
    if (KIND_EN[w.kind]) head.append(el("span", "word-kind", KIND_EN[w.kind]));
    li.append(head);
    li.append(el("div", "word-gloss", w.kind === "form" ? w.formLabel ?? w.gloss : w.gloss));

    const bar = el("div", "fam");
    const fill = el("div", `fam-fill${w.familiarity < 35 ? " weak" : w.familiarity >= 75 ? " strong" : ""}`);
    fill.style.width = `${w.familiarity}%`;
    bar.append(fill);
    li.append(bar);
    const counts = [
      w.uses && `used ${w.uses}×`,
      w.slips && `corrected ${w.slips}×`,
      w.asks && `asked ${w.asks}×`,
      w.heard && `understood ${w.heard}×`,
      w.missed && `missed ${w.missed}×`,
      w.quiz_right + w.quiz_wrong ? `quiz ${w.quiz_right}/${w.quiz_right + w.quiz_wrong}` : "",
    ].filter(Boolean);
    const meta = [`familiarity ${w.familiarity}`, ...counts, `due ${shortDay(w.due)}`, w.last_seen ? `seen ${shortDay(w.last_seen)}` : ""];
    const slipEvent = w.slip?.event.replace(/^seen_/, "") ?? "";
    if (w.slip) meta.push(`last slip: ${SLIP_EN[slipEvent] ?? slipEvent} (${shortDay(w.slip.at)})`);
    li.append(el("div", "muted", meta.filter(Boolean).join(" · ")));

    if (forms.length) {
      const chips = el("div", "form-chips");
      for (const f of forms.sort((a, b) => a.familiarity - b.familiarity)) {
        chips.append(el("span", `form-chip${f.familiarity < 35 ? " weak" : f.familiarity >= 75 ? " strong" : ""}`, `${formName(f.form ?? "")} ${f.familiarity}`));
      }
      li.append(chips);
    }

    const hook = el("div", "word-hook");
    const showHook = () => {
      hook.replaceChildren();
      if (w.hook) hook.append(el("span", "", `💡 ${w.hook}`), el("span", "muted", w.hook_source === "learner" ? " (yours)" : ""));
    };
    showHook();
    li.append(hook);

    if (w.kind === "pattern" || w.kind === "recognize") return li;
    const actions = el("div", "word-actions");
    const btn = (label: string, fn: () => Promise<void>) => {
      const b = el("button", "", label);
      b.type = "button";
      b.addEventListener("click", async () => {
        b.disabled = true;
        try {
          await fn();
        } catch (e) {
          b.textContent = `Failed: ${(e as Error).message}`;
        }
        b.disabled = false;
      });
      actions.append(b);
      return b;
    };
    const apply = (item: Partial<WordInfo>) => {
      Object.assign(w, { ...item, hard: Boolean(item.hard) });
      this.render();
    };
    btn(w.hard ? "Not hard" : "Mark hard", async () => apply((await updateWord(this.passcode(), { id: w.id, action: w.hard ? "unhard" : "hard" })).item));
    if (w.box < 6) btn("I know this", async () => apply((await updateWord(this.passcode(), { id: w.id, action: "known" })).item));
    if (w.kind !== "form") {
      btn(w.hook ? "Edit hook" : "Add hook", async () => {
        const input = el("input", "hook-input") as HTMLInputElement;
        input.value = w.hook_source === "learner" ? w.hook : "";
        input.placeholder = "Your own memory hook (English sound-alike + image)";
        const save = el("button", "", "Save");
        save.type = "button";
        save.addEventListener("click", async () => {
          save.disabled = true;
          try {
            apply((await updateWord(this.passcode(), { id: w.id, action: "hook", hook: input.value })).item);
          } catch (e) {
            save.textContent = `Failed: ${(e as Error).message}`;
            save.disabled = false;
          }
        });
        hook.replaceChildren(input, save);
        input.focus();
      });
    }
    li.append(actions);
    return li;
  }
}
