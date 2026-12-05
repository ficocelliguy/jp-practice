import Anthropic from "@anthropic-ai/sdk";
import partnerPrompt from "../../prompts/partner.md";
import annotatePrompt from "../../prompts/annotate.md";
import workshopPrompt from "../../prompts/workshop.md";
import { SCENES, isDay, lessonBlock, parsePlan, pickLesson, type FitPicker } from "./lesson";
import { handleSessionEnd } from "./review";
import {
  handleExport,
  handleHook,
  handleImport,
  handleQuickcheck,
  handleQuickcheckResult,
  handleQuiz,
  handleQuizResult,
  handleWordUpdate,
  handleWords,
  quickcheckStatus,
} from "./words";

interface Env {
  ANTHROPIC_API_KEY: string;
  APP_PASSCODE: string;
  ASSETS: Fetcher;
  AI: Ai;
  GOOGLE_TTS_API_KEY?: string;
  DB: D1Database;
  TTS_MONTHLY_CHAR_LIMIT: string;
  SONIOX_API_KEY?: string;
  STT_MONTHLY_SECONDS_LIMIT: string;
}

const MODELS = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-5",
} as const;
type ModelKey = keyof typeof MODELS;

type Turn = { role: "user" | "assistant"; content: string };

const MAX_HISTORY = 24; // messages sent to Claude (trimmed from the front)
const MAX_TURN_CHARS = 2000;
const MAX_TOKENS = 600; // replies are 1–5 short lines; an [EXPLAIN] breakdown runs up to 7

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);

    if (!authorized(req, env)) return json({ error: "unauthorized" }, 401);
    if (url.pathname === "/api/ping") return json({ ok: true });
    if (url.pathname === "/api/turn" && req.method === "POST") return handleTurn(req, env);
    if (url.pathname === "/api/annotate" && req.method === "POST") return handleAnnotate(req, env);
    if (url.pathname === "/api/translate" && req.method === "POST") return handleTranslate(req, env);
    if (url.pathname === "/api/judge" && req.method === "POST") return handleJudge(req, env);
    if (url.pathname === "/api/transcribe" && req.method === "POST") return handleTranscribe(req, env);
    if (url.pathname === "/api/tts" && req.method === "POST") return handleTts(req, env);
    if (url.pathname === "/api/tts/voices") return handleVoices(env);
    if (url.pathname === "/api/tts/usage") return json(await ttsUsage(env));
    if (url.pathname === "/api/stt/soniox-key" && req.method === "POST") return handleSonioxKey(env);
    if (url.pathname === "/api/stt/usage" && req.method === "POST") return handleSttUsage(req, env);
    if (url.pathname === "/api/stt/usage") return json({ ...(await sttUsage(env)), configured: Boolean(env.SONIOX_API_KEY) });
    if (url.pathname === "/api/lesson/plan" && req.method === "POST") return handlePlan(req, env);
    if (url.pathname === "/api/session/end" && req.method === "POST") return handleSessionEnd(req, env);
    if (url.pathname === "/api/feedback" && req.method === "POST") return handleFeedback(req, env);
    if (url.pathname === "/api/words") return handleWords(env);
    if (url.pathname === "/api/words/update" && req.method === "POST") return handleWordUpdate(req, env);
    if (url.pathname === "/api/hook" && req.method === "POST") return handleHook(req, env);
    if (url.pathname === "/api/quickcheck" && req.method === "POST") return handleQuickcheck(env);
    if (url.pathname === "/api/quickcheck/result" && req.method === "POST") return handleQuickcheckResult(req, env);
    if (url.pathname === "/api/quiz" && req.method === "POST") return handleQuiz(req, env);
    if (url.pathname === "/api/quiz/result" && req.method === "POST") return handleQuizResult(req, env);
    if (url.pathname === "/api/export") return handleExport(env);
    if (url.pathname === "/api/import" && req.method === "POST") return handleImport(req, env);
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
      { type: "text" as const, text: plan.kind === "workshop" ? workshopPrompt : partnerPrompt, cache_control: { type: "ephemeral" as const } },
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
const FIT_PROMPT = `A beginner Japanese learner (about JLPT N5–N4) is about to do a spoken roleplay. You get the scene and a list of words they are reviewing, most urgent first. Pick up to 3 words that would come up naturally in this scene: something the learner could plausibly need to say there, or that the other person would plausibly say to them, without the conversation being bent out of shape. Aim for a mix of word types (nouns, verbs, adjectives, expressions) rather than all one kind, and prefer earlier words when the fit is equally good. Pick none rather than a forced fit. Reply with only a JSON array of the chosen ids, best first, e.g. ["払う|はらう"] or [].`;

