// Vosk on-device recognizer: the small Japanese and small English models run side by side on the same audio,
// and each phrase keeps whichever result the models were more confident in. Works offline once downloaded.
// Models are built by `npm run models` (pipeline/build-models.mjs) into /models/ as ≤20 MiB parts.

import type { Model } from "vosk-browser";
import { MIC_RATE, MicCapture } from "./mic";
import type { ListenerEvents, SttEngine } from "./stt";

export interface VoskResult {
  text: string;
  /** Mean word confidence, 0..1 (0 when there are no words). */
  conf: number;
}

/** Vosk's Japanese models put spaces between words; drop those between Japanese characters. */
export function joinJapanese(text: string): string {
  const jp = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}ー々、。？！";
  return text.replace(new RegExp(`(?<=[${jp}]) +(?=[${jp}])`, "gu"), "").trim();
}

export function meanConf(words: { conf: number }[] | undefined): number {
  if (!words?.length) return 0;
  return words.reduce((s, w) => s + w.conf, 0) / words.length;
}

/**
 * Which result to keep for a phrase: the higher mean word confidence. English must win by a margin, since the
 * small English model is confidently wrong on Japanese more often than the reverse; `preferEnglish` (the app
 * expects English) flips the margin. Tune with the "vosk" entries in the mic log.
 */
export function pickVosk(ja: VoskResult | null, en: VoskResult | null, preferEnglish = false): { lang: "ja" | "en"; text: string } | null {
  const hasJa = !!ja?.text.trim();
  const hasEn = !!en?.text.trim();
  if (!hasJa && !hasEn) return null;
  if (!hasEn) return { lang: "ja", text: ja!.text };
  if (!hasJa) return { lang: "en", text: en!.text };
  const margin = preferEnglish ? -0.1 : 0.1;
  return en!.conf > ja!.conf + margin ? { lang: "en", text: en!.text } : { lang: "ja", text: ja!.text };
}

// ---------- model files ----------
interface Manifest {
  models: { name: string; lang: "ja" | "en"; bytes: number; parts: string[] }[];
}
const CACHE = "vosk-models";

async function manifest(): Promise<Manifest> {
  const res = await fetch("/models/manifest.json", { cache: "no-cache" });
  if (!res.ok) throw new Error("models not built (run npm run models before deploying)");
  return res.json();
}

/** The model archive, from Cache Storage or downloaded part by part (then cached). */
async function modelBlob(m: Manifest["models"][number], progress?: (bytes: number) => void): Promise<Blob> {
  const cache = await caches.open(CACHE);
  const key = `/models/${m.name}.tar.gz`;
  const hit = await cache.match(key);
  if (hit) {
    progress?.(m.bytes);
    return hit.blob();
  }
  const parts: Blob[] = [];
  let done = 0;
  for (const p of m.parts) {
    const res = await fetch(`/models/${p}`);
    if (!res.ok) throw new Error(`download failed: ${p} (HTTP ${res.status})`);
    const b = await res.blob();
    parts.push(b);
    done += b.size;
    progress?.(done);
  }
  const blob = new Blob(parts, { type: "application/gzip" });
  await cache.put(key, new Response(blob));
  return blob;
}

/** Drop cached archives of models no longer in the manifest (older versions). */
async function prune(m: Manifest) {
  const cache = await caches.open(CACHE);
  const keep = m.models.map((x) => `/models/${x.name}.tar.gz`);
  for (const req of await cache.keys()) if (!keep.some((k) => req.url.endsWith(k))) await cache.delete(req);
}

/** Whether both models are already in Cache Storage. */
export async function voskDownloaded(): Promise<boolean> {
  try {
    const m = await manifest();
    const cache = await caches.open(CACHE);
    for (const x of m.models) if (!(await cache.match(`/models/${x.name}.tar.gz`))) return false;
    return true;
  } catch {
    return false;
  }
}

/** Download both models into Cache Storage (no-op if already there). Reports bytes done of total. */
export async function downloadVosk(progress?: (done: number, total: number) => void): Promise<void> {
  const m = await manifest();
  await prune(m);
  const total = m.models.reduce((s, x) => s + x.bytes, 0);
  const done: number[] = m.models.map(() => 0);
  await Promise.all(
    m.models.map((x, i) =>
      modelBlob(x, (b) => {
        done[i] = b;
        progress?.(done.reduce((s, n) => s + n, 0), total);
      }),
    ),
  );
}

