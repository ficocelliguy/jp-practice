// Thin wrapper over Chrome's Web Speech API recognizer (ja-JP).
// A fresh recognizer is created for every listen cycle: on Android, reusing one is unreliable.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Recognizer = any;

export type SttError = "not-allowed" | "service-not-allowed" | "audio-capture" | "network" | "no-speech" | "aborted" | string;

/** What the recognizer that produced a final can say about it (the Soniox and Vosk engines). */
export interface FinalInfo {
  /** Letters heard per language in this final, e.g. { ja: 5, en: 12 }. */
  langs?: Record<string, number>;
  /** Extra detail for the mic log, e.g. both Vosk results and their scores. */
  detail?: string;
}

export interface ListenerEvents {
  onPartial(text: string): void;
  onFinal(text: string, info?: FinalInfo): void;
  onEnd(): void;
  onError(code: SttError): void;
  /** Progress of one recognizer: "start" → "audio" (mic open) → "sound" → "speech". */
  onStage?(stage: "start" | "audio" | "sound" | "speech"): void;
  /** The engine is alive and hearing audio (the streaming engines, about once a second, even in silence). */
  onTick?(): void;
}

export type RecognizerKind = "phone" | "soniox" | "vosk";

/** A speech recognizer the lesson loop can drive: Chrome's (Listener), Soniox, or Vosk. */
export interface SttEngine {
  readonly kind: RecognizerKind;
  /** "ja-JP", or "en-US" when the app expects English. Soniox and Vosk hear both; for them it's a hint. */
  lang: string;
  /** Soniox and Vosk always stay open between phrases; setting this has no effect on them. */
  continuous: boolean;
  readonly active: boolean;
  start(): void;
  /** Stop immediately, discarding pending audio. No onEnd is delivered for an aborted recognizer. */
  abort(): void;
}

export function sttSupported(): boolean {
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

export class Listener implements SttEngine {
  readonly kind = "phone";
  private rec: Recognizer | null = null;
  /**
   * Keep one recognizer open across pauses. Without it, Android ends the recognizer after every phrase:
   * each restart beeps and leaves ~250 ms where nothing is heard, which chops up quick or paused speech.
   */
  continuous = true;
  /** Recognition language for the next start(): "ja-JP" normally, "en-US" for one English turn. */
  constructor(
    private ev: ListenerEvents,
    public lang = "ja-JP",
  ) {}

  start(): void {
    this.abort();
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const rec: Recognizer = new Ctor();
    rec.lang = this.lang;
    rec.interimResults = true;
    rec.continuous = this.continuous;
    rec.maxAlternatives = 1;
    // Android often ends a recognizer (or the user's quick reply trips an early end) without ever marking
    // the interim text final. Keep the last interim so onend can commit it instead of dropping it.
    let pending = "";
    const finals = new FinalText();
    rec.onresult = (e: any) => {
      if (rec !== this.rec) return;
      const results: (string | null)[] = [];
      let partial = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        const text: string = r[0]?.transcript ?? "";
        results.push(r.isFinal ? text : null);
        if (!r.isFinal) partial += text;
      }
      const added = finals.take(results);
      if (added) this.ev.onFinal(added);
      pending = partial;
      this.ev.onPartial(partial);
    };
    rec.onerror = (e: any) => {
      if (rec === this.rec) this.ev.onError(e.error);
    };
    rec.onend = () => {
      if (rec !== this.rec) return;
      this.rec = null;
      if (pending.trim()) this.ev.onFinal(pending);
      pending = "";
      this.ev.onEnd();
    };
    const stage = (name: "audio" | "sound" | "speech") => () => rec === this.rec && this.ev.onStage?.(name);
    rec.onaudiostart = stage("audio");
    rec.onsoundstart = stage("sound");
    rec.onspeechstart = stage("speech");
    this.rec = rec;
    this.ev.onStage?.("start");
    rec.start();
  }

  /** Stop immediately, discarding pending audio. No onEnd is delivered for an aborted recognizer. */
  abort(): void {
    const rec = this.rec;
    this.rec = null;
    if (rec) {
      try {
        rec.abort();
      } catch {
        /* already stopped */
      }
    }
  }

  get active(): boolean {
    return this.rec !== null;
  }
}

/**
 * The final text a recognizer hasn't passed on yet. Every event carries all results so far, read by index:
 * a phrase said twice (はい、はい) arrives as two results and counts twice, and an earlier result that
 * Android rewrites is left as first passed on without blocking the ones after it.
 */
export class FinalText {
  private seen: string[] = [];
  private said = "";

  /** Each result's transcript, null while it isn't final; returns the text that's new. */
  take(results: (string | null)[]): string {
    let out = "";
    results.forEach((text, i) => {
      if (text === null) return;
      const before = this.seen[i];
      this.seen[i] = text;
      let added = "";
      if (before === undefined) {
        // Android, in continuous mode, can start a new result with everything said so far.
        added = this.said && text.length > this.said.length && text.startsWith(this.said) ? text.slice(this.said.length) : text;
      } else if (text.length > before.length && text.startsWith(before)) {
        added = text.slice(before.length);
      }
      out += added;
      this.said += added;
    });
    return out;
  }
}
