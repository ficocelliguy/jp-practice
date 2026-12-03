// Phase 0 spike: hands-free loop  Web Speech (ja-JP) → /api/turn (Claude, streamed) → speechSynthesis.
// After one tap on Start, the loop runs by voice until Stop / 終わり / long silence.

import "./style.css";
import { Listener, sttSupported, type SttError } from "./stt";
import { Speaker, defaultCloudChoice, loadCloudVoices, loadVoices, type CloudVoice, type Engine, type Tag } from "./tts";
import { Recorder, toWav16k } from "./recorder";
import { streamTurn, type LineTag, type Message, type TurnTimings } from "./turn";

// ---------- settings ----------
interface Settings {
  passcode: string;
  model: "haiku" | "sonnet";
  patienceMs: number;
  rate: number;
  ttsEngine: Engine;
  cloudPartner: string;
  cloudTeacher: string;
  cloudEnglish: string;
  partnerVoice: string;
  teacherVoice: string;
  englishVoice: string;
  audioOnly: boolean;
  dualAsr: boolean;
}
const DEFAULTS: Settings = {
  passcode: "",
  model: "haiku",
  patienceMs: 1200,
  rate: 1,
  ttsEngine: "cloud",
  cloudPartner: "",
  cloudTeacher: "",
  cloudEnglish: "",
  partnerVoice: "",
  teacherVoice: "",
  englishVoice: "",
  audioOnly: false,
  dualAsr: true,
};
const settings: Settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("settings") ?? "{}") };
const saveSettings = () => localStorage.setItem("settings", JSON.stringify(settings));

const NUDGE_AFTER_MS = 15_000; // quiet this long → partner prompts once
const PAUSE_AFTER_MS = 60_000; // quiet this long → session pauses
// Saying any of these anywhere in a turn also gets that turn transcribed in English.
const ENGLISH_TRIGGER = /英語|えいご|エイゴ|イングリッシュ|english|\bego\b/i;
const FILLER_RE = /(えーと|ええと|えっと|あのー?|うーん)[、。\s]*$/; // trailing filler → wait longer

// ---------- dom ----------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $("status");
const statusLabel = $("status-label");
const liveEl = $("live");
const startBtn = $<HTMLButtonElement>("start");
const transcriptEl = $("transcript");
const latencyEl = $("latency");
const logBody = $("log-body");
const voicesEl = $("voices");

// ---------- state ----------
type State = "idle" | "listening" | "thinking" | "speaking" | "paused";
let state: State = "idle";
let history: Message[] = [];
let lastReply: { tag: Tag; text: string }[] = [];
let utterance = "";
let lastSpeechAt = 0;
let listenStartedAt = 0;
let nudged = false;
let patienceTimer: number | undefined;
let restartTimes: number[] = [];
let abortCtl: AbortController | null = null;
let wakeLock: WakeLockSentinel | null = null;
interface TurnLog {
  n: number;
  model: string;
  heard: string;
  patienceMs: number;
  endToRequestMs: number;
  requestToFirstByteMs?: number;
  requestToFirstPieceMs?: number;
  requestToFirstAudioMs?: number;
  speechEndToAudioMs?: number;
  englishAsrMs?: number;
  tts?: string;
  ttsChars?: number;
  server?: Record<string, unknown>;
}
const turnLog: TurnLog[] = JSON.parse(localStorage.getItem("turnLog") ?? "[]");

const speaker = new Speaker({
  partner: settings.partnerVoice,
  teacher: settings.teacherVoice,
  english: settings.englishVoice,
});
let cloudErrorShown = false;
speaker.onCloudError = (msg) => {
  if (cloudErrorShown) return;
  cloudErrorShown = true;
  note(`Google voice failed (${msg}); using the phone voice for now.`);
};
function applyVoiceSettings() {
  speaker.rate = settings.rate;
  speaker.passcode = settings.passcode;
  speaker.engine = settings.ttsEngine;
  speaker.choice = { partner: settings.partnerVoice, teacher: settings.teacherVoice, english: settings.englishVoice };
  speaker.cloudChoice = { partner: settings.cloudPartner, teacher: settings.cloudTeacher, english: settings.cloudEnglish };
  document.body.dataset.engine = settings.ttsEngine;
}
applyVoiceSettings();

const recorder = new Recorder();