let loading: Promise<{ ja: Model; en: Model }> | null = null;
/** Load both models once; they stay loaded (each in its own worker) for the rest of the visit. */
function loadModels(): Promise<{ ja: Model; en: Model }> {
  loading ??= (async () => {
    const [{ createModel }, m] = await Promise.all([import("vosk-browser"), manifest()]);
    await prune(m);
    const load = async (lang: "ja" | "en") => {
      const entry = m.models.find((x) => x.lang === lang);
      if (!entry) throw new Error(`no ${lang} model in the manifest`);
      // A blob URL is absolute, which vosk-browser's worker needs (relative URLs break: its issue #82).
      const url = URL.createObjectURL(await modelBlob(entry));
      try {
        return await createModel(url);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    const [ja, en] = await Promise.all([load("ja"), load("en")]);
    return { ja, en };
  })();
  loading.catch(() => (loading = null)); // let a later start try again
  return loading;
}

// ---------- engine ----------
type Recognizer = InstanceType<Model["KaldiRecognizer"]>;
/** How long to wait for the other model's result for the same phrase before picking. */
const PAIR_WAIT_MS = 400;

export class VoskEngine implements SttEngine {
  readonly kind = "vosk";
  lang = "ja-JP";
  private mic = new MicCapture();
  private recs: Recognizer[] = [];
  private gen = 0;
  private running = false;

  constructor(private ev: ListenerEvents) {}

  get continuous(): boolean {
    return true;
  }
  set continuous(_: boolean) {
    /* always continuous */
  }
  get active(): boolean {
    return this.running;
  }

  start(): void {
    this.abort();
    const gen = ++this.gen;
    this.running = true;
    this.ev.onStage?.("start");
    void this.open(gen).catch((e) => this.fail(gen, e));
  }

  abort(): void {
    this.gen++;
    this.close();
  }

  private close() {
    this.running = false;
    this.mic.stop();
    for (const r of this.recs) r.remove();
    this.recs = [];
  }

  private fail(gen: number, e: unknown) {
    if (gen !== this.gen) return;
    this.gen++;
    this.close();
    const name = (e as Error)?.name;
    this.ev.onError(name === "NotAllowedError" ? "not-allowed" : `vosk: ${(e as Error)?.message ?? e}`);
    this.ev.onEnd();
  }

  private async open(gen: number) {
    const models = await loadModels();
    if (gen !== this.gen) return;
    const ja = new models.ja.KaldiRecognizer(MIC_RATE);
    const en = new models.en.KaldiRecognizer(MIC_RATE);
    ja.setWords(true);
    en.setWords(true);
    this.recs = [ja, en];

    // Results for the same phrase arrive from each model separately; pair them up, then pick.
    let jaRes: VoskResult | null = null;
    let enRes: VoskResult | null = null;
    let pairTimer: number | undefined;
    let heard = false;
    const pick = () => {
      clearTimeout(pairTimer);
      pairTimer = undefined;
      if (gen !== this.gen) return;
      const preferEnglish = this.lang.startsWith("en");
      const chosen = pickVosk(jaRes, enRes, preferEnglish);
      const detail = `vosk ja(${jaRes?.conf.toFixed(2) ?? "-"}): ${jaRes?.text ?? ""} | en(${enRes?.conf.toFixed(2) ?? "-"}): ${enRes?.text ?? ""}`;
      jaRes = enRes = null;
      if (!chosen) return;
      // Letters per language, like Soniox reports them, so the [EN] rule in main.ts treats both alike.
      const n = (chosen.text.match(/\p{L}/gu) ?? []).length;
      this.ev.onFinal(chosen.lang === "en" ? ` ${chosen.text}` : chosen.text, { langs: { [chosen.lang]: n }, detail });
    };
    const onResult = (lang: "ja" | "en") => (msg: unknown) => {
      if (gen !== this.gen) return;
      const r = (msg as { result: { text: string; result?: { conf: number }[] } }).result;
      const res = { text: lang === "ja" ? joinJapanese(r.text) : r.text.trim(), conf: meanConf(r.result) };
      if (lang === "ja") jaRes = res;
      else enRes = res;
      if (jaRes && enRes) pick();
      else if (res.text && pairTimer === undefined) pairTimer = window.setTimeout(pick, PAIR_WAIT_MS);
    };
    ja.on("result", onResult("ja"));
    en.on("result", onResult("en"));
    // Partials come from the model the app expects (Japanese, unless it asked for English).
    const shown = this.lang.startsWith("en") ? en : ja;
    shown.on("partialresult", (msg) => {
      if (gen !== this.gen) return;
      const raw = (msg as { result: { partial: string } }).result.partial;
      const text = shown === ja ? joinJapanese(raw) : raw;
      if (text && !heard) {
        heard = true;
        this.ev.onStage?.("speech");
      }
      this.ev.onPartial(text);
    });
    for (const r of [ja, en]) r.on("error", (msg) => this.fail(gen, new Error((msg as { error: string }).error)));

    let lastTick = 0;
    await this.mic.start((samples) => {
      if (gen !== this.gen) return;
      ja.acceptWaveformFloat(samples, MIC_RATE);
      en.acceptWaveformFloat(samples, MIC_RATE);
      const now = performance.now();
      if (now - lastTick > 1000) {
        lastTick = now;
        this.ev.onTick?.();
      }
    });
    if (gen !== this.gen) return;
    this.ev.onStage?.("audio");
  }
}
