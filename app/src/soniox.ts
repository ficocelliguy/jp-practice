// Soniox real-time recognizer (cloud): one WebSocket per listen, hearing Japanese and English in the same turn.
// The Worker mints a short-lived single-use key (/api/stt/soniox-key); audio goes straight to Soniox.
// Docs: https://docs.soniox.com/api-reference/stt/websocket-api.mdx

import { MIC_RATE, MicCapture, toPcm16 } from "./mic";
import type { ListenerEvents, SttEngine } from "./stt";

const URL_WS = "wss://stt-rt.soniox.com/transcribe-websocket";
// Pinned. Soniox retires models on short notice: check https://docs.soniox.com/stt/models.mdx (see TODO.md).
const MODEL = "stt-rt-v6";

export interface SonioxToken {
  text: string;
  is_final?: boolean;
  language?: string;
  confidence?: number;
}

/** Letters (any script) in a piece of text, for the per-language share. */
const letters = (s: string) => (s.match(/\p{L}/gu) ?? []).length;

/**
 * Builds the turn's text from Soniox responses. Final tokens never change and are sent once; non-final ones
 * are resent in full each response and replace the previous set. `<end>` (endpoint detected) and `<fin>`
 * (manual finalize) are markers, not text.
 */
export class SonioxTokens {
  /** Final text not yet passed on as a final. */
  pending = "";
  /** The current non-final text. */
  partial = "";
  private langs: Record<string, number> = {};

  /** Take one response's tokens. Returns true if it carried an endpoint (`<end>`). */
  update(tokens: SonioxToken[]): boolean {
    let endpoint = false;
    let partial = "";
    for (const t of tokens) {
      if (t.text === "<end>") {
        endpoint = true;
        continue;
      }
      if (t.text === "<fin>") continue;
      if (t.is_final) {
        this.pending += t.text;
        const n = letters(t.text);
        if (n && t.language) this.langs[t.language] = (this.langs[t.language] ?? 0) + n;
      } else partial += t.text;
    }
    this.partial = partial;
    return endpoint;
  }

  /** Pass on the final text so far, with letters per language. */
  takeFinal(): { text: string; langs: Record<string, number> } {
    const out = { text: this.pending, langs: this.langs };
    this.pending = "";
    this.langs = {};
    return out;
  }
}

/** Seconds of audio sent but not yet reported to /api/stt/usage (the monthly cap counts them). */
let unreportedSeconds = 0;
function reportUsage(passcode: string) {
  const seconds = Math.round(unreportedSeconds);
  if (seconds < 1) return;
  unreportedSeconds -= seconds;
  void fetch("/api/stt/usage", {
    method: "POST",
    headers: { "content-type": "application/json", "x-passcode": passcode },
    body: JSON.stringify({ seconds }),
    keepalive: true,
  }).catch(() => {
    unreportedSeconds += seconds; // try again with the next report
  });
}

export class SonioxEngine implements SttEngine {
  readonly kind = "soniox";
  lang = "ja-JP";
  private mic = new MicCapture();
  private ws: WebSocket | null = null;
  /** Bumped by every start/abort, so callbacks from an older session do nothing. */
  private gen = 0;
  private running = false;
  private tokens = new SonioxTokens();

  constructor(
    private ev: ListenerEvents,
    private passcode: () => string,
  ) {}

  get continuous(): boolean {
    return true;
  }
  set continuous(_: boolean) {
    /* always continuous: a restart would cost a key and a new connection */
  }
  get active(): boolean {
    return this.running;
  }

  start(): void {
    this.abort();
    const gen = ++this.gen;
    this.running = true;
    this.ev.onStage?.("start");
    void this.open(gen);
  }

  abort(): void {
    this.gen++;
    this.close();
  }

  private close() {
    this.running = false;
    this.mic.stop();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onmessage = ws.onclose = ws.onerror = null;
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    }
    reportUsage(this.passcode());
  }

  /** The session ended by itself (error, dropped connection, Soniox closed it): pass on what's left. */
  private end(gen: number, error?: string) {
    if (gen !== this.gen) return;
    this.gen++;
    this.close();
    if (error) this.ev.onError(error);
    const left = this.tokens.pending + this.tokens.partial;
    const { langs } = this.tokens.takeFinal();
    if (left.trim()) this.ev.onFinal(left, { langs });
    this.ev.onEnd();
  }

  private async open(gen: number) {
    this.tokens = new SonioxTokens();
    const queue: ArrayBuffer[] = []; // audio heard before the socket is ready
    let sentSamples = 0;
    let lastTick = 0;
    let ws: WebSocket | null = null;
    const send = (buf: ArrayBuffer) => {
      ws!.send(buf);
      sentSamples += buf.byteLength / 2;
      unreportedSeconds += buf.byteLength / 2 / MIC_RATE;
    };

    // Mic first, so speech during the key fetch and connection is queued rather than lost.
    try {
      await this.mic.start((samples) => {
        if (gen !== this.gen) return;
        const pcm = toPcm16(samples);
        if (ws?.readyState === WebSocket.OPEN) send(pcm);
        else if (queue.length < 300) queue.push(pcm); // 30 s at most
        const now = performance.now();
        if (now - lastTick > 1000) {
          lastTick = now;
          this.ev.onTick?.();
        }
      });
    } catch (e) {
      const name = (e as Error).name;
      return this.end(gen, name === "NotAllowedError" ? "not-allowed" : "audio-capture");
    }
    if (gen !== this.gen) return;
    this.ev.onStage?.("audio");

    let key: string;
    try {
      const res = await fetch("/api/stt/soniox-key", { method: "POST", headers: { "x-passcode": this.passcode() } });
      const data = (await res.json().catch(() => ({}))) as { api_key?: string; error?: string };
      if (gen !== this.gen) return;
      if (res.status === 429) return this.end(gen, "quota");
      if (!res.ok || !data.api_key) return this.end(gen, `stt-key: ${data.error ?? `HTTP ${res.status}`}`);
      key = data.api_key;
    } catch {
      return this.end(gen, "network");
    }

    ws = new WebSocket(URL_WS);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      if (gen !== this.gen) return;
      const english = this.lang.startsWith("en");
      ws!.send(
        JSON.stringify({
          // The docs say a key sent only here is refused from 2027-01-15: see TODO.md.
          api_key: key,
          model: MODEL,
          audio_format: "pcm_s16le",
          sample_rate: MIC_RATE,
          num_channels: 1,
          language_hints: english ? ["en", "ja"] : ["ja", "en"],
          enable_language_identification: true,
          enable_endpoint_detection: true,
        }),
      );
      for (const buf of queue.splice(0)) send(buf);
    };
    let heardSound = false;
    ws.onmessage = (e) => {
      if (gen !== this.gen || typeof e.data !== "string") return;
      let msg: { tokens?: SonioxToken[]; finished?: boolean; error_code?: number; error_message?: string };
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.error_code) return this.end(gen, `soniox ${msg.error_code}: ${msg.error_message ?? ""}`.trim());
      if (msg.tokens?.length) {
        if (!heardSound) {
          heardSound = true;
          this.ev.onStage?.("speech");
        }
        const endpoint = this.tokens.update(msg.tokens);
        if (endpoint) {
          const { text, langs } = this.tokens.takeFinal();
          if (text.trim()) this.ev.onFinal(text, { langs });
        }
        this.ev.onPartial(this.tokens.pending + this.tokens.partial);
      }
      if (msg.finished) this.end(gen);
    };
    ws.onerror = () => this.end(gen, "network");
    ws.onclose = () => this.end(gen, sentSamples ? undefined : "network");
  }
}