const listener = new Listener({
  onPartial(text) {
    if (state !== "listening") return;
    if (text) {
      lastSpeechAt = performance.now();
      clearTimeout(patienceTimer);
    }
    liveEl.textContent = utterance + text;
  },
  onFinal(text) {
    if (state !== "listening") return;
    utterance += text;
    lastSpeechAt = performance.now();
    clearTimeout(patienceTimer);
    liveEl.textContent = utterance;
  },
  onEnd() {
    if (state !== "listening") return;
    if (utterance.trim()) {
      // Patience window: keep listening; submit only if nothing more is said.
      const wait = FILLER_RE.test(utterance) ? settings.patienceMs * 3 : settings.patienceMs;
      clearTimeout(patienceTimer);
      patienceTimer = window.setTimeout(() => {
        if (state === "listening") submitUtterance();
      }, wait);
    } else {
      const quietFor = performance.now() - listenStartedAt;
      if (quietFor > PAUSE_AFTER_MS) return pause("聞こえなかったので一時停止しました");
      if (quietFor > NUDGE_AFTER_MS && !nudged) {
        nudged = true;
        return sendTurn("[SILENCE]", "");
      }
    }
    restartRecognizer();
  },
  onError(code: SttError) {
    if (code === "no-speech" || code === "aborted") return; // onEnd follows and restarts
    if (code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture") {
      stop(`マイクが使えません (${code})`);
    } else {
      note(`STT error: ${code}`);
    }
  },
});

// ---------- loop ----------
function setState(s: State) {
  state = s;
  statusEl.dataset.state = s;
  statusLabel.textContent =
    { idle: "スタートを押してください", listening: listener.lang === "en-US" ? "Listening (English)…" : "聞いています…", thinking: "考え中…", speaking: "話しています", paused: "一時停止中" }[s];
  startBtn.textContent = s === "idle" ? "Start lesson" : s === "paused" ? "Resume" : "Stop";
}

/** Restart the recognizer, backing off if Chrome keeps ending it immediately. */
function restartRecognizer() {
  const now = performance.now();
  restartTimes = restartTimes.filter((t) => now - t < 3000);
  restartTimes.push(now);
  const delay = restartTimes.length > 4 ? 800 : 0;
  window.setTimeout(() => {
    if (state !== "listening") return;
    try {
      listener.start();
    } catch (e) {
      note(`restart failed: ${(e as Error).message}`);
      window.setTimeout(() => state === "listening" && listener.start(), 1000);
    }
  }, delay);
}

/** Set by the "English" command or a garbled-English turn: the next listen uses the English recognizer once. */
let englishNext = false;

function listen() {
  listener.lang = englishNext ? "en-US" : "ja-JP";
  englishNext = false;
  utterance = "";
  liveEl.textContent = "";
  listenStartedAt = performance.now();
  lastSpeechAt = 0;
  setState("listening");
  try {
    listener.start();
  } catch (e) {
    note(`listen failed: ${(e as Error).message}`);
  }
  if (settings.dualAsr && listener.lang === "ja-JP") void recorder.start();
}

function submitUtterance() {
  clearTimeout(patienceTimer);
  listener.abort();
  const recording = recorder.stop();
  const heard = utterance.trim();
  utterance = "";
  liveEl.textContent = "";
  const spokeEnglish = listener.lang === "en-US";
  if (!heard) return listen();
  nudged = false;
  if (spokeEnglish) return sendTurn(`[EN] ${heard}`, heard);
  if (handleCommand(heard)) return;
  if (ENGLISH_TRIGGER.test(heard) || looksLikeEnglish(heard)) return dualTranscribe(heard, recording);
  sendTurn(heard, heard);
}

/**
 * The turn mentions English (or looks like English the Japanese recognizer mangled): transcribe the
 * recorded audio in English too, and let Claude use whichever transcript makes sense.
 */
