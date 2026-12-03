import Anthropic from "@anthropic-ai/sdk";
import partnerPrompt from "../../prompts/partner.md";
import annotatePrompt from "../../prompts/annotate.md";
import { SCENES, isDay, lessonBlock, parsePlan, pickLesson } from "./lesson";
import { handleSessionEnd } from "./review";

interface Env {
  ANTHROPIC_API_KEY: string;
  APP_PASSCODE: string;
  ASSETS: Fetcher;
  AI: Ai;
  GOOGLE_TTS_API_KEY?: string;
  DB: D1Database;
  TTS_MONTHLY_CHAR_LIMIT: string;
}

const MODELS = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-5",
} as const;
type ModelKey = keyof typeof MODELS;

type Turn = { role: "user" | "assistant"; content: string };

const MAX_HISTORY = 24; // messages sent to Claude (trimmed from the front)
const MAX_TURN_CHARS = 2000;
const MAX_TOKENS = 400; // replies are 1–5 short lines

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);

    if (!authorized(req, env)) return json({ error: "unauthorized" }, 401);
    if (url.pathname === "/api/ping") return json({ ok: true });
    if (url.pathname === "/api/turn" && req.method === "POST") return handleTurn(req, env);
    if (url.pathname === "/api/annotate" && req.method === "POST") return handleAnnotate(req, env);
    if (url.pathname === "/api/transcribe" && req.method === "POST") return handleTranscribe(req, env);
    if (url.pathname === "/api/tts" && req.method === "POST") return handleTts(req, env);
    if (url.pathname === "/api/tts/voices") return handleVoices(env);
    if (url.pathname === "/api/tts/usage") return json(await ttsUsage(env));
    if (url.pathname === "/api/lesson/plan" && req.method === "POST") return handlePlan(req, env);
    if (url.pathname === "/api/session/end" && req.method === "POST") return handleSessionEnd(req, env);
    if (url.pathname === "/api/feedback" && req.method === "POST") return handleFeedback(req, env);
    return json({ error: "not_found" }, 404);
  },
} satisfies ExportedHandler<Env>;

/** Phase 0 gate: a shared passcode header. Replaced by Cloudflare Access in Phase 1. Fails closed. */
function authorized(req: Request, env: Env): boolean {
  const expected = env.APP_PASSCODE;
  const given = req.headers.get("x-passcode") ?? "";
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function parseHistory(raw: unknown): Turn[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 400) return null;
  const turns: Turn[] = [];
  for (const t of raw) {
    if (!t || (t.role !== "user" && t.role !== "assistant") || typeof t.content !== "string") return null;
    const content = t.content.slice(0, MAX_TURN_CHARS).trim();
    if (!content) return null;
    turns.push({ role: t.role, content });
  }
  let trimmed = turns.slice(-MAX_HISTORY);
  while (trimmed.length && trimmed[0].role !== "user") trimmed = trimmed.slice(1);
  if (!trimmed.length || trimmed[trimmed.length - 1].role !== "user") return null;
  for (let i = 1; i < trimmed.length; i++) if (trimmed[i].role === trimmed[i - 1].role) return null;
  return trimmed;
}

