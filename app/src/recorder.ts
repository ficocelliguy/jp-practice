// Records the mic alongside Chrome's recognizer, so a turn can be re-transcribed in English when needed.
// The mic stream is opened per listen and closed before the app speaks, so Android doesn't stay in
// "call audio" mode while the voice plays.

export class Recorder {
  private stream: MediaStream | null = null;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  disabled = false;
  lastError = "";

  private starting = false;
  /** Bumped by stop/discard, so a getUserMedia that resolves after them closes its stream instead of recording. */
  private gen = 0;

  /** Recording, or about to be (the mic permission/stream request is in flight). */
  get active(): boolean {
    return this.starting || this.rec !== null;
  }

  async start(): Promise<void> {
    this.discard();
    this.starting = true;
    try {
      await this.open();
    } finally {
      this.starting = false;
    }
  }

  private async open(): Promise<void> {
    if (this.disabled || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return;
    const gen = this.gen;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      if (gen !== this.gen) {
        stream.getTracks().forEach((t) => t.stop()); // stopped or discarded while the mic was opening
        return;
      }
      this.stream = stream;
      this.chunks = [];
      const rec = new MediaRecorder(this.stream);
      rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
      rec.start(250);
      this.rec = rec;
    } catch (e) {
      this.lastError = (e as Error).message || String(e);
      this.release();
    }
  }

  /** Stop and return the recording (null if nothing was recorded). */
  stop(): Promise<Blob | null> {
    this.gen++;
    const rec = this.rec;
    this.rec = null;
    if (!rec || rec.state === "inactive") {
      this.release();
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      rec.onstop = () => {
        const blob = this.chunks.length ? new Blob(this.chunks, { type: rec.mimeType }) : null;
        this.chunks = [];
        this.release();
        resolve(blob);
      };
      rec.stop();
    });
  }

  discard(): void {
    this.gen++;
    if (this.rec && this.rec.state !== "inactive") {
      this.rec.onstop = null;
      this.rec.stop();
    }
    this.rec = null;
    this.chunks = [];
    this.release();
  }

  private release(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}

/** Decode any browser-recordable audio and re-encode as 16 kHz mono 16-bit WAV (what Whisper expects). */
export async function toWav16k(blob: Blob): Promise<Blob> {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const rate = 16000;
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const pcm = (await offline.startRendering()).getChannelData(0);

    const buf = new ArrayBuffer(44 + pcm.length * 2);
    const v = new DataView(buf);
    const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, "RIFF");
    v.setUint32(4, 36 + pcm.length * 2, true);
    str(8, "WAVE");
    str(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); // PCM
    v.setUint16(22, 1, true); // mono
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    str(36, "data");
    v.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) {
      const s = Math.max(-1, Math.min(1, pcm[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: "audio/wav" });
  } finally {
    ctx.close();
  }
}