async function dualTranscribe(heard: string, recording: Promise<Blob | null>) {
  addLine("you", heard);
  setState("thinking");
  const started = performance.now();
  let english = "";
  let problem = "";
  try {
    const blob = await recording;
    if (!blob) problem = recorder.lastError || "no recording";
    else {
      const res = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "content-type": "audio/wav", "x-passcode": settings.passcode },
        body: await toWav16k(blob),
      });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (res.ok && data.text) english = data.text;
      else problem = data.error ?? `HTTP ${res.status}`;
    }
  } catch (e) {
    problem = (e as Error).message;
  }
  if (state !== "thinking") return; // paused or stopped meanwhile
  const asrMs = Math.round(performance.now() - started);
  if (english) {
    addLine("you-en", english);
    return sendTurn(`[ASR-JA] ${heard}\n[ASR-EN] ${english}`, "", asrMs);
  }
  note(`English transcription unavailable (${problem})`);
  if (looksLikeEnglish(heard)) return askForEnglish("Sorry, I didn't catch that. Go ahead in English.");
  sendTurn(heard, "", asrMs);
}

/** Mostly Latin letters and at least two words: probably English heard by the Japanese recognizer. */
function looksLikeEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  const latin = text.match(/[A-Za-z]/g) ?? [];
  return latin.length >= 4 && latin.length / Math.max(1, letters.length) >= 0.6 && /[A-Za-z]+\W+[A-Za-z]+/.test(text);
}

function askForEnglish(prompt: string) {
  englishNext = true;
  lastReply = [{ tag: "TE", text: prompt }];
  addLine("TE", prompt);
  setState("speaking");
  speaker.onIdle = () => state === "speaking" && listen();
  speaker.speak("TE", prompt);
}

/** Local voice commands that never need the model. Only short utterances count as commands. */
function handleCommand(heard: string): boolean {
  const t = heard.replace(/[\s。、！？!?.]/g, "").toLowerCase();
  if (t.length > 12) return false;
  if (/^(english|englishplease|イングリッシュ|イングリッシュプリーズ|英語モード|えいごモード)$/.test(t)) {
    addLine("you", heard);
    askForEnglish("Go ahead in English.");
    return true;
  }
  if (/^(もう一度|もういちど|もう一回|もういっかい|アゲイン|again)(お願いします|おねがいします|ください)?$/.test(t)) {
    addLine("you", heard);
    replay();
    return true;
  }
  if (/^(ゆっくり|ゆっくりお願いします|ゆっくりおねがいします|もっとゆっくり|slower)$/.test(t)) {
    addLine("you", heard);
    settings.rate = Math.max(0.6, +(settings.rate - 0.15).toFixed(2));
    speaker.rate = settings.rate;
    saveSettings();
    syncSettingsForm();
    replay();
    return true;
  }
  if (/^(ちょっと待って|ちょっとまって|待って|まって|pause)$/.test(t)) {
    addLine("you", heard);
    pause("一時停止しました");
    return true;
  }
  if (/^(終わり|おわり|終わります|おわります|おしまい|finish)$/.test(t)) {
    addLine("you", heard);
    sendTurn("[WRAPUP]", "");
    return true;
  }
  return false;
}

function replay() {
  if (!lastReply.length) return listen();
  setState("speaking");
  speaker.onIdle = () => state === "speaking" && listen();
  for (const l of lastReply) speaker.speak(l.tag, l.text);
}