/** Asks Haiku which review words fit the scene; pickLesson falls back to a text match if this throws. */
function fitPicker(env: Env): FitPicker {
  return async (scene, candidates) => {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 8000, maxRetries: 0 });
    const msg = await client.messages.create({
      model: MODELS.haiku,
      max_tokens: 200,
      system: FIT_PROMPT,
      messages: [
        {
          role: "user",
          content: JSON.stringify({
            scene: { title: `${scene.title} (${scene.title_en})`, place: scene.place, partner: scene.partner.role, goal: scene.goal_en, flow: scene.flow },
            words: candidates.map(({ id, word, gloss }) => ({ id, word, gloss })),
          }),
        },
      ],
      thinking: { type: "disabled" },
    });
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const ids: unknown = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
    if (!Array.isArray(ids)) throw new Error("not an array");
    return ids.filter((x): x is string => typeof x === "string");
  };
}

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
    fit: fitPicker(env),
  });
  const progress = (
    await env.DB.prepare("SELECT scene_id, tier_reached, runs FROM scene_progress").all<{ scene_id: string; tier_reached: number; runs: number }>()
  ).results;
  const byId = new Map(progress.map((p) => [p.scene_id, p]));
  const scenes = SCENES.map((s) => ({
    id: s.id,
    type: s.type,
    ...(s.real ? { real: true } : {}),
    stage: s.stage,
    title: s.title,
    title_en: s.title_en,
    role: s.partner.role,
    gender: s.partner.gender ?? "",
    goal_en: s.goal_en,
    tierReached: byId.get(s.id)?.tier_reached ?? 0,
    runs: byId.get(s.id)?.runs ?? 0,
  }));
  const qc = await quickcheckStatus(env.DB);
  return json({ plan, scenes, quickcheck: qc });
}

// ---------- app feedback ----------
const MAX_FEEDBACK_CHARS = 10_000; // pasted notes can be long
const MAX_FEEDBACK_CONTEXT = 8;

const MAX_FEEDBACK_LOG_CHARS = 300_000;

/**
 * Saves feedback about the app to `requests`. Body: {text, sessionId?, sceneId?, context?: Turn[], log?}.
 * An attached app log (mic + latency diagnostics) is stored in context_json as {context, log}.
 */
async function handleFeedback(req: Request, env: Env): Promise<Response> {
  let body: { text?: unknown; sessionId?: unknown; sceneId?: unknown; context?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_FEEDBACK_CHARS) return json({ error: text ? "too_long" : "bad_text" }, 400);
  const str = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : null);
  const context = (Array.isArray(body.context) ? body.context : [])
    .filter((t): t is Turn => (t?.role === "user" || t?.role === "assistant") && typeof t.content === "string")
    .slice(-MAX_FEEDBACK_CONTEXT)
    .map((t) => ({ role: t.role, content: t.content.slice(0, MAX_TURN_CHARS) }));
  const log = (body as { log?: unknown }).log;
  let contextJson = JSON.stringify(context);
  if (log && typeof log === "object") {
    contextJson = JSON.stringify({ context, log });
    if (contextJson.length > MAX_FEEDBACK_LOG_CHARS) return json({ error: "log_too_big" }, 413);
  }
  const row = await env.DB.prepare(
    "INSERT INTO requests (created, text, session_id, scene_id, context_json) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id",
  )
    .bind(new Date().toISOString(), text, str(body.sessionId, 64), str(body.sceneId, 64), contextJson)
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

const TRANSLATE_PROMPT = `Translate one line from a spoken Japanese lesson into natural English for a beginner learner.
The line may be from a shop clerk, a teacher, the learner (speech recognition, possibly garbled or ungrammatical), or an app status message.
Translate what it actually says, keeping its tone and politeness level; don't correct the Japanese or explain it.
If it is garbled, give the most likely meaning and add "(unclear)".
Reply with only the English translation.`;

/** Body: {text}. Returns {en}: a whole-line English translation. */
async function handleTranslate(req: Request, env: Env): Promise<Response> {
  let body: { text?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_ANNOTATE_CHARS) return json({ error: "bad_text" }, 400);
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  try {
    const msg = await client.messages.create({
      model: MODELS.haiku,
      max_tokens: 300,
      system: TRANSLATE_PROMPT,
      messages: [{ role: "user", content: text }],
      thinking: { type: "disabled" },
    });
    const en = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    if (!en) return json({ error: "empty" }, 502);
    return json({ en });
  } catch (err) {
    const msg = err instanceof Anthropic.APIError ? `${err.status ?? ""} ${err.message}` : (err as Error)?.message ?? "error";
    return json({ error: msg.replace(/\s+/g, " ").slice(0, 300) }, 502);
  }
}