async function handleTurn(req: Request, env: Env): Promise<Response> {
  let body: { model?: string; history?: unknown; plan?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const history = parseHistory(body.history);
  if (!history) return json({ error: "bad_history" }, 400);
  const plan = parsePlan(body.plan);
  if (!plan) return json({ error: "bad_plan" }, 400);
  const modelKey: ModelKey = body.model === "sonnet" ? "sonnet" : "haiku";

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const started = Date.now();

  const base = {
    model: MODELS[modelKey],
    max_tokens: MAX_TOKENS,
    // Fixed rules first and the session's Lesson block after, so the rules stay a stable cache prefix.
    system: [
      { type: "text" as const, text: partnerPrompt, cache_control: { type: "ephemeral" as const } },
      { type: "text" as const, text: lessonBlock(plan), cache_control: { type: "ephemeral" as const } },
    ],
    messages: history,
    output_config: { effort: "low" as const },
  };

  // Thinking off for speed. Haiku 5.5 accepts "disabled" at low effort; Sonnet 5.5 uses "between_tools".
  // Sonnet 5.5 also gets server-side refusal fallbacks (Haiku has none).
  const stream =
    modelKey === "sonnet"
      ? client.beta.messages.stream({
          ...base,
          thinking: { type: "between_tools" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        } as Parameters<typeof client.beta.messages.stream>[0])
      : client.messages.stream({ ...base, thinking: { type: "disabled" } });

  const enc = new TextEncoder();
  const out = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (s: string) => controller.enqueue(enc.encode(s));
      let firstTokenMs: number | null = null;
      try {
        for await (const ev of stream as AsyncIterable<{ type: string; delta?: { type: string; text?: string } }>) {
          if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
            firstTokenMs ??= Date.now() - started;
            send(ev.delta.text);
          }
        }
        const final = await stream.finalMessage();
        if (final.stop_reason === "refusal") {
          send("\n[TE] Sorry, I can't continue with that. Let's try something else.\n");
        }
        const u = final.usage as unknown as Record<string, number | null>;
        send(
          `\n[META] ${JSON.stringify({
            model: final.model,
            stop: final.stop_reason,
            firstTokenMs,
            totalMs: Date.now() - started,
            in: u.input_tokens,
            cacheRead: u.cache_read_input_tokens,
            cacheWrite: u.cache_creation_input_tokens,
            out: u.output_tokens,
          })}\n`,
        );
      } catch (err) {
        const msg =
          err instanceof Anthropic.APIError ? `${err.status ?? ""} ${err.message}` : (err as Error)?.message ?? "error";
        send(`\n[ERR] ${msg.replace(/\s+/g, " ").slice(0, 300)}\n`);
      }
      controller.close();
    },
  });

  return new Response(out, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

// ---------- lesson plans ----------
/** Body: {today, sceneId?, tier?, exclude?}. Returns the plan plus the scene list for the app's menu. */
async function handlePlan(req: Request, env: Env): Promise<Response> {
  let body: { today?: unknown; sceneId?: unknown; tier?: unknown; exclude?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const today = isDay(body.today) ? body.today : new Date().toISOString().slice(0, 10);
  const plan = await pickLesson(env.DB, {
    today,
    sceneId: typeof body.sceneId === "string" ? body.sceneId : undefined,
    tier: typeof body.tier === "number" ? body.tier : undefined,
    exclude: typeof body.exclude === "string" ? body.exclude : undefined,
  });
  const progress = (
    await env.DB.prepare("SELECT scene_id, tier_reached, runs FROM scene_progress").all<{ scene_id: string; tier_reached: number; runs: number }>()
  ).results;
  const byId = new Map(progress.map((p) => [p.scene_id, p]));
  const scenes = SCENES.map((s) => ({
    id: s.id,
    type: s.type,
    stage: s.stage,
    title: s.title,
    title_en: s.title_en,
    role: s.partner.role,
    goal_en: s.goal_en,
    tierReached: byId.get(s.id)?.tier_reached ?? 0,
    runs: byId.get(s.id)?.runs ?? 0,
  }));
  return json({ plan, scenes });
}

// ---------- app feedback ----------
const MAX_FEEDBACK_CHARS = 2000;
const MAX_FEEDBACK_CONTEXT = 8;

/** Saves feedback about the app to `requests`. Body: {text, sessionId?, sceneId?, context?: Turn[]}. */
async function handleFeedback(req: Request, env: Env): Promise<Response> {
  let body: { text?: unknown; sessionId?: unknown; sceneId?: unknown; context?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_FEEDBACK_CHARS) return json({ error: "bad_text" }, 400);
  const str = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : null);
  const context = (Array.isArray(body.context) ? body.context : [])
    .filter((t): t is Turn => (t?.role === "user" || t?.role === "assistant") && typeof t.content === "string")
    .slice(-MAX_FEEDBACK_CONTEXT)
    .map((t) => ({ role: t.role, content: t.content.slice(0, MAX_TURN_CHARS) }));
  const row = await env.DB.prepare(
    "INSERT INTO requests (created, text, session_id, scene_id, context_json) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id",
  )
    .bind(new Date().toISOString(), text, str(body.sessionId, 64), str(body.sceneId, 64), JSON.stringify(context))
    .first<{ id: number }>();
  return json({ id: row?.id });
}

// ---------- word annotations (furigana + tap-to-look-up) ----------
const MAX_ANNOTATE_LINES = 16;
const MAX_ANNOTATE_CHARS = 300;

const TOKEN_FIELDS = ["s", "r", "b", "g", "n"] as const;
type Token = Record<(typeof TOKEN_FIELDS)[number], string>;

const ANNOTATE_SCHEMA = {
  type: "object",
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          tokens: {
            type: "array",
            items: {
              type: "object",
              properties: Object.fromEntries(TOKEN_FIELDS.map((f) => [f, { type: "string" }])),
              required: [...TOKEN_FIELDS],
              additionalProperties: false,
            },
          },
        },
        required: ["tokens"],
        additionalProperties: false,
      },
    },
  },
  required: ["lines"],
  additionalProperties: false,
};