async function sendTurn(userContent: string, shownText: string, englishAsrMs?: number) {
  listener.abort();
  recorder.discard();
  if (shownText) addLine("you", shownText);
  history.push({ role: "user", content: userContent });
  setState("thinking");

  const speechEnd = lastSpeechAt || performance.now();
  const timings: TurnTimings = { requestAt: performance.now() };
  const log: TurnLog = {
    n: turnLog.length + 1,
    model: settings.model,
    heard: userContent,
    patienceMs: settings.patienceMs,
    endToRequestMs: Math.round(timings.requestAt - speechEnd),
    englishAsrMs,
    tts: speaker.usingCloud ? "google" : "phone",
  };
  const cloudCharsBefore = speaker.cloudChars;
  speaker.onFirstAudio = () => {
    const t = performance.now();
    log.requestToFirstAudioMs = Math.round(t - timings.requestAt);
    log.speechEndToAudioMs = Math.round(t - speechEnd);
    showLatency(log);
  };

  const replyLines: string[] = [];
  lastReply = [];
  let streamDone = false;
  let failed = false;
  speaker.onIdle = () => {
    if (streamDone && state === "speaking") listen();
  };

  abortCtl = new AbortController();
  try {
    await streamTurn(
      history,
      { model: settings.model, passcode: settings.passcode, signal: abortCtl.signal },
      (tag: LineTag, text: string) => {
        if (tag === "META") {
          try {
            log.server = JSON.parse(text);
          } catch {
            /* ignore */
          }
          return;
        }
        if (tag === "ERR") {
          failed = true;
          note(`Error: ${text}`);
          return;
        }
        if (state === "thinking") setState("speaking");
        replyLines.push(`[${tag}] ${text}`);
        lastReply.push({ tag, text });
        addLine(tag, text);
        speaker.speak(tag, text);
      },
      timings,
    );
  } catch (e) {
    if ((e as Error).name === "AbortError") {
      // Paused/stopped mid-reply: keep history alternating user/assistant.
      if (replyLines.length) history.push({ role: "assistant", content: replyLines.join("\n") });
      else history.pop();
      return;
    }
    failed = true;
    note(`Network error: ${(e as Error).message}`);
  }
  streamDone = true;

  if (timings.firstByteAt) log.requestToFirstByteMs = Math.round(timings.firstByteAt - timings.requestAt);
  if (timings.firstPieceAt) log.requestToFirstPieceMs = Math.round(timings.firstPieceAt - timings.requestAt);
  log.ttsChars = speaker.cloudChars - cloudCharsBefore; // sentences still queued are counted already
  turnLog.push(log);
  localStorage.setItem("turnLog", JSON.stringify(turnLog.slice(-200)));
  renderLog();

  if (replyLines.length) {
    history.push({ role: "assistant", content: replyLines.join("\n") });
  } else {
    history.pop(); // keep user/assistant alternation intact
  }
  if (failed && !replyLines.length) return pause("エラーで一時停止しました");
  if (userContent === "[WRAPUP]") {
    speaker.onIdle = () => stop("おつかれさまでした！");
    if (!speaker.speaking) stop("おつかれさまでした！");
    return;
  }
  if (!speaker.speaking && state !== "paused" && state !== "idle") listen();
}

// ---------- session control ----------
async function start() {
  if (!sttSupported()) return note("This browser has no speech recognition. Use Chrome on Android.");
  if (!settings.passcode) {
    (document.getElementById("settings") as HTMLDetailsElement).open = true;
    return note("Enter the passcode in Settings first.");
  }
  speaker.unlock(); // inside the tap gesture
  await requestWakeLock();
  history = [];
  lastReply = [];
  transcriptEl.replaceChildren();
  nudged = false;
  sendTurn("[START]", "");
}

function pause(reason: string) {
  clearTimeout(patienceTimer);
  listener.abort();
  recorder.discard();
  speaker.cancel();
  abortCtl?.abort();
  setState("paused");
  note(reason);
}

function resume() {
  speaker.unlock();
  requestWakeLock();
  nudged = false;
  listen();
}

function stop(reason?: string) {
  clearTimeout(patienceTimer);
  listener.abort();
  recorder.discard();
  speaker.cancel();
  abortCtl?.abort();
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  setState("idle");
  if (reason) note(reason);
}

startBtn.addEventListener("click", () => {
  if (state === "idle") start();
  else if (state === "paused") resume();
  else stop("停止しました");
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && state !== "idle" && state !== "paused") pause("画面が隠れたので一時停止しました");
});

async function requestWakeLock() {
  try {
    wakeLock = await navigator.wakeLock?.request("screen");
  } catch {
    /* not critical */
  }
}

// ---------- rendering ----------
const LABEL: Record<string, string> = { you: "You", "you-en": "You (EN)", P: "店員", T: "先生", TE: "Teacher", R: "Say:" };
function addLine(kind: string, text: string) {
  const row = document.createElement("div");
  row.className = `line line-${kind}`;
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = LABEL[kind] ?? kind;
  const body = document.createElement("span");
  body.className = "text";
  body.lang = kind === "TE" ? "en" : "ja";
  body.textContent = text;
  row.append(who, body);
  transcriptEl.append(row);
  row.scrollIntoView({ block: "end", behavior: "smooth" });
}

function note(text: string) {
  addLine("note", text);
}

