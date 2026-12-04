// Text-to-speech: Google Cloud voices (via the Worker) or the phone's own voice, one voice per speaker
// tag, lines played strictly in order, with an idle callback.

export type Tag = "P" | "T" | "TE" | "R";
export type Lang = "ja" | "en";
export type Engine = "cloud" | "phone";

const JA_CHAR = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー々〆]/u;
const LATIN_CHAR = /[A-Za-z]/;
const SPEAKABLE = /[\p{L}\p{N}]/u;

/**
 * Split text into runs of Japanese and English so each run gets a voice that can read it.
 * Punctuation, digits and spaces stay with the run they're in. In a Japanese line, short
 * English bits (1–2 words like "OK" or "Wi-Fi") stay with the Japanese voice.
 */
export function splitByLanguage(text: string, base: Lang): { lang: Lang; text: string }[] {
  const runs: { lang: Lang; text: string }[] = [];
  let cur: { lang: Lang; text: string } | null = null;
  for (const ch of text) {
    const lang: Lang | null = JA_CHAR.test(ch) ? "ja" : LATIN_CHAR.test(ch) ? "en" : null;
    if (!cur) cur = { lang: lang ?? base, text: ch };
    else if (lang && lang !== cur.lang) {
      // Digits right before Japanese belong to it: "at 3時" reads 3時 (さんじ), not "three" + 時.
      const digits: string = lang === "ja" ? (cur.text.match(/[0-9０-９][0-9０-９,.]*$/)?.[0] ?? "") : "";
      if (digits) cur.text = cur.text.slice(0, -digits.length);
      runs.push(cur);
      cur = { lang, text: digits + ch };
    } else cur.text += ch;
  }
  if (cur) runs.push(cur);

  const merged: { lang: Lang; text: string }[] = [];
  for (const r of runs) {
    const shortEnglishInJa = base === "ja" && r.lang === "en" && r.text.trim().split(/\s+/).length <= 2;
    const lang = shortEnglishInJa ? "ja" : r.lang;
    const last = merged[merged.length - 1];
    if (last && last.lang === lang) last.text += r.text;
    else merged.push({ lang, text: r.text });
  }
  return merged.map((r) => ({ lang: r.lang, text: r.text.trim() })).filter((r) => SPEAKABLE.test(r.text));
}

/** Below this (0.9), voices are slowed with pauses rather than by stretching the audio. */
const MIN_CLEAR_RATE = 0.9;
/** Longest wait for a cloud clip to download, or to start playing once it has. */
const CLIP_TIMEOUT_MS = 10_000;

/** Split at commas (、，,) into phrases, merging tiny fragments so pauses fall at natural breaks. */
export function splitPhrases(text: string): string[] {
  const letters = (s: string) => (s.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const out: string[] = [];
  for (const p of text.split(/(?<=[、，,;；])/)) {
    if (out.length && (letters(out[out.length - 1]) < 4 || !SPEAKABLE.test(p))) out[out.length - 1] += p;
    else out.push(p);
  }
  const phrases = out.map((p) => p.trim()).filter((p) => SPEAKABLE.test(p));
  return phrases.length ? phrases : [text];
}

export interface VoiceChoice {
  partner: string; // phone: voiceURI ("" = default); cloud: Google voice name
  teacher: string;
  english: string;
  /** cloud only: the partner's voice in scenes with a male partner (falls back to `partner`) */
  partnerMale?: string;
}

export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    const have = speechSynthesis.getVoices();
    if (have.length) return resolve(have);
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, 1500);
  });
}

export interface CloudVoice {
  name: string;
  gender: string;
}