/** Body: {lines: string[]}. Returns {lines: Token[][]}, one token list per input line, in order. */
async function handleAnnotate(req: Request, env: Env): Promise<Response> {
  let body: { lines?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const lines = body.lines;
  if (
    !Array.isArray(lines) ||
    !lines.length ||
    lines.length > MAX_ANNOTATE_LINES ||
    !lines.every((l) => typeof l === "string" && l.trim() && l.length <= MAX_ANNOTATE_CHARS)
  ) {
    return json({ error: "bad_lines" }, 400);
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const started = Date.now();
  try {
    const msg = await client.messages.create({
      model: MODELS.haiku,
      max_tokens: 6000,
      system: [{ type: "text", text: annotatePrompt, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: JSON.stringify({ lines }) }],
      thinking: { type: "disabled" },
      output_config: { effort: "low", format: { type: "json_schema", schema: ANNOTATE_SCHEMA } },
    });
    if (msg.stop_reason === "refusal") return json({ error: "refused" }, 502);
    if (msg.stop_reason === "max_tokens") return json({ error: "too_long" }, 502);
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const parsed = JSON.parse(text) as { lines?: { tokens?: Token[] }[] };
    const out = lines.map((_, i) =>
      (parsed.lines?.[i]?.tokens ?? []).map((t) =>
        Object.fromEntries(TOKEN_FIELDS.map((f) => [f, String(t[f] ?? "").slice(0, 200)])),
      ),
    );
    return json({ lines: out, ms: Date.now() - started });
  } catch (err) {
    const msg = err instanceof Anthropic.APIError ? `${err.status ?? ""} ${err.message}` : (err as Error)?.message ?? "error";
    return json({ error: msg.replace(/\s+/g, " ").slice(0, 300) }, 502);
  }
}

const MAX_AUDIO_BYTES = 2_000_000; // ~60 s of 16 kHz mono WAV

/** English transcript of one learner turn (16 kHz WAV body), via Workers AI Whisper. */
async function handleTranscribe(req: Request, env: Env): Promise<Response> {
  const audio = new Uint8Array(await req.arrayBuffer());
  if (!audio.length || audio.length > MAX_AUDIO_BYTES) return json({ error: "bad_audio" }, 400);
  const started = Date.now();
  try {
    const result = (await env.AI.run("@cf/openai/whisper-large-v3-turbo" as keyof AiModels, {
      audio: toBase64(audio),
      task: "transcribe",
      language: "en",
      vad_filter: true,
      initial_prompt: "An English speaker learning Japanese, mid-lesson. They may mix Japanese words into English.",
    } as never)) as { text?: string };
    return json({ text: (result.text ?? "").trim(), ms: Date.now() - started });
  } catch (err) {
    return json({ error: String((err as Error)?.message ?? err).slice(0, 300) }, 502);
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---------- Google Cloud Text-to-Speech ----------
const GOOGLE_TTS = "https://texttospeech.googleapis.com/v1";
const MAX_TTS_CHARS = 500; // one sentence or short line at a time
const VOICE_NAME = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9-]+$/;

/** Synthesize one short piece of text. Body: {text, voice, rate}. Returns audio/mpeg. */
async function handleTts(req: Request, env: Env): Promise<Response> {
  if (!env.GOOGLE_TTS_API_KEY) return json({ error: "tts_not_configured" }, 501);
  let body: { text?: unknown; voice?: unknown; rate?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const voice = typeof body.voice === "string" ? body.voice : "";
  const rate = typeof body.rate === "number" && body.rate >= 0.5 && body.rate <= 2 ? body.rate : 1;
  if (!text || text.length > MAX_TTS_CHARS || !VOICE_NAME.test(voice)) return json({ error: "bad_request" }, 400);
  const languageCode = voice.split("-").slice(0, 2).join("-");

  // Hard monthly cap: refuse before calling Google if this text would go over it.
  const usage = await ttsUsage(env);
  if (usage.chars + text.length > usage.limit) {
    return json({ error: `monthly character limit reached (${usage.chars.toLocaleString()} of ${usage.limit.toLocaleString()})` }, 429);
  }

  const synth = (withRate: boolean) =>
    fetch(`${GOOGLE_TTS}/text:synthesize`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GOOGLE_TTS_API_KEY! },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode, name: voice },
        audioConfig: { audioEncoding: "MP3", ...(withRate ? { speakingRate: rate } : {}) },
      }),
    });

  let res = await synth(rate !== 1);
  if (!res.ok && rate !== 1) res = await synth(false); // some voice types don't accept speakingRate
  if (!res.ok) return json({ error: `google ${res.status}: ${(await res.text()).slice(0, 200)}` }, 502);
  const { audioContent } = (await res.json()) as { audioContent?: string };
  if (!audioContent) return json({ error: "no_audio" }, 502);
  // Count only successful syntheses (failed requests aren't billed by Google).
  await env.DB.prepare(
    "INSERT INTO tts_usage (month, chars) VALUES (?1, ?2) ON CONFLICT(month) DO UPDATE SET chars = chars + ?2",
  )
    .bind(usage.month, text.length)
    .run();
  const bytes = Uint8Array.from(atob(audioContent), (c) => c.charCodeAt(0));
  return new Response(bytes, {
    headers: { "content-type": "audio/mpeg", "cache-control": "no-store", "x-tts-chars": String(text.length) },
  });
}

