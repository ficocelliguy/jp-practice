// Thin wrapper over Chrome's Web Speech API recognizer (ja-JP).
// A fresh recognizer is created for every listen cycle: on Android, reusing one is unreliable.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Recognizer = any;

export type SttError = "not-allowed" | "service-not-allowed" | "audio-capture" | "network" | "no-speech" | "aborted" | string;

export interface ListenerEvents {
  onPartial(text: string): void;
  onFinal(text: string): void;
  onEnd(): void;
  onError(code: SttError): void;
  /** Progress of one recognizer: "start" → "audio" (mic open) → "sound" → "speech". */
  onStage?(stage: "start" | "audio" | "sound" | "speech"): void;
}

export function sttSupported(): boolean {
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

export class Listener {
  private rec: Recognizer | null = null;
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
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => {
      if (rec !== this.rec) return;
      let partial = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text: string = r[0]?.transcript ?? "";
        if (r.isFinal) this.ev.onFinal(text);
        else partial += text;
      }
      this.ev.onPartial(partial);
    };
    rec.onerror = (e: any) => {
      if (rec === this.rec) this.ev.onError(e.error);
    };
    rec.onend = () => {
      if (rec !== this.rec) return;
      this.rec = null;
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
