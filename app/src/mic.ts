// Shared mic capture for the Soniox and Vosk recognizers: 16 kHz mono Float32 chunks of about 100 ms.
// The Phone (Chrome) recognizer opens its own mic and doesn't use this.
// Close it before the app speaks: Android otherwise stays in call-audio mode while the voice plays.

export const MIC_RATE = 16000;
const CHUNK = 1600; // samples per chunk: 100 ms at 16 kHz

// Runs on the audio thread: gathers 128-sample render blocks into CHUNK-sized pieces for the main thread.
const WORKLET = `
class Chunker extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${CHUNK}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let i = 0;
    while (i < ch.length) {
      const take = Math.min(ch.length - i, this.buf.length - this.n);
      this.buf.set(ch.subarray(i, i + take), this.n);
      this.n += take;
      i += take;
      if (this.n === this.buf.length) {
        this.port.postMessage(this.buf, [this.buf.buffer]);
        this.buf = new Float32Array(${CHUNK});
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor("chunker", Chunker);
`;
let workletUrl = "";

export class MicCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  /** Bumped by stop(), so an open() that resolves after it closes what it opened. */
  private gen = 0;

  /** Open the mic and call onChunk with each ~100 ms of 16 kHz audio (floats in -1..1). */
  async start(onChunk: (samples: Float32Array) => void): Promise<void> {
    this.stop();
    const gen = this.gen;
    const stream = await navigator.mediaDevices.getUserMedia({
      // No echo cancellation: the mic is closed while the app speaks, and on Android it switches to call audio.
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    if (gen !== this.gen) return void stream.getTracks().forEach((t) => t.stop());
    // Chrome resamples the mic to the context's rate, so asking for 16 kHz here does the downsampling.
    const ctx = new AudioContext({ sampleRate: MIC_RATE });
    this.stream = stream;
    this.ctx = ctx;
    try {
      workletUrl ||= URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(workletUrl);
      if (gen !== this.gen) return;
      const node = new AudioWorkletNode(ctx, "chunker");
      node.port.onmessage = (e) => gen === this.gen && onChunk(e.data as Float32Array);
      ctx.createMediaStreamSource(stream).connect(node);
      // The worklet only runs while connected to the output; it writes nothing, so this is silent.
      node.connect(ctx.destination);
      if (ctx.state === "suspended") await ctx.resume();
    } catch (e) {
      if (gen === this.gen) this.stop();
      throw e;
    }
  }

  stop(): void {
    this.gen++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

/** Floats in -1..1 to little-endian 16-bit PCM (what Soniox's pcm_s16le expects). */
export function toPcm16(samples: Float32Array): ArrayBuffer {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out.buffer;
}