function showLatency(l: TurnLog) {
  const s = (ms?: number) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)}s`);
  latencyEl.textContent = `stop talking → voice: ${s(l.speechEndToAudioMs)}  (wait ${s(l.endToRequestMs)}, model+tts ${s(l.requestToFirstAudioMs)})`;
}

function renderLog() {
  logBody.replaceChildren(
    ...turnLog
      .slice(-30)
      .reverse()
      .map((l) => {
        const tr = document.createElement("tr");
        const srv = (l.server ?? {}) as Record<string, number | string | null>;
        const cells = [
          l.n,
          l.model,
          l.endToRequestMs,
          l.requestToFirstByteMs ?? "",
          l.requestToFirstAudioMs ?? "",
          l.speechEndToAudioMs ?? "",
          srv.firstTokenMs ?? "",
          `${srv.in ?? ""}/${srv.cacheRead ?? ""}/${srv.out ?? ""}`,
        ];
        for (const c of cells) {
          const td = document.createElement("td");
          td.textContent = String(c);
          tr.append(td);
        }
        return tr;
      }),
  );
}

// ---------- settings form ----------
const form = $<HTMLFormElement>("settings-form");
function syncSettingsForm() {
  for (const [k, v] of Object.entries(settings)) {
    const el = form.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement | null;
    if (!el) continue;
    if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = Boolean(v);
    else el.value = String(v);
  }
  document.body.classList.toggle("audio-only", settings.audioOnly);
  $("rate-value").textContent = settings.rate.toFixed(2);
  $("patience-value").textContent = `${(settings.patienceMs / 1000).toFixed(1)}s`;
}
form.addEventListener("input", () => {
  const f = new FormData(form);
  settings.passcode = String(f.get("passcode") ?? "");
  settings.model = f.get("model") === "sonnet" ? "sonnet" : "haiku";
  settings.patienceMs = Number(f.get("patienceMs"));
  settings.rate = Number(f.get("rate"));
  const passcodeChanged = settings.passcode !== String(f.get("passcode") ?? "");
  settings.passcode = String(f.get("passcode") ?? "");
  settings.ttsEngine = f.get("ttsEngine") === "phone" ? "phone" : "cloud";
  settings.cloudPartner = String(f.get("cloudPartner") ?? settings.cloudPartner);
  settings.cloudTeacher = String(f.get("cloudTeacher") ?? settings.cloudTeacher);
  settings.cloudEnglish = String(f.get("cloudEnglish") ?? settings.cloudEnglish);
  settings.partnerVoice = String(f.get("partnerVoice") ?? "");
  settings.teacherVoice = String(f.get("teacherVoice") ?? "");
  settings.englishVoice = String(f.get("englishVoice") ?? "");
  settings.audioOnly = f.get("audioOnly") === "on";
  settings.dualAsr = f.get("dualAsr") === "on";
  applyVoiceSettings();
  saveSettings();
  syncSettingsForm();
  if (passcodeChanged) refreshCloudVoices();
});

// Picking a voice plays a short sample in it (not mid-lesson, where the mic would hear it).
const VOICE_SAMPLES: Record<string, [Tag, string]> = {
  cloudPartner: ["P", "いらっしゃいませ。温めますか？"],
  partnerVoice: ["P", "いらっしゃいませ。温めますか？"],
  cloudTeacher: ["T", "いいですね！もう一度言ってみましょう。"],
  teacherVoice: ["T", "いいですね！もう一度言ってみましょう。"],
  cloudEnglish: ["TE", "Nice job. Try saying it once more."],
  englishVoice: ["TE", "Nice job. Try saying it once more."],
  ttsEngine: ["P", "いらっしゃいませ。温めますか？"],
};
form.addEventListener("change", (e) => {
  const sample = VOICE_SAMPLES[(e.target as HTMLSelectElement).name];
  if (!sample || (state !== "idle" && state !== "paused")) return;
  speaker.cancel();
  speaker.unlock();
  speaker.onIdle = null;
  speaker.speak(sample[0], sample[1]);
});

/** Load Google voices into the settings, picking defaults the first time. */
async function refreshCloudVoices() {
  const status = $("cloud-status");
  if (!settings.passcode) {
    status.textContent = "Enter the passcode to load Google voices.";
    return;
  }
  const voices = await loadCloudVoices(settings.passcode);
  if (!voices || !voices.ja.length) {
    status.textContent = "Google voices aren't available (key not set up yet?). Using the phone voice.";
    return;
  }
  const names = new Set([...voices.ja, ...voices.en].map((v) => v.name));
  if (![settings.cloudPartner, settings.cloudTeacher, settings.cloudEnglish].every((n) => names.has(n))) {
    const d = defaultCloudChoice(voices);
    settings.cloudPartner = names.has(settings.cloudPartner) ? settings.cloudPartner : d.partner;
    settings.cloudTeacher = names.has(settings.cloudTeacher) ? settings.cloudTeacher : d.teacher;
    settings.cloudEnglish = names.has(settings.cloudEnglish) ? settings.cloudEnglish : d.english;
    saveSettings();
  }
  const label = (v: CloudVoice) => `${v.name.replace(/^[a-z]+-[A-Z]+-/, "")} (${v.gender.toLowerCase()})`;
  const fill = (name: string, list: CloudVoice[]) => {
    const sel = form.elements.namedItem(name) as HTMLSelectElement;
    sel.replaceChildren(...list.map((v) => new Option(label(v), v.name)));
  };
  fill("cloudPartner", voices.ja);
  fill("cloudTeacher", voices.ja);
  fill("cloudEnglish", voices.en);
  status.textContent = `${voices.ja.length} Japanese and ${voices.en.length} English Google voices.`;
  try {
    const res = await fetch("/api/tts/usage", { headers: { "x-passcode": settings.passcode } });
    const u = (await res.json()) as { chars?: number; limit?: number };
    if (res.ok && u.limit) status.textContent += ` Used this month: ${(u.chars ?? 0).toLocaleString()} of ${u.limit.toLocaleString()} characters.`;
  } catch {
    /* usage display is optional */
  }
  applyVoiceSettings();
  syncSettingsForm();
}
refreshCloudVoices();

$("copy-log").addEventListener("click", async () => {
  const data = JSON.stringify({ userAgent: navigator.userAgent, voices: (refreshVoices(), voiceSummary), turns: turnLog }, null, 2);
  try {
    await navigator.clipboard.writeText(data);
    note("Latency log copied to clipboard.");
  } catch {
    note("Could not copy; clipboard blocked.");
  }
});
$("clear-log").addEventListener("click", () => {
  turnLog.length = 0;
  localStorage.removeItem("turnLog");
  renderLog();
});
$("test-voices").addEventListener("click", () => {
  speaker.unlock();
  speaker.onIdle = null;
  speaker.speak("P", "いらっしゃいませ。温めますか？");
  speaker.speak("T", "「袋はいりません」と言ってみましょう。");
  speaker.speak("TE", "This is the teacher's English voice.");
});

// Android Chrome often reports no voices until after the first user gesture or utterance,
// so the list is refreshed on every voiceschanged event and again after taps that speak.
let voiceSummary: string[] = [];
let voiceCount = -1;
function refreshVoices(voices: SpeechSynthesisVoice[] = speechSynthesis.getVoices()) {
  if (voices.length === voiceCount) return;
  voiceCount = voices.length;
  speaker.setVoices(voices);
  const ja = voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith("ja"));
  const en = voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith("en"));
  voiceSummary = voices.map((v) => `${v.name} | ${v.lang} | ${v.localService ? "local" : "network"}`);
  voicesEl.textContent = voices.length
    ? `${voices.length} voices, ${ja.length} Japanese:\n` + ja.map((v) => `• ${v.name} (${v.lang})`).join("\n")
    : "The browser hasn't listed any voices yet (tap Test voices, then reopen this panel).";
  const fill = (name: string, list: SpeechSynthesisVoice[]) => {
    const sel = form.elements.namedItem(name) as HTMLSelectElement;
    sel.replaceChildren(new Option("Default", ""), ...list.map((v) => new Option(`${v.name} (${v.lang})`, v.voiceURI)));
  };
  fill("partnerVoice", ja);
  fill("teacherVoice", ja);
  fill("englishVoice", en);
  syncSettingsForm();
}
speechSynthesis.addEventListener("voiceschanged", () => refreshVoices());
loadVoices().then(refreshVoices);
for (const id of ["start", "test-voices"]) {
  $(id).addEventListener("click", () => [300, 1500, 4000].forEach((ms) => setTimeout(() => refreshVoices(), ms)));
}

syncSettingsForm();
renderLog();
setState("idle");
if (!sttSupported()) note("Speech recognition is not available in this browser. Use Chrome on Android.");
