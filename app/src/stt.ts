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
    // Rebuild this recognizer's whole transcript on every event and pass on only the new final text.
    // Reading all results (not just from resultIndex) also absorbs Android's habit, in continuous mode,
    // of repeating earlier phrases inside later results.
    let emitted = "";
    rec.onresult = (e: any) => {
      if (rec !== this.rec) return;
      let finals = "";
      let partial = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        const text: string = r[0]?.transcript ?? "";
        if (!r.isFinal) partial += text;
        else if (finals && text.startsWith(finals)) finals = text; // repeats everything so far
        else if (!finals.endsWith(text)) finals += text;
      }
      if (finals.length > emitted.length && finals.startsWith(emitted)) {
        this.ev.onFinal(finals.slice(emitted.length));
        emitted = finals;
      }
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