/** Japanese and US-English voices available to this key, best families first. */
async function handleVoices(env: Env): Promise<Response> {
  if (!env.GOOGLE_TTS_API_KEY) return json({ error: "tts_not_configured" }, 501);
  const list = async (lang: string) => {
    const res = await fetch(`${GOOGLE_TTS}/voices?languageCode=${lang}`, {
      headers: { "x-goog-api-key": env.GOOGLE_TTS_API_KEY! },
    });
    if (!res.ok) throw new Error(`google ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { voices?: { name: string; ssmlGender: string; languageCodes: string[] }[] };
    return (data.voices ?? []).filter((v) => v.languageCodes.includes(lang));
  };
  try {
    const [ja, en] = await Promise.all([list("ja-JP"), list("en-US")]);
    const rank = (n: string) =>
      n.includes("Chirp3-HD") ? 0 : n.includes("Neural2") ? 1 : n.includes("Wavenet") ? 2 : n.includes("Standard") ? 4 : 3;
    const shape = (vs: typeof ja) =>
      vs
        .map((v) => ({ name: v.name, gender: v.ssmlGender }))
        .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    return json({ ja: shape(ja), en: shape(en) });
  } catch (err) {
    return json({ error: String((err as Error).message).slice(0, 300) }, 502);
  }
}

/** Characters sent to Google this calendar month (UTC) and the configured cap. */
async function ttsUsage(env: Env): Promise<{ month: string; chars: number; limit: number }> {
  const month = new Date().toISOString().slice(0, 7);
  const row = await env.DB.prepare("SELECT chars FROM tts_usage WHERE month = ?1").bind(month).first<{ chars: number }>();
  const limit = Number(env.TTS_MONTHLY_CHAR_LIMIT) || 0; // unset or invalid → 0 → Google TTS refused (fails closed)
  return { month, chars: row?.chars ?? 0, limit };
}
