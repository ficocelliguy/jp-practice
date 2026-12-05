// Calls /api/turn and turns the streamed, line-tagged reply into speakable pieces as early as possible:
// a piece is emitted at every newline and at every Japanese sentence end (。！？), keeping its tag.

import type { Tag } from "./tts";

export type LineTag = Tag | "META" | "ERR" | "END" | "HOOK" | "CHAT" | "ANSWER-EN" | "WRAPUP";
export interface Message {
  role: "user" | "assistant";
  content: string;
}

const TAG_RE = /^\[(P|T|TE|R|META|ERR|END|HOOK|CHAT|ANSWER-EN)\]\s*/;
/** Lines that are data, not speech: never split at sentence ends. */
const WHOLE_LINE = /^\[(META|ERR|HOOK)\]/;
const SENTENCE_END = /[。！？!?]/;

export class LineParser {
  private buf = "";
  private tag: LineTag = "P";
  constructor(private emit: (tag: LineTag, text: string) => void) {}

  push(chunk: string): void {
    this.buf += chunk;
    this.drain(false);
  }

  end(): void {
    this.drain(true);
  }

  private drain(final: boolean): void {
    for (;;) {
      const nl = this.buf.indexOf("\n");
      if (nl >= 0) {
        this.piece(this.buf.slice(0, nl));
        this.buf = this.buf.slice(nl + 1);
        continue;
      }
      // Don't split before the tag is known, or inside META/ERR/HOOK lines.
      const headComplete = !this.buf.startsWith("[") || this.buf.includes("]");
      const m = headComplete ? this.buf.search(SENTENCE_END) : -1;
      // The line's own tag if it has one, else the tag carried over from the previous piece.
      const tag = TAG_RE.exec(this.buf)?.[1] ?? (this.buf.startsWith("[") ? null : this.tag);
      if (m >= 0 && tag && !WHOLE_LINE.test(`[${tag}]`)) {
        this.piece(this.buf.slice(0, m + 1));
        this.buf = this.buf.slice(m + 1);
        continue;
      }
      break;
    }
    if (final && this.buf.trim()) {
      this.piece(this.buf);
      this.buf = "";
    }
  }

  private piece(raw: string): void {
    let text = raw.trim();
    const m = TAG_RE.exec(text);
    if (m) {
      this.tag = m[1] as LineTag;
      text = text.slice(m[0].length).trim();
      if (this.tag === "END" || this.tag === "CHAT" || this.tag === "ANSWER-EN") return this.emit(this.tag, "");
    }
    // A bare marker the model wrote as text (`[P] [WRAPUP]`, `[SILENCE]`) is never spoken. [WRAPUP] and [END]
    // still count: the app wraps the scene up, or ends it.
    const marker = /^\[([A-Z-]+)\]$/.exec(text);
    if (marker) {
      if (marker[1] === "WRAPUP" || marker[1] === "END") this.emit(marker[1], "");
      return;
    }
    // Skip fragments with nothing speakable (e.g. a lone 」 left after a sentence split).
    if (text && /[\p{L}\p{N}]/u.test(text)) this.emit(this.tag, text);
  }
}

export interface TurnTimings {
  requestAt: number;
  firstByteAt?: number;
  firstPieceAt?: number;
}

export async function streamTurn(
  history: Message[],
  opts: { model: string; passcode: string; signal: AbortSignal; plan: unknown },
  onPiece: (tag: LineTag, text: string) => void,
  timings: TurnTimings,
): Promise<void> {
  // A stalled connection (car between cell towers) would otherwise leave the loop waiting forever. Aborting
  // with an Error, not an AbortError, makes the caller treat it as a failure rather than a Stop.
  const stall = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const kick = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stall.abort(new Error(`no reply for ${STALL_MS / 1000} s`)), STALL_MS);
  };
  kick();
  try {
    const res = await fetch("/api/turn", {
      method: "POST",
      headers: { "content-type": "application/json", "x-passcode": opts.passcode },
      body: JSON.stringify({ model: opts.model, history, plan: opts.plan }),
      signal: AbortSignal.any([opts.signal, stall.signal]),
    });
    if (!res.ok || !res.body) {
      const detail = res.status === 401 ? "wrong passcode" : `HTTP ${res.status}`;
      onPiece("ERR", detail);
      return;
    }
    const parser = new LineParser((tag, text) => {
      if (tag !== "META" && tag !== "ERR") timings.firstPieceAt ??= performance.now();
      onPiece(tag, text);
    });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      kick();
      timings.firstByteAt ??= performance.now();
      parser.push(dec.decode(value, { stream: true }));
    }
    parser.push(dec.decode());
    parser.end();
  } finally {
    clearTimeout(timer);
  }
}

/** Longest wait for the reply to start, or between two chunks of it. */
const STALL_MS = 20_000;