/**
 * Body: {word, reading, gloss, answer}. Returns {ok}: does the learner's English (from speech recognition)
 * show they understood the Japanese word? Used for listening checks when the local gloss match fails.
 */
async function handleJudge(req: Request, env: Env): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const s = (k: string, max: number) => (typeof body[k] === "string" ? (body[k] as string).trim().slice(0, max) : "");
  const word = s("word", 40);
  const answer = s("answer", 200);
  if (!word || !answer) return json({ error: "bad_request" }, 400);
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  try {
    const msg = await client.messages.create({
      model: MODELS.haiku,
      max_tokens: 5,
      system:
        "A Japanese learner heard a word and said what it means in English (via speech recognition, so expect small mishearings). " +
        "Reply yes if their answer shows they understood the word: a synonym, a close or related sense, or the right idea in other words all count. " +
        "Reply no if it is a different word's meaning or too vague to tell. Reply with only yes or no.",
      messages: [{ role: "user", content: `Word: ${word} (${s("reading", 40)})
Dictionary meanings: ${s("gloss", 300)}
Their answer: ${answer}` }],
      thinking: { type: "disabled" },
    });
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim().toLowerCase();
    return json({ ok: text.startsWith("yes") });
  } catch (err) {
    return json({ error: String((err as Error)?.message ?? err).slice(0, 300) }, 502);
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

// ---------- Soniox speech-to-text ----------
// The browser streams audio straight to Soniox with a short-lived key minted here, so the real key never
// leaves the Worker. The client reports the seconds it sent; the monthly cap refuses new keys once reached.

/** A single-use Soniox key for one WebSocket session. */
async function handleSonioxKey(env: Env): Promise<Response> {
  if (!env.SONIOX_API_KEY) return json({ error: "soniox_not_configured" }, 501);
  const usage = await sttUsage(env);
  if (usage.seconds >= usage.limit) {
    return json({ error: `monthly limit reached (${Math.round(usage.seconds / 60)} of ${Math.round(usage.limit / 60)} minutes)` }, 429);
  }
  const res = await fetch("https://api.soniox.com/v1/auth/temporary-api-key", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.SONIOX_API_KEY}` },
    body: JSON.stringify({
      usage_type: "transcribe_websocket",
      expires_in_seconds: 60,
      single_use: true,
      max_session_duration_seconds: 900,
    }),
  });
  if (!res.ok) return json({ error: `soniox ${res.status}: ${(await res.text()).slice(0, 200)}` }, 502);
  const { api_key } = (await res.json()) as { api_key?: string };
  if (!api_key) return json({ error: "no_key" }, 502);
  return json({ api_key });
}

/** Most one report can add: a session lasts at most 900 s (the key's max_session_duration_seconds). */
const MAX_STT_REPORT_SECONDS = 900;

/** The client reports seconds of audio it sent to Soniox. Body: {seconds}. */
async function handleSttUsage(req: Request, env: Env): Promise<Response> {
  let body: { seconds?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const seconds = body.seconds;
  if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 1 || seconds > MAX_STT_REPORT_SECONDS) {
    return json({ error: "bad_request" }, 400);
  }
  const month = new Date().toISOString().slice(0, 7);
  await env.DB.prepare(
    "INSERT INTO stt_usage (month, seconds) VALUES (?1, ?2) ON CONFLICT(month) DO UPDATE SET seconds = seconds + ?2",
  )
    .bind(month, seconds)
    .run();
  return json(await sttUsage(env));
}

/** Seconds sent to Soniox this calendar month (UTC) and the configured cap. */
async function sttUsage(env: Env): Promise<{ month: string; seconds: number; limit: number }> {
  const month = new Date().toISOString().slice(0, 7);
  const row = await env.DB.prepare("SELECT seconds FROM stt_usage WHERE month = ?1").bind(month).first<{ seconds: number }>();
  const limit = Number(env.STT_MONTHLY_SECONDS_LIMIT) || 0; // unset or invalid → 0 → Soniox refused (fails closed)
  return { month, seconds: row?.seconds ?? 0, limit };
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