/** Fetch the Google voices the Worker can use. Null when cloud TTS isn't configured. */
export async function loadCloudVoices(passcode: string): Promise<{ ja: CloudVoice[]; en: CloudVoice[] } | null> {
  try {
    const res = await fetch("/api/tts/voices", { headers: { "x-passcode": passcode } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Default picks: a female partner, a male teacher, a second male voice for male partners, and an English
 *  voice matching the teacher. */
export function defaultCloudChoice(v: { ja: CloudVoice[]; en: CloudVoice[] }): Required<VoiceChoice> {
  const best = (list: CloudVoice[], gender: string, ...not: string[]) =>
    list.find((x) => x.gender === gender && !not.includes(x.name))?.name ?? list.find((x) => !not.includes(x.name))?.name ?? "";
  const partner = best(v.ja, "FEMALE");
  const teacher = best(v.ja, "MALE", partner);
  const partnerMale = best(v.ja, "MALE", partner, teacher);
  return { partner, teacher, partnerMale, english: best(v.en, "MALE") };
}

// A Bluetooth link sleeps when idle and clips the first syllables while it wakes (longer after the mic
// held it in call mode). An inaudible hiss keeps it awake; Chrome stops a fully silent output stream.
const WAKE_LEAD_MS = 600;
const SLEEP_AFTER_IDLE_MS = 4000;
const HISS_GAIN = 0.0002; // about -74 dBFS

const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";

/** A long, near-silent WAV, so Chrome treats it as content rather than a short notification sound. */
function focusTrackUrl(): string {
  const rate = 8000;
  const samples = rate * 30;
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const ascii = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  v.setUint32(4, 36 + samples * 2, true);
  ascii(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ascii(36, "data");
  v.setUint32(40, samples * 2, true);
  // Faint noise rather than zeros, in case a fully silent track gets treated as not playing.
  for (let i = 0; i < samples; i++) v.setInt16(44 + i * 2, Math.round((Math.random() * 2 - 1) * 6), true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

export class Speaker {
  private pending = 0;
  private gen = 0; // bumped on cancel so steps from cancelled lines do nothing
  private chain: Promise<void> = Promise.resolve();
  private voices: SpeechSynthesisVoice[] = [];
  private audio: HTMLAudioElement | null = null;
  private clips = new Map<string, Promise<Blob | null>>(); // replays don't re-bill characters
  private ctx: AudioContext | null = null;
  private hiss: { src: AudioBufferSourceNode; since: number } | null = null;
  private sleepTimer: number | undefined;
  private focusTrack: HTMLAudioElement | null = null;
  onFirstAudio: (() => void) | null = null;
  onIdle: (() => void) | null = null;
  onCloudError: ((message: string) => void) | null = null;
  rate = 1;
  engine: Engine = "cloud";
  cloudChoice: VoiceChoice = { partner: "", teacher: "", english: "" };
  /** The current scene's partner ("male" picks cloudChoice.partnerMale, or a lower pitch on the phone voice). */
  partnerGender = "";
  passcode = "";
  cloudChars = 0; // characters sent to Google this page load

  constructor(public choice: VoiceChoice) {}

  setVoices(v: SpeechSynthesisVoice[]): void {
    this.voices = v;
  }

  /** Call inside a user gesture so later audio is allowed to play. */
  unlock(): void {
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    speechSynthesis.speak(u);
    const a = new Audio(SILENT_WAV);
    a.play().catch(() => {});
    this.ctx ??= new AudioContext();
    this.ctx.resume().catch(() => {});
  }

  /**
   * Keep media focus for the whole lesson. Chrome on Android gives clips under 5 s only transient focus, so
   * after each TTS line the car (Android Auto) resumes whatever it was playing. Call inside a user gesture.
   */
  holdFocus(): void {
    if (!this.focusTrack) {
      this.focusTrack = new Audio(focusTrackUrl());
      this.focusTrack.loop = true;
    }
    if (this.focusTrack.paused) this.focusTrack.play().catch(() => {});
  }

  releaseFocus(): void {
    this.focusTrack?.pause();
  }

  /** Start waking the audio output (e.g. Bluetooth) ahead of speech. */
  warmUp(): void {
    clearTimeout(this.sleepTimer);
    const ctx = this.ctx;
    if (!ctx || this.hiss) return;
    ctx.resume().catch(() => {});
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = HISS_GAIN;
    src.connect(gain).connect(ctx.destination);
    src.start();
    this.hiss = { src, since: performance.now() };
  }

  /** Let the audio output sleep. Call before opening the mic. */
  sleep(): void {
    clearTimeout(this.sleepTimer);
    this.hiss?.src.stop();
    this.hiss = null;
  }

  private sleepSoon(): void {
    clearTimeout(this.sleepTimer);
    this.sleepTimer = window.setTimeout(() => this.sleep(), SLEEP_AFTER_IDLE_MS);
  }

  /** Resolves once the output has been awake for WAKE_LEAD_MS. */
  private awake(): Promise<void> {
    this.warmUp();
    const wait = this.hiss ? this.hiss.since + WAKE_LEAD_MS - performance.now() : 0;
    return wait > 0 ? new Promise((r) => setTimeout(r, wait)) : Promise.resolve();
  }

  get speaking(): boolean {
    return this.pending > 0;
  }

  get usingCloud(): boolean {
    return this.engine === "cloud" && Boolean(this.cloudChoice.partner && this.cloudChoice.teacher);
  }

  /**
   * Speak one line. Mixed-language lines are split so each part is read by a voice for its language.
   * Slow speech keeps words at a clear speed (stretching below ~0.9× sounds choppy) and gets its
   * slowness from pauses between phrases instead. The rate setting is for Japanese practice only:
   * English is always read at normal speed, without added pauses.
   */
  speak(tag: Tag, text: string): void {
    const wanted = tag === "R" ? this.rate * 0.85 : this.rate;
    const rate = Math.max(MIN_CLEAR_RATE, wanted);
    const gapMs = Math.round(Math.max(0, MIN_CLEAR_RATE - wanted) * 1600); // 0.6 → 480 ms between phrases
    for (const run of splitByLanguage(text, tag === "TE" ? "en" : "ja")) {
      if (run.lang === "en") {
        this.enqueue(tag, run.lang, run.text, 1);
        continue;
      }
      // Pauses go between phrases only: one after the last would just delay the mic.
      const phrases = gapMs ? splitPhrases(run.text) : [run.text];
      phrases.forEach((phrase, i) => {
        if (i) this.enqueuePause(gapMs);
        this.enqueue(tag, run.lang, phrase, rate);
      });
    }
  }

  /** Queue a short rising two-note chime, e.g. for a right answer. */
  chime(): void {
    this.enqueueStep(async () => {
      const ctx = this.ctx;
      if (!ctx) return;
      await this.awake();
      const t = ctx.currentTime;
      const gain = ctx.createGain();
      gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0.0001, t);
      for (const [i, freq] of [880, 1320].entries()) {
        const start = t + i * 0.12;
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = freq;
        osc.connect(gain);
        // Ramp each note in and out; a hard start or stop clicks.
        gain.gain.exponentialRampToValueAtTime(0.25, start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.11);
        osc.start(start);
        osc.stop(start + 0.12);
      }
      await new Promise((r) => setTimeout(r, 260));
    });
  }

  private enqueuePause(ms: number): void {
    this.enqueueStep(() => new Promise<void>((r) => setTimeout(r, ms)));
  }

  private enqueueStep(step: () => Promise<void>): void {
    const gen = this.gen;
    this.pending++;
    this.chain = this.chain
      .then(() => (gen === this.gen ? step() : undefined))
      .catch(() => {})
      .then(() => {
        if (gen !== this.gen) return;
        this.pending = Math.max(0, this.pending - 1);
        if (this.pending === 0) {
          this.sleepSoon();
          this.onIdle?.();
        }
      });
  }

  private enqueue(tag: Tag, lang: Lang, text: string, rate: number): void {
    const gen = this.gen;
    // Start fetching cloud audio now, so later sentences are ready by the time earlier ones finish.
    const cloudVoice = lang === "en" ? this.cloudChoice.english : tag === "P" ? this.partnerCloudVoice : this.cloudChoice.teacher;
    const clip = this.usingCloud && cloudVoice ? this.fetchClip(text, cloudVoice, rate) : null;
    this.pending++;
    this.chain = this.chain
      .then(async () => {
        if (gen !== this.gen) return;
        const blob = clip ? await clip : null;
        await this.awake();
        if (gen !== this.gen) return;
        if (blob) await this.playBlob(blob, gen);
        else await this.playPhone(tag, lang, text, rate, gen);
      })
      .catch(() => {})
      .then(() => {
        if (gen !== this.gen) return;
        this.pending = Math.max(0, this.pending - 1);
        if (this.pending === 0) {
          this.sleepSoon();
          this.onIdle?.();
        }
      });
  }

  private get partnerCloudVoice(): string {
    return (this.partnerGender === "male" && this.cloudChoice.partnerMale) || this.cloudChoice.partner;
  }

  private fetchClip(text: string, voice: string, rate: number): Promise<Blob | null> {
    const key = `${voice}|${rate}|${text}`;
    let p = this.clips.get(key);
    if (!p) {
      this.cloudChars += text.length;
      p = fetch("/api/tts", {
        method: "POST",
        headers: { "content-type": "application/json", "x-passcode": this.passcode },
        body: JSON.stringify({ text, voice, rate }),
        signal: AbortSignal.timeout(CLIP_TIMEOUT_MS), // a stalled clip falls back to the phone voice
      })
        .then(async (res) => {
          if (res.ok) return res.blob();
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          this.onCloudError?.(err.error ?? `HTTP ${res.status}`);
          return null;
        })
        .catch((e: Error) => {
          this.onCloudError?.(e.message);
          return null;
        });
      p.then((b) => b || this.clips.delete(key));
      this.clips.set(key, p);
      if (this.clips.size > 200) this.clips.delete(this.clips.keys().next().value!);
    }
    return p;
  }

  private firstAudio(gen: number): void {
    if (gen !== this.gen) return;
    const cb = this.onFirstAudio;
    this.onFirstAudio = null;
    cb?.();
  }

  private playBlob(blob: Blob, gen: number): Promise<void> {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const a = new Audio(url);
      this.audio = a;
      // Watchdog: a clip that never starts, or never reports its end, mustn't freeze the queue.
      let watchdog = setTimeout(() => done(), CLIP_TIMEOUT_MS);
      const done = () => {
        clearTimeout(watchdog);
        URL.revokeObjectURL(url);
        if (this.audio === a) this.audio = null;
        resolve();
      };
      a.onplaying = () => {
        this.firstAudio(gen);
        clearTimeout(watchdog);
        const left = Number.isFinite(a.duration) ? (a.duration - a.currentTime) * 1000 : 30_000;
        watchdog = setTimeout(() => done(), left + 3000);
      };
      a.onended = done;
      a.onerror = done;
      a.onpause = () => a.ended || done(); // cancel() pauses
      a.play().catch(done);
    });
  }

  private playPhone(tag: Tag, lang: Lang, text: string, rate: number, gen: number): Promise<void> {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang === "en" ? "en-US" : "ja-JP";
      const uri = lang === "en" ? this.choice.english : tag === "P" ? this.choice.partner : this.choice.teacher;
      const voice = this.voices.find((v) => v.voiceURI === uri);
      if (voice) u.voice = voice;
      u.rate = rate;
      // A different pitch keeps partner and teacher distinguishable with Android's single ja voice.
      u.pitch = tag !== "P" ? 0.85 : this.partnerGender === "male" ? 0.7 : 1;
      // Android sometimes never fires onend (or onerror): give up after a generous estimate of the length.
      const watchdog = setTimeout(() => finish(), 4000 + (text.length * 300) / rate);
      const finish = () => {
        clearTimeout(watchdog);
        resolve();
      };
      u.onstart = () => this.firstAudio(gen);
      u.onend = finish;
      u.onerror = finish;
      speechSynthesis.speak(u);
    });
  }

  cancel(): void {
    this.gen++;
    this.pending = 0;
    this.chain = Promise.resolve();
    this.audio?.pause();
    this.audio = null;
    speechSynthesis.cancel();
    this.sleepSoon(); // not at once: cancel is often followed by more speech
  }
}
