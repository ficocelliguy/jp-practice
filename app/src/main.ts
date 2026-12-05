// Phase 0 spike: hands-free loop  Web Speech (ja-JP) → /api/turn (Claude, streamed) → speechSynthesis.
// After one tap on Start, the loop runs by voice until Stop / 終わり / long silence.

import "./style.css";
import { Listener, sttSupported, type FinalInfo, type ListenerEvents, type RecognizerKind, type SttEngine, type SttError } from "./stt";
import { SonioxEngine } from "./soniox";
import { VoskEngine, downloadVosk, voskDownloaded } from "./vosk";
import { Speaker, defaultCloudChoice, loadCloudVoices, loadVoices, type CloudVoice, type Engine, type Tag } from "./tts";
import { Recorder, toWav16k } from "./recorder";
import { streamTurn, type LineTag, type Message, type TurnTimings } from "./turn";
import { LookupSheet, annotate, translate, renderPlain, renderTokens, type Token } from "./lookup";
import {
  LessonCard,
  endSession,
  fetchPlan,
  localDay,
  renderWrapup,
  saveHook,
  sendFeedback,
  type LessonPlan,
  type QuickcheckStatus,
  type SceneInfo,
} from "./lesson";
import {
  ANSWER_TIMEOUT_MS,
  DONT_KNOW,
  INSTANT_MS,
  QuickCheck,
  byEar,
  SKIP_ALL,
  fetchQuickcheck,
  fetchQuiz,
  judgeMeaning,
  matches,
  matchesMeaning,
  sendQuickcheck,
  sendQuiz,
} from "./quickcheck";
import { WordsDialog, updateWord } from "./words";
import { firstTimeIntro, introKind, type IntroKind } from "./intros";
import { closeOnBack } from "./back";

// ---------- settings ----------
interface Settings {
  passcode: string;
  model: "haiku" | "sonnet";
  patienceMs: number;
  rate: number;
  ttsEngine: Engine;
  cloudPartner: string;
  cloudPartnerMale: string;
  cloudTeacher: string;
  cloudEnglish: string;
  partnerVoice: string;
  teacherVoice: string;
  englishVoice: string;
  audioOnly: boolean;
  dualAsr: boolean;
  furigana: boolean;
  quickCheck: boolean;
  endQuiz: boolean;
  continuousMic: boolean;
  /** Phone = Chrome's Web Speech; Soniox (cloud) and Vosk (on-device) hear Japanese and English together. */
  recognizer: RecognizerKind;
  theme: Theme;
}
type Theme = "dark" | "sakura" | "neon" | "kyoto";
/** Browser chrome colour (Android status bar) per theme; matches --bg in style.css. */
const THEME_COLOR: Record<Theme, string> = { dark: "#14161a", sakura: "#0f1024", neon: "#07080f", kyoto: "#111916" };
const isTheme = (v: unknown): v is Theme => typeof v === "string" && v in THEME_COLOR;
const DEFAULTS: Settings = {
  passcode: "",
  model: "haiku",
  patienceMs: 1200,
  rate: 1,
  ttsEngine: "cloud",
  cloudPartner: "",
  cloudPartnerMale: "",
  cloudTeacher: "",
  cloudEnglish: "",
  partnerVoice: "",
  teacherVoice: "",
  englishVoice: "",
  audioOnly: false,
  dualAsr: false, // a second mic stream can starve Chrome's recognizer on Android (seen on the Pixel)
  furigana: true,
  quickCheck: true,
  endQuiz: true,
  continuousMic: true,
  recognizer: "phone",
  theme: "dark",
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
const micEl = $("mic");
const drillCountEl = $("drill-count");
const startBtn = $<HTMLButtonElement>("start");
const stopBtn = $<HTMLButtonElement>("stop");
const feedbackBtn = $<HTMLButtonElement>("feedback");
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
let firstSpeechAt = 0; // first recognized text since listen() (quick-check timing)
let patienceTimer: number | undefined;
let restartTimes: number[] = [];
let abortCtl: AbortController | null = null;
let streaming = false; // a reply is still arriving
let wakeLock: WakeLockSentinel | null = null;
// The lesson the next Start will run, and the one running now (its own copy: 次 swaps the plan mid-run).
let plan: LessonPlan | null = null;
let planPicked = false; // chosen in the menu rather than by the picker
let scenes: SceneInfo[] = [];
// gradedUpTo: history before this index is already graded and saved (Stop, then Resume).
let session: { id: string; started: string; plan: LessonPlan; gradedUpTo: number; hooks: { word: string; hook: string }[] } | null = null;
let quickcheck: QuickcheckStatus | null = null;
// Set by the Stop button: the stopped session can still be resumed until a new lesson starts.
let resumable = false;
// Set while the next English turn is app feedback; thenPause returns to paused once it's saved.
let feedback: { thenPause: boolean } | null = null;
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
  /** Recognizer used for the turn. */
  engine?: RecognizerKind;
  /** Last words heard (last partial) → its final text, for the turn's last phrase. */
  sttMs?: number;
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
  speaker.cloudChoice = {
    partner: settings.cloudPartner,
    partnerMale: settings.cloudPartnerMale,
    teacher: settings.cloudTeacher,
    english: settings.cloudEnglish,
  };
  document.body.dataset.engine = settings.ttsEngine;
}
applyVoiceSettings();

const recorder = new Recorder();

// Mic diagnostics: how far the current recognizer got, plus a watchdog for one that goes silent.
const MIC_STAGE = { start: "mic: starting…", audio: "mic: open, waiting for sound", sound: "mic: hearing sound", speech: "mic: hearing speech" };
let lastSttEventAt = 0;
function sttEvent() {
  lastSttEventAt = performance.now();
}
window.setInterval(() => {
  if (!micWanted()) return;
  // Chrome normally ends a recognizer within ~8 s of silence (and we restart it). No event at all for
  // 15 s means it died quietly: restart it.
  if (performance.now() - lastSttEventAt > 15_000 && !utterance) {
    micEl.textContent = "mic: recognizer stuck, restarting…";
    sttEvent();
    listener.abort();
    restartRecognizer();
  }
}, 3000);

/** Wait after the recognizer ends with text before submitting; 0 when no patience window is running. */
let patienceWait = 0;
/** Extra allowance while the next recognizer is still opening the mic (it re-arms on "audio"). */
const RESTART_GRACE_MS = 1500;
function armPatience(ms: number) {
  clearTimeout(patienceTimer);
  patienceTimer = window.setTimeout(() => {
    patienceWait = 0;
    if (state === "listening") submitUtterance();
  }, ms);
}
function disarmPatience() {
  patienceWait = 0;
  clearTimeout(patienceTimer);
}

// Mic log: one entry per recognizer, to see why the mic keeps closing and reopening. ms are from its start.
interface MicCycle {
  at: string; // wall-clock time it started
  sinceListen: number; // ms from the start of this listening turn
  state: string;
  continuous?: boolean;
  audio?: number;
  sound?: number;
  speech?: number;
  firstText?: number;
  text?: string; // what it heard (final or committed interim)
  error?: string;
  end?: number; // ms it lived; missing = the app aborted it
  alt?: string[]; // Vosk: both models' results for each phrase, to tune the pick rule
}
const micLog: MicCycle[] = JSON.parse(localStorage.getItem("micLog") ?? "[]");
let cycle: { c: MicCycle; t0: number } | null = null;
function cycleMark(key: "audio" | "sound" | "speech" | "firstText") {
  if (cycle && cycle.c[key] === undefined) cycle.c[key] = Math.round(performance.now() - cycle.t0);
}
function cycleEnd() {
  if (!cycle) return;
  const c = cycle.c;
  c.end = Math.round(performance.now() - cycle.t0);
  cycle = null;
}
function cycleStart() {
  cycle = {
    c: { at: new Date().toISOString().slice(11, 23), sinceListen: Math.round(performance.now() - listenStartedAt), state, continuous: listener.continuous },
    t0: performance.now(),
  };
  micLog.push(cycle.c);
  if (micLog.length > 80) micLog.splice(0, micLog.length - 80);
}
window.setInterval(() => localStorage.setItem("micLog", JSON.stringify(micLog)), 5000);

/** What to do about a quiet turn (answer timeout, nudge, pause), or null to keep listening. */
function silenceAction(): (() => void) | null {
  const quietFor = performance.now() - listenStartedAt;
  if (drill && !feedback) return quietFor > ANSWER_TIMEOUT_MS ? () => drillAnswer("") : null;
  if (feedback) return quietFor > NUDGE_AFTER_MS ? () => finishFeedback("No feedback heard. Back to the lesson.") : null;
  if (quietFor > PAUSE_AFTER_MS) return () => pause("聞こえなかったので一時停止しました");
  if (quietFor > NUDGE_AFTER_MS && !nudged) {
    return () => {
      nudged = true;
      sendTurn("[SILENCE]", "");
    };
  }
  return null;
}
// A continuous recognizer can stay open through a long silence without ending, so check here too.
window.setInterval(() => {
  if (state !== "listening" || !listener.active || utterance.trim() || liveEl.textContent) return;
  const act = silenceAction();
  if (!act) return;
  listener.abort();
  act();
}, 1000);

/** How long to wait after you stop talking before your turn is sent. */
function patienceFor(): number {
  // Thinking aloud in English, or recalling a warm-up word, pauses longer.
  return feedback || drill
    ? Math.max(2500, settings.patienceMs * 2)
    : FILLER_RE.test(utterance)
      ? settings.patienceMs * 3
      : settings.patienceMs;
}

/** Letters heard per language this turn (Soniox and Vosk report them), for sending English turns as [EN]. */
let utteranceLangs: Record<string, number> = {};
let lastPartialAt = 0; // when the last non-empty partial arrived
let lastSttMs: number | undefined; // last partial → final, for the debug log

const listenerEvents: ListenerEvents = {
  onTick() {
    sttEvent();
  },
  onStage(stage) {
    sttEvent();
    if (stage === "start") {
      cycleStart();
    } else cycleMark(stage);
    micEl.textContent = MIC_STAGE[stage]; // per-cycle timing stays in the mic log (Copy log), off screen
    // The patience window counts only time the mic could actually hear: restart it once the new
    // recognizer has the mic, so words said during the restart gap don't get the turn cut off.
    if (stage === "audio" && state === "listening" && patienceWait) armPatience(patienceWait);
    // Start the side recording only once the recognizer holds the mic. Opening a second stream first
    // left the recognizer with no audio on the Pixel. One recording spans the whole turn, across restarts.
    if (stage === "audio" && state === "listening" && settings.dualAsr && listener.kind === "phone" && listener.lang === "ja-JP" && !recorder.active) {
      void recorder.start();
    }
  },
  onPartial(text) {
    sttEvent();
    if (text) cycleMark("firstText");
    if (state === "paused" && wakeWords) return void wakeCommand(utterance + text);
    if (state !== "listening") return;
    if (text) {
      lastSpeechAt = lastPartialAt = performance.now();
      firstSpeechAt ||= lastSpeechAt;
      disarmPatience();
    }
    liveEl.textContent = utterance + text;
    liveEl.scrollTop = liveEl.scrollHeight; // keep the newest words in view once it outgrows its box
  },
  onFinal(text, info?: FinalInfo) {
    sttEvent();
    cycleMark("firstText");
    if (cycle) cycle.c.text = (cycle.c.text ?? "") + text;
    if (cycle && info?.detail) (cycle.c.alt ??= []).push(info.detail);
    if (lastPartialAt) lastSttMs = Math.round(performance.now() - lastPartialAt);
    for (const [lang, n] of Object.entries(info?.langs ?? {})) utteranceLangs[lang] = (utteranceLangs[lang] ?? 0) + n;
    if (state === "paused" && wakeWords) {
      utterance += text;
      if (!wakeCommand(utterance)) utterance = "";
      return;
    }
    if (state !== "listening") return;
    utterance += text;
    lastSpeechAt = performance.now();
    firstSpeechAt ||= lastSpeechAt;
    disarmPatience();
    liveEl.textContent = utterance;
    liveEl.scrollTop = liveEl.scrollHeight;
    // A continuous recognizer stays open after a phrase, so the patience window starts here, not in onEnd.
    if (listener.continuous && listener.active && utterance.trim()) {
      patienceWait = patienceFor();
      armPatience(patienceWait);
    }
  },
  onEnd() {
    sttEvent();
    cycleEnd();
    if (state === "paused" && wakeWords) {
      utterance = "";
      return restartRecognizer();
    }
    if (state !== "listening") return;
    if (utterance.trim()) {
      // Patience window: keep listening; submit only if nothing more is said.
      const wait = patienceFor();
      patienceWait = wait;
      armPatience(wait + RESTART_GRACE_MS); // re-armed with `wait` when the next recognizer opens the mic
    } else {
      const act = silenceAction();
      if (act) return act();
    }
    restartRecognizer();
  },
  onError(code: SttError) {
    sttEvent();
    if (cycle) cycle.c.error = code;
    if (code !== "aborted") micEl.textContent = `mic: ${code}`;
    if (code === "no-speech" || code === "aborted") return; // onEnd follows and restarts
    if (code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture") {
      stop(`マイクが使えません (${code})`);
    } else if (code === "quota") {
      stop("The Soniox monthly limit is reached. Pick another recognizer in Settings → Microphone.");
    } else if (code.startsWith("stt-key") || code.startsWith("vosk")) {
      // Not something a restart fixes (no Soniox key set up, models missing): stop instead of looping.
      stop(`Recognizer failed (${code}). Pick another one in Settings → Microphone.`);
    } else {
      note(`STT error: ${code}`);
    }
  },
};

function makeEngine(kind: RecognizerKind): SttEngine {
  if (kind === "soniox") return new SonioxEngine(listenerEvents, () => settings.passcode);
  if (kind === "vosk") return new VoskEngine(listenerEvents);
  return new Listener(listenerEvents);
}
let listener: SttEngine = makeEngine(settings.recognizer);

/** Swap recognizers from the settings menu; a running one is replaced and the new one picks up listening. */
function setRecognizer(kind: RecognizerKind) {
  if (listener.kind === kind) return;
  const wasActive = listener.active;
  const { lang } = listener;
  listener.abort();
  recorder.discard();
  listener = makeEngine(kind);
  listener.lang = lang;
  listener.continuous = settings.continuousMic;
  if (wasActive && micWanted()) listener.start();
}

// ---------- status label ----------
/** Hard-coded word lookups for the fixed status phrases, so they're tappable without an annotate call. */
const STATUS_TOKENS: Token[] = [
  { s: "スタート", r: "", b: "", g: "start", n: "From English \"start\"." },
  { s: "を", r: "", b: "", g: "(object marker)", n: "Marks what the verb acts on: スタートを押す, press Start." },
  { s: "押して", r: "おして", b: "押す", g: "press, push", n: "て-form of 押す, used before ください." },
  { s: "ください", r: "", b: "", g: "please (do)", n: "After a て-form verb it makes a polite request: 押してください, please press." },
  { s: "聞いて", r: "きいて", b: "聞く", g: "listen; hear", n: "て-form of 聞く. With います it means \"is listening\"." },
  { s: "話して", r: "はなして", b: "話す", g: "speak, talk", n: "て-form of 話す. With います it means \"is speaking\"." },
  { s: "います", r: "", b: "いる", g: "is (doing)", n: "て-form + います: an action in progress, like English -ing." },
  { s: "考え", r: "かんがえ", b: "考える", g: "thinking; thought", n: "Noun from 考える (to think). 考え中: thinking right now." },
  { s: "採点", r: "さいてん", b: "", g: "grading, scoring", n: "採 (take, pick) + 点 (point, mark)." },
  { s: "一時停止", r: "いちじていし", b: "", g: "pause", n: "一時 (for a moment) + 停止 (stop). The word on pause buttons." },
  { s: "中", r: "ちゅう", b: "", g: "in the middle of, -ing", n: "After a noun: that is going on now. 一時停止中: paused; 考え中: thinking." },
  { s: "再開", r: "さいかい", b: "", g: "resume, restart", n: "再 (again) + 開 (open). Say 再開 to resume the lesson." },
  { s: "で", r: "", b: "", g: "with, by (means)", n: "Marks how something is done: 「再開」で続ける, continue by saying 再開." },
  { s: "続ける", r: "つづける", b: "", g: "continue", n: "Plain form; 続けます is the polite form." },
];

/** Shows a status phrase with its Japanese words tappable (furigana hidden here; the lookup sheet shows it). */
function setStatusLabel(text: string) {
  // Tokens in the order they appear, so renderTokens can match them left to right.
  const found: { at: number; t: Token }[] = [];
  for (const t of STATUS_TOKENS) {
    for (let at = text.indexOf(t.s); at >= 0; at = text.indexOf(t.s, at + 1)) found.push({ at, t });
  }
  found.sort((a, b) => a.at - b.at);
  renderTokens(statusLabel, text, found.map((f) => f.t));
}

// ---------- loop ----------
function setState(s: State) {
  if (s !== "paused") wakeWords = false;
  state = s;
  statusEl.dataset.state = s;
  setStatusLabel(
    { idle: "スタートを押してください", listening: feedback ? "Listening for feedback…" : listener.lang === "en-US" ? "Listening (English)…" : "聞いています…", thinking: "考え中…", speaking: "話しています · tap to reply", paused: "一時停止中 · 「再開」で続ける" }[s],
  );
  startBtn.textContent = s === "idle" ? "Start lesson" : s === "paused" ? "Resume" : "Pause";
  const undoable = s === "idle" && resumable;
  stopBtn.hidden = s === "idle" && !undoable;
  stopBtn.textContent = undoable ? "Resume" : "Stop";
  stopBtn.classList.toggle("resume", undoable);
  feedbackBtn.hidden = s === "idle";
  if (s !== "listening") micEl.textContent = "";
  // Warm-up / quiz progress, e.g. "Warm-up 3/10".
  const w = drill?.current;
  drillCountEl.hidden = !w || s === "idle";
  if (drill && w) drillCountEl.textContent = `${drill.mode === "quiz" ? "Quiz" : "Warm-up"} ${drill.position}/${drill.words.length}`;
}

/** Restart the recognizer, backing off if Chrome keeps ending it immediately. */
function restartRecognizer() {
  const now = performance.now();
  restartTimes = restartTimes.filter((t) => now - t < 3000);
  restartTimes.push(now);
  const delay = restartTimes.length > 4 ? 800 : 0;
  window.setTimeout(() => {
    if (!micWanted()) return;
    try {
      listener.start();
    } catch (e) {
      note(`restart failed: ${(e as Error).message}`);
      window.setTimeout(() => micWanted() && listener.start(), 1000);
    }
  }, delay);
}

// Paused by voice or the Pause button: the mic stays on, but only listens for the commands in wakeCommand.
let wakeWords = false;
const micWanted = () => state === "listening" || (state === "paused" && wakeWords);

/** While paused, keep the recognizer running so 再開 / "resume" (or "stop", 終わり, "feedback") works by voice. */
function listenForResume() {
  wakeWords = true;
  utterance = "";
  listener.lang = "ja-JP";
  listener.continuous = settings.continuousMic;
  sttEvent();
  try {
    listener.start();
  } catch (e) {
    note(`listen failed: ${(e as Error).message}`);
  }
}

function stopWakeWords() {
  if (!wakeWords) return;
  wakeWords = false;
  listener.abort();
}

/** Act on a command heard while paused. Everything else is ignored. */
function wakeCommand(heard: string): boolean {
  const t = squash(heard);
  if (!t || t.length > 20) return false;
  if (RESUME_RE.test(t)) {
    stopWakeWords();
    resume();
  } else if (STOP_RE.test(t)) {
    stopWakeWords();
    stopResumable();
  } else if (isEndRequest(heard)) {
    stopWakeWords();
    if (streaming) abortCtl?.abort(); // settles the cut-off reply, so [WRAPUP] follows it in history
    addLine("you", heard);
    nudged = false;
    if (drill || !session) stop("おつかれさまでした！"); // no session: paused while loading
    else sendTurn("[WRAPUP]", "");
  } else if (FEEDBACK_RE.test(t)) {
    stopWakeWords();
    startFeedback();
  } else return false;
  return true;
}

/** Set by the "English" command, a garbled-English turn, or an `[ANSWER-EN]` reply: the next listen uses the English recognizer once. */
let englishNext = false;

function listen() {
  listener.lang = englishNext || feedback ? "en-US" : "ja-JP";
  englishNext = false;
  utterance = "";
  utteranceLangs = {};
  lastPartialAt = 0;
  lastSttMs = undefined;
  liveEl.textContent = "";
  disarmPatience();
  listenStartedAt = performance.now();
  lastSpeechAt = 0;
  firstSpeechAt = 0;
  speaker.sleep();
  listener.continuous = settings.continuousMic;
  setState("listening");
  try {
    listener.start();
  } catch (e) {
    note(`listen failed: ${(e as Error).message}`);
  }
}

function submitUtterance() {
  disarmPatience();
  listener.abort();
  const recording = recorder.stop();
  const heard = utterance.trim();
  utterance = "";
  liveEl.textContent = "";
  const spokeEnglish = listener.lang === "en-US";
  if (!heard) return listen();
  if (feedback) return void saveFeedback(heard);
  if (drill) return drillAnswer(heard);
  nudged = false;
  if (STOP_RE.test(squash(heard))) {
    addLine(spokeEnglish ? "you-en" : "you", heard);
    return stopResumable();
  }
  if (isEndRequest(heard)) {
    addLine(spokeEnglish ? "you-en" : "you", heard);
    return sendTurn("[WRAPUP]", "");
  }
  // Commands first, so "feedback" or "pause" works on an English-listening turn too.
  if (handleCommand(heard)) return;
  if (spokeEnglish) return sendTurn(`[EN] ${heard}`, heard);
  if (listener.kind !== "phone") {
    // Soniox and Vosk hear both languages: a mostly-English turn goes as [EN], a mixed one as heard.
    return mostlyEnglish(utteranceLangs) || looksLikeEnglish(heard) ? sendTurn(`[EN] ${heard}`, heard) : sendTurn(heard, heard);
  }
  if (settings.dualAsr && (ENGLISH_TRIGGER.test(heard) || looksLikeEnglish(heard))) return dualTranscribe(heard, recording);
  // No side recording: English the Japanese recognizer mangled gets a retry with the English recognizer.
  if (looksLikeEnglish(heard)) {
    addLine("you", heard);
    return askForEnglish("Say that again in English.");
  }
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

/** At least 60% of the letters heard were tagged English (Soniox and Vosk only). */
function mostlyEnglish(langs: Record<string, number>): boolean {
  const total = Object.values(langs).reduce((s, n) => s + n, 0);
  return total > 0 && (langs.en ?? 0) / total >= 0.6;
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
  const t = squash(heard);
  const you = listener.lang === "en-US" ? "you-en" : "you";
  if (EXPLAIN_RE.test(t)) {
    const line = lastJapaneseLine();
    if (!line) return false;
    addLine(you, heard);
    void sendTurn(`[EXPLAIN] 「${line}」`, "");
    return true;
  }
  if (t.length > 16) return false;
  if (/^(english|englishplease|イングリッシュ|イングリッシュプリーズ|英語モード|えいごモード)$/.test(t)) {
    addLine(you, heard);
    askForEnglish("Go ahead in English.");
    return true;
  }
  if (FEEDBACK_RE.test(t)) {
    addLine(you, heard);
    startFeedback();
    return true;
  }
  if (/^(もう一度|もういちど|もう一回|もういっかい|アゲイン|again)(お願いします|おねがいします|ください)?$/.test(t)) {
    addLine(you, heard);
    replay();
    return true;
  }
  if (/^(ゆっくり|ゆっくりお願いします|ゆっくりおねがいします|もっとゆっくり|slower)$/.test(t)) {
    addLine(you, heard);
    settings.rate = Math.max(0.6, +(settings.rate - 0.15).toFixed(2));
    speaker.rate = settings.rate;
    saveSettings();
    syncSettingsForm();
    replay();
    return true;
  }
  if (PAUSE_RE.test(t)) {
    addLine(you, heard);
    pause("一時停止しました。「再開」で続けます。");
    listenForResume();
    return true;
  }
  if (/^(次|つぎ|次の場面|つぎのばめん|次へ|next)$/.test(t)) {
    addLine(you, heard);
    void nextScene();
    return true;
  }
  return false;
}

// "Break that down" / "explain that" / 説明して: the teacher takes the last Japanese line apart in English.
// The Japanese recognizer may hear the English as Latin letters or katakana.
const EXPLAIN_RE =
  /^(breakthat(one)?down|breakitdown|breakdown|explainthat|explainthat(sentence|line)|explainit|ブレイクダウン|ブレークダウン|説明して|せつめいして|説明してください|せつめいしてください|今の(文|ぶん)?を?説明して(ください)?|解説して(ください)?|かいせつして(ください)?)(please)?$/;
/** The partner's last Japanese line, or the teacher's when the last reply had none. */
function lastJapaneseLine(): string {
  const p = lastReply.filter((l) => l.tag === "P").at(-1) ?? lastReply.filter((l) => l.tag === "T" || l.tag === "R").at(-1);
  return p?.text ?? "";
}

const squash = (heard: string) => heard.replace(/[\s。、！？!?.,']/g, "").toLowerCase();
const PAUSE_RE = /^(ちょっと待って|ちょっとまって|待って|まって|待ってください|まってください|一時停止|いちじていし|ポーズ|pause|pausethelesson|holdon|waitaminute|wait)$/;
const RESUME_RE = /^(再開|さいかい|再開します|さいかいします|再開してください|続けて|つづけて|続けてください|つづけてください|続けましょう|つづけましょう|もういいです|大丈夫です|だいじょうぶです|resume|continue|goon|imback|letscontinue)$/;
// The Stop button: save now, Resume stays possible. Ending the lesson politely (isEndRequest) gets a goodbye first.
const STOP_RE = /^(ストップ|すとっぷ|停止|ていし|中止|ちゅうし|stop|stopnow|stopthelesson)$/;
const FEEDBACK_RE = /^(feedback|フィードバック|フィードバックモード|メモ)$/;

/** A short turn asking to end the lesson, in Japanese or English. Longer ones reach Claude, which ends
 *  the session with an [END] line. */
function isEndRequest(heard: string): boolean {
  const t = squash(heard);
  if (t.length > 45) return false;
  return (
    /^(もう)?(終わり|おわり|おしまい|終了|しゅうりょう)(にします|にしましょう|にしたいです|です|ます|お願いします|おねがいします)?$/.test(t) ||
    /^(終わります|おわります|終わりましょう|おわりましょう|終わりたいです|おわりたいです)$/.test(t) ||
    /^(今日は|きょうは)?(ここまで)(にします|にしましょう|です)?$/.test(t) ||
    /^(ok|okay)?(lets|please|iwantto|iwouldliketo|idliketo)?(finish|end|stop|quit|wrapup|endit|stopit)(the|this)?(lesson|session|here|now|fornow|fortoday)?(andsave(my)?(progress)?)?(please)?$/.test(t) ||
    /^(save(my)?progress|imdone|thatsall(fortoday)?|thatsitfortoday)$/.test(t)
  );
}

// ---------- app feedback ----------
/** Listens for one English turn and saves it as feedback about the app; it never reaches the lesson. */
function startFeedback() {
  const thenPause = state === "paused";
  disarmPatience();
  listener.abort();
  recorder.discard();
  speaker.onIdle = null;
  speaker.cancel();
  if (streaming) abortCtl?.abort(); // the cut-off reply is kept as an interrupted turn
  feedback = { thenPause };
  note("Feedback: say it in English. Say \"cancel\" to skip.");
  setState("speaking");
  speaker.onIdle = () => state === "speaking" && listen();
  speaker.speak("TE", "What's your feedback?");
}

async function saveFeedback(text: string) {
  addLine("you-en", text);
  if (/^(cancel|never ?mind)\W*$/i.test(text)) return finishFeedback("Cancelled.");
  setState("thinking");
  let reply = "Saved.";
  try {
    const p = session?.plan ?? plan;
    await sendFeedback(settings.passcode, { text, sessionId: session?.id, sceneId: p?.sceneId, context: history.slice(-8) });
    note("Feedback saved.");
  } catch (e) {
    reply = "Sorry, I couldn't save that.";
    note(`Couldn't save feedback (${(e as Error).message}). It's still above if you want to copy it.`);
  }
  if (state !== "thinking") return; // paused or stopped meanwhile
  finishFeedback(reply);
}

function finishFeedback(reply: string) {
  const thenPause = feedback?.thenPause ?? false;
  feedback = null;
  if (thenPause) {
    setState("paused");
    listenForResume();
    return note(reply);
  }
  setState("speaking");
  speaker.onIdle = () => state === "speaking" && carryOn();
  speaker.speak("TE", reply);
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
  speaker.warmUp(); // wakes Bluetooth while Claude replies

  const speechEnd = lastSpeechAt || performance.now();
  const timings: TurnTimings = { requestAt: performance.now() };
  const log: TurnLog = {
    n: turnLog.length + 1,
    model: settings.model,
    heard: userContent,
    patienceMs: settings.patienceMs,
    endToRequestMs: Math.round(timings.requestAt - speechEnd),
    englishAsrMs,
    engine: listener.kind,
    sttMs: lastSttMs,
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
  let endRequested = userContent === "[WRAPUP]";
  // The model wrote [WRAPUP] itself (the scene's task is done): after this reply, ask it to wrap up properly.
  let wrapupNext = false;
  const next = () => (wrapupNext && !endRequested ? void sendTurn("[WRAPUP]", "") : listen());
  speaker.onIdle = () => {
    if (streamDone && state === "speaking") next();
  };

  abortCtl = new AbortController();
  const signal = abortCtl.signal;
  streaming = true;
  // Close this turn in history exactly once. Runs synchronously on abort, so whatever aborts (Stop, pause,
  // a wake-word 終わり) sees settled history before it grades or sends the next turn.
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    streaming = false;
    if (replyLines.length) history.push({ role: "assistant", content: replyLines.join("\n") });
    else history.pop(); // keep user/assistant alternation intact
  };
  signal.addEventListener(
    "abort",
    () => {
      settle();
      void flushAnnotations(); // lines shown before the interruption still get their lookups
    },
    { once: true },
  );
  try {
    await streamTurn(
      history,
      { model: settings.model, passcode: settings.passcode, signal: abortCtl.signal, plan: session?.plan ?? plan },
      (tag: LineTag, text: string) => {
        if (tag === "META") {
          try {
            log.server = JSON.parse(text);
          } catch {
            /* ignore */
          }
          return;
        }
        if (signal.aborted) return; // interrupted: nothing more from this reply
        if (tag === "END") {
          endRequested = true;
          return;
        }
        if (tag === "ERR") {
          failed = true;
          note(`Error: ${text}`);
          return;
        }
        if (tag === "CHAT") {
          replyLines.push("[CHAT]"); // marks the workshop's mini-chat for grading; not spoken
          return;
        }
        if (tag === "ANSWER-EN") {
          englishNext = true;
          return;
        }
        if (tag === "WRAPUP") {
          wrapupNext = userContent !== "[WRAPUP]"; // never loop on a wrap-up that forgot [END]
          return;
        }
        if (tag === "HOOK") {
          replyLines.push(`[HOOK] ${text}`);
          void storeHook(text);
          return;
        }
        replyLines.push(`[${tag}] ${text}`);
        lastReply.push({ tag, text });
        addLine(tag, text);
        if (state === "paused" || state === "idle") return; // held: show the text, don't speak it
        if (state === "thinking") setState("speaking");
        speaker.speak(tag, text);
      },
      timings,
    );
  } catch (e) {
    if ((e as Error).name === "AbortError") return settle(); // the abort listener has already settled it
    failed = true;
    note(`Network error: ${(e as Error).message}`);
  }
  streamDone = true;
  streaming = false;
  void flushAnnotations();

  if (timings.firstByteAt) log.requestToFirstByteMs = Math.round(timings.firstByteAt - timings.requestAt);
  if (timings.firstPieceAt) log.requestToFirstPieceMs = Math.round(timings.firstPieceAt - timings.requestAt);
  log.ttsChars = speaker.cloudChars - cloudCharsBefore; // sentences still queued are counted already
  turnLog.push(log);
  localStorage.setItem("turnLog", JSON.stringify(turnLog.slice(-200)));
  renderLog();

  if (signal.aborted) return; // cut off after the last line arrived: settled already, and the aborter moves on
  settle();
  if (failed && !replyLines.length) return pause("エラーで一時停止しました");
  if (endRequested) {
    // Finish the goodbye, then grade/save the session (and quiz, if the lesson had no warm-up).
    speaker.onIdle = () => state === "speaking" && endLesson();
    if (!speaker.speaking && state !== "idle" && state !== "paused") endLesson();
    return;
  }
  if (!speaker.speaking && (state === "speaking" || state === "thinking")) next();
}

/** A workshop's `[HOOK] word | learner | the hook` line: save it to the word right away. */
async function storeHook(line: string) {
  const [word = "", source = "", ...rest] = line.split("|").map((x) => x.trim());
  const hook = rest.join(" | ").trim();
  if (!word || !hook) return;
  const s = session;
  const id = s?.plan.words.find((w) => w.word === word)?.id;
  try {
    await saveHook(settings.passcode, { word, id, hook, source: source === "teacher" ? "teacher" : "learner" });
    s?.hooks.push({ word, hook });
    note(`Memory hook saved for ${word}: ${hook}`);
  } catch (e) {
    note(`Couldn't save the hook for ${word} (${(e as Error).message}).`);
  }
}

// ---------- session control ----------
let starting = false; // a Start tap is still loading; state stays idle until the scene begins
async function start() {
  if (starting) return;
  starting = true;
  try {
    await startLesson();
  } finally {
    starting = false;
  }
}

async function startLesson() {
  if (resumable) {
    // A new lesson instead of resuming: the stopped one is already saved.
    resumable = false;
    session = null;
    if (!planPicked) plan = null;
  }
  if (!sttSupported()) return note("This browser has no speech recognition. Use Chrome on Android.");
  if (!settings.passcode) {
    ($("connection-group") as HTMLDetailsElement).open = true;
    settingsDialog.showModal();
    return note("Enter the passcode in Settings first.");
  }
  speaker.unlock(); // inside the tap gesture
  speaker.holdFocus();
  await requestWakeLock();
  transcriptEl.replaceChildren();
  if (!plan) await loadPlan();
  if (!plan) return note("Couldn't load today's lesson; check the passcode and connection.");
  warmedUp = false;
  if (quickcheckDue()) return void startDrill(plan);
  beginScene(plan);
}

/** The lesson is over: say so out loud, so a listener with the phone away knows it's done, then stop. */
function stopAloud() {
  if (state === "idle" || state === "paused") return stop("おつかれさまでした！");
  disarmPatience();
  listener.abort();
  recorder.discard();
  setState("speaking");
  speaker.onIdle = () => state === "speaking" && stop("おつかれさまでした！");
  speaker.speak("T", "おつかれさまでした！");
  speaker.speak("TE", "That's the end of today's lesson.");
}

/** The lesson ended politely (終わり / the goodbye's [END]). Without a warm-up at the start, a short vocab quiz
 *  follows: grade first, so the quiz can pick the words this session showed you know least. */
let warmedUp = false; // this lesson started with the quick-check warm-up
async function endLesson() {
  if (!settings.endQuiz || warmedUp || !session) return stopAloud();
  const sessionId = session.id;
  listener.abort();
  setState("thinking");
  setStatusLabel("採点中…");
  const step = beginLoad();
  await finishSession();
  if (loading !== step) return; // stopped meanwhile
  let words: QuickCheck["words"] = [];
  try {
    words = (await fetchQuiz(settings.passcode, sessionId)).words;
  } catch (e) {
    note(`Quiz unavailable (${(e as Error).message}).`);
  }
  endLoad(step, () => {
    if (!words.length) return stopAloud();
    drill = new QuickCheck(words, "quiz", sessionId);
    showIntro("quiz");
    drill.next();
    note(`Quiz: ${words.length} words from today. English word → say it in Japanese. Say "skip" to finish.`);
    drillAsk([{ tag: "TE", text: "Quick quiz!" }]);
  });
}

// ---------- quick-check warm-up (CURRICULUM.md §5a) ----------
let drill: QuickCheck | null = null;

function quickcheckDue(): boolean {
  return settings.quickCheck && !!quickcheck?.active;
}

function showQuickcheckStatus() {
  lessonCard.setQuickcheck(
    quickcheckDue()
      ? `Quick check first (${quickcheck!.checked} words checked so far${quickcheck!.hitRate == null ? "" : `, ${Math.round(quickcheck!.hitRate * 100)}% of recent ones known`}; it stops once that drops under 40%): English word → say it in Japanese. Say "skip" to go to the lesson.`
      : "",
  );
}

async function startDrill(p: LessonPlan) {
  setState("thinking");
  lessonCard.setEnabled(false);
  const step = beginLoad();
  let words: QuickCheck["words"] = [];
  try {
    words = (await fetchQuickcheck(settings.passcode)).words;
  } catch (e) {
    note(`Quick check unavailable (${(e as Error).message}).`);
  }
  endLoad(step, () => {
    if (!words.length) return beginScene(p);
    drill = new QuickCheck(words);
    warmedUp = true;
    showIntro("warmup", (quickcheck?.runs ?? 0) > 0);
    drill.next();
    const listening = words.some(byEar) ? " 🎧 Japanese word → say what it means in English." : "";
    note(`Warm-up: English word → say it in Japanese.${listening} Say "skip" to go to the lesson.`);
    drillAsk([{ tag: "TE", text: "Warm up!" }]);
  });
}

/** Speak the current prompt (after any lines in `before`), then listen for the answer. */
function drillAsk(before: { tag: Tag; text: string }[] = []) {
  const w = drill?.current;
  if (!w) return finishDrill();
  const listenCheck = byEar(w);
  // Listening (and rusty checks): you hear the word in Japanese (shown only after you answer) and reply in English.
  // The listening prompt is framed as a question (「…って何？」) so it doesn't run into the previous Japanese correction.
  // The English prompt is a short question too, so a bare word like "cold" isn't heard as a stray fragment.
  const ask = `What is "${w.prompt}"?`;
  lastReply = [...before, listenCheck ? { tag: "T", text: `${w.word}って何？` } : { tag: "TE", text: ask }];
  for (const l of before) addLine(l.tag, l.text);
  if (listenCheck) addLine("note", "🎧 What does this mean? Answer in English.");
  else addLine("TE", ask);
  englishNext = listenCheck;
  void flushAnnotations();
  setState("speaking");
  speaker.onIdle = () => state === "speaking" && listen();
  for (const l of lastReply) speaker.speak(l.tag, l.text);
}

function drillAnswer(heard: string) {
  const d = drill!;
  const w = d.current!;
  const t = squash(heard);
  if (heard) addLine(byEar(w) ? "you-en" : "you", heard);
  if (SKIP_ALL.test(t)) return finishDrill();
  if (STOP_RE.test(t)) return stopResumable();
  if (isEndRequest(heard)) return stop("おつかれさまでした！");
  if (PAUSE_RE.test(t)) {
    pause("一時停止しました。「再開」で続けます。");
    return listenForResume();
  }
  if (FEEDBACK_RE.test(t)) return startFeedback();
  if (/^(もう一度|もういちど|もう一回|もういっかい|again|repeat|sayagain)$/.test(t)) return drillAsk();
  const quick = firstSpeechAt > 0 && firstSpeechAt - listenStartedAt < INSTANT_MS && !FILLER_START.test(heard);
  if (byEar(w)) {
    const answered = Boolean(heard) && !DONT_KNOW.test(t);
    if (!answered || matchesMeaning(heard, w)) return drillScore(answered ? (quick ? "instant" : "hesitant") : "miss");
    // Not a dictionary match: ask Claude whether it's a synonym or the right idea.
    setState("thinking");
    judgeMeaning(settings.passcode, w, heard)
      .catch(() => ({ ok: false }))
      .then(({ ok }) => {
        if (drill === d && d.current === w && state === "thinking") drillScore(ok ? (quick ? "instant" : "hesitant") : "miss");
      });
    return;
  }
  const ok = Boolean(heard) && !DONT_KNOW.test(t) && matches([heard], w);
  drillScore(ok ? (quick ? "instant" : "hesitant") : "miss");
}

/** Record the current word's result, say so, and move on. */
function drillScore(result: "instant" | "hesitant" | "miss") {
  const d = drill!;
  const w = d.current!;
  d.record(result);
  // Warm-up: a right answer goes straight to the next word. The quiz still confirms with a quick はい.
  const silentIfRight = d.mode !== "quiz" && result !== "miss";
  if (byEar(w)) {
    // The word and its meaning always appear in the transcript; a miss also hears the meaning spoken.
    note(`${w.word}（${w.reading}）: ${w.prompt}`);
    if (silentIfRight) {
      speaker.chime();
      return drillNext([]);
    }
    const reply: { tag: Tag; text: string }[] =
      result === "instant" ? [{ tag: "T", text: "はい！" }] : [{ tag: "TE", text: `${result === "hesitant" ? "Yes, " : ""}${w.prompt}.` }];
    return drillNext(reply);
  }
  if (silentIfRight) {
    speaker.chime();
    return drillNext([]);
  }
  // Instant: a quick はい. Otherwise you hear the word, so a miss still teaches it.
  const reply: { tag: Tag; text: string }[] = [{ tag: "T", text: result === "instant" ? "はい！" : result === "hesitant" ? `はい、${w.word}。` : `${w.word}。` }];
  drillNext(reply);
}

/** Say the reply, then ask the next word (or finish). */
function drillNext(reply: { tag: Tag; text: string }[]) {
  const d = drill!;
  if (!d.done) {
    d.next();
    return drillAsk(reply);
  }
  if (!reply.length) return finishDrill();
  lastReply = reply;
  for (const l of reply) addLine(l.tag, l.text);
  void flushAnnotations();
  setState("speaking");
  speaker.onIdle = () => state === "speaking" && finishDrill();
  for (const l of reply) speaker.speak(l.tag, l.text);
}
const FILLER_START = /^\s*(えーと|ええと|えっと|あのー?|うーん|um|uh)/i;

/** Save the answers so far (in the background), then start the lesson (warm-up) or end it (quiz). */
function finishDrill() {
  const d = drill;
  if (!d) return;
  saveDrill();
  if (state === "idle") return;
  if (d.mode === "quiz") stopAloud();
  else if (plan) beginScene(plan);
  else stop();
}

function saveDrill() {
  const d = drill;
  drill = null;
  if (!d) return;
  note(d.summary());
  if (!d.results.length) return;
  if (d.mode === "quiz") {
    sendQuiz(settings.passcode, d.sessionId, d.results)
      .then((r) => {
        const byId = new Map(d.words.map((w) => [w.id, w.word]));
        const line = r.moves.map((m) => `${byId.get(m.id) ?? m.id} ${m.famFrom}→${m.famTo}`).join("、");
        if (line) note(`Familiarity: ${line}`);
      })
      .catch((e: Error) => note(`Couldn't save the quiz (${e.message}).`));
    return;
  }
  sendQuickcheck(settings.passcode, d.results)
    .then((r) => {
      const byId = new Map(d.words.map((w) => [w.id, w.word]));
      const line = (r.moves ?? []).map((m) => `${byId.get(m.id) ?? m.id} ${m.famFrom}→${m.famTo}`).join("、");
      if (line) note(`Listening familiarity: ${line}`);
      quickcheck = { runs: r.runs, remaining: r.remaining, checked: r.checked, hitRate: r.hitRate, active: r.active };
      showQuickcheckStatus();
    })
    .catch((e: Error) => note(`Couldn't save the quick check (${e.message}).`));
}

/** The first-time card for this kind of session, above what follows; `done` = the server shows you've done it. */
function showIntro(kind: IntroKind, done = false) {
  const card = firstTimeIntro(kind, done);
  if (!card) return;
  transcriptEl.append(card);
  annotateWithin(card); // tap-to-look-up on the Japanese commands
}

function beginScene(p: LessonPlan) {
  const kind = introKind(p, scenes.find((x) => x.id === p.sceneId));
  showIntro(kind, kind !== "workshop" && scenes.some((x) => x.runs > 0 && introKind(p, x) === kind));
  if (p.forms.length) showIntro("endings");
  session = { id: crypto.randomUUID(), started: new Date().toISOString(), plan: p, gradedUpTo: 0, hooks: [] };
  speaker.partnerGender = scenes.find((x) => x.id === p.sceneId)?.gender ?? "";
  lessonCard.setEnabled(false);
  history = [];
  lastReply = [];
  nudged = false;
  sendTurn("[START]", "");
}

/** 次: grade the scene so far (in the background) and go straight into the next one, no tap needed. */
async function nextScene() {
  listener.abort();
  recorder.discard();
  setState("thinking");
  const current = session?.plan.sceneId;
  void finishSession();
  planPicked = false;
  const step = beginLoad();
  await loadPlan({ exclude: current });
  endLoad(step, () => (plan ? beginScene(plan) : pause("次の場面を読み込めませんでした")));
}

// A loading step (next scene, end-of-lesson grading, warm-up fetch) runs with no session. Pause and
// Feedback don't cancel it: its next move waits in afterLoad until Resume or the end of feedback.
let loading: object | null = null;
let afterLoad: (() => void) | null = null;

function beginLoad(): object {
  afterLoad = null;
  return (loading = {});
}

/** The step's loading is done: go on now, or keep `next` for carryOn if paused or in feedback. Stop drops it. */
function endLoad(step: object, next: () => void) {
  if (loading !== step) return;
  loading = null;
  if (state === "thinking" && !feedback) next();
  else afterLoad = next;
}

/** Back from a pause or feedback: finish a loading step, re-ask the drill word, or listen. */
function carryOn() {
  if (loading) return setState("thinking"); // endLoad goes on when it's done
  if (afterLoad) {
    const next = afterLoad;
    afterLoad = null;
    setState("thinking");
    return next();
  }
  if (drill) return drillAsk();
  listen();
}

/** Load the plan for the next Start (picker's choice unless opts name a scene or tier). */
async function loadPlan(opts: { sceneId?: string; tier?: number; exclude?: string } = {}) {
  if (!settings.passcode) return;
  try {
    const r = await fetchPlan(settings.passcode, opts);
    plan = r.plan;
    scenes = r.scenes;
    quickcheck = r.quickcheck ?? null;
    planPicked = Boolean(opts.sceneId);
    lessonCard.render(plan, scenes, planPicked);
    annotateWithin($("lesson"));
    showQuickcheckStatus();
  } catch (e) {
    note(`Lesson plan: ${(e as Error).message}`);
  }
}

const lessonCard = new LessonCard((opts) => void loadPlan(opts));

/** Grade and save the session's turns since the last save, and show the wrap-up card. With keep, the
 *  session stays resumable and a later call grades only what came after. Calls run one at a time. */
function finishSession(opts: { keep?: boolean } = {}): Promise<void> {
  const s = session;
  if (!opts.keep) session = null;
  lessonCard.setEnabled(true);
  if (!s) return grading;
  const turns = [...history];
  grading = grading.then(() => gradeTurns(s, turns));
  return grading;
}
let grading: Promise<void> = Promise.resolve();

async function gradeTurns(s: NonNullable<typeof session>, turns: Message[]) {
  const from = Math.min(s.gradedUpTo, turns.length);
  const fresh = turns.slice(from);
  const spoken = fresh.filter((t) => t.role === "user" && !/^\[(START|SILENCE|WRAPUP)\]$|^\[EXPLAIN\]/.test(t.content));
  if (spoken.length < (from ? 1 : 2)) return;
  const pending = document.createElement("div");
  pending.className = "line line-note";
  pending.textContent = from ? "Grading the rest of this session…" : "Grading this session…";
  transcriptEl.append(pending);
  try {
    const r = await endSession(settings.passcode, {
      sessionId: s.id,
      plan: s.plan,
      context: turns.slice(Math.max(0, from - 40), from),
      history: fresh,
      started: s.started,
      today: localDay(),
      model: settings.model,
    });
    if ("skipped" in r) pending.remove();
    else {
      s.gradedUpTo = turns.length;
      const card = renderWrapup(r, scenes, s.hooks);
      pending.replaceWith(card);
      annotateWithin(card); // furigana and tap-to-look-up, like transcript lines
    }
  } catch (e) {
    pending.textContent = `Couldn't save this session: ${(e as Error).message}`;
  }
  // Ready for next time, unless a lesson is running or can still be resumed.
  if (!session && !planPicked) void loadPlan();
}

function pause(reason: string) {
  feedback = null;
  wakeWords = false;
  disarmPatience();
  listener.abort();
  recorder.discard();
  speaker.cancel();
  abortCtl?.abort();
  setState("paused");
  note(reason);
}

/** Pause button: stop talking and listening so the transcript can be read. A reply still arriving keeps
 *  appearing on screen, silently. */
function hold() {
  feedback = null;
  wakeWords = false;
  disarmPatience();
  listener.abort();
  recorder.discard();
  speaker.cancel();
  speaker.onIdle = null;
  setState("paused");
}

function resume() {
  stopWakeWords();
  speaker.cancel(); // a replayed line would otherwise be heard by the mic
  speaker.unlock();
  speaker.holdFocus();
  requestWakeLock();
  nudged = false;
  if (streaming && !drill) {
    // The reply is still arriving: speak the rest of it, then listen (sendTurn does that when it ends).
    setState("thinking");
    speaker.onIdle = () => !streaming && state === "speaking" && listen();
    return;
  }
  carryOn();
}

/** Replay one transcript line in its own voice. Interrupts whatever is playing. */
function replayLine(tag: Tag, text: string) {
  speaker.unlock();
  const rearm = wakeWords;
  stopWakeWords(); // the mic would hear the replay
  if (state === "thinking" || state === "speaking") hold();
  speaker.cancel();
  if (state === "listening") {
    disarmPatience();
    listener.abort();
    recorder.discard();
    setState("speaking");
    speaker.onIdle = () => state === "speaking" && listen();
  } else {
    speaker.onIdle = rearm ? () => state === "paused" && listenForResume() : null;
  }
  speaker.speak(tag, text);
}

/** Stop button: end and save now, but keep the session so Resume can carry on from here. */
function stopResumable() {
  stop("停止しました", { keep: true });
  resumable = session !== null;
  setState("idle");
}

function resumeStopped() {
  if (!resumable || !session) return;
  resumable = false;
  session.gradedUpTo = Math.min(session.gradedUpTo, history.length);
  lessonCard.setEnabled(false);
  speaker.unlock();
  speaker.holdFocus();
  requestWakeLock();
  nudged = false;
  note("再開しました");
  listen();
}

function stop(reason?: string, opts: { keep?: boolean } = {}) {
  feedback = null;
  englishNext = false;
  loading = null;
  afterLoad = null;
  saveDrill();
  disarmPatience();
  listener.abort();
  recorder.discard();
  speaker.cancel();
  abortCtl?.abort();
  speaker.releaseFocus();
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  setState("idle");
  if (reason) note(reason);
  void finishSession(opts);
}

/** Tap the light while it's talking: cut the reply off and listen right away. A reply still arriving is
 *  dropped from that point on (Claude sees the part that was shown, as if it had been interrupted). */
function interrupt() {
  if (state !== "speaking") return;
  const next = streaming ? null : speaker.onIdle; // what was due after this speech: listen, endLesson, finishDrill…
  speaker.onIdle = null;
  speaker.cancel();
  abortCtl?.abort();
  next?.();
  if (state === "speaking") listen();
}

statusEl.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest(".w, .k")) return; // a word lookup, not "tap to reply"
  interrupt();
});

stopBtn.addEventListener("click", () => {
  if (state === "idle") resumeStopped();
  else stopResumable();
});
feedbackBtn.addEventListener("click", () => {
  speaker.unlock();
  startFeedback();
});

startBtn.addEventListener("click", () => {
  if (state === "idle") start();
  else if (state === "paused") resume();
  else {
    hold();
    listenForResume();
  }
});

// The car's play/pause buttons drive the lesson. Without handlers, Chrome pauses the focus track and the car resumes its podcast.
if ("mediaSession" in navigator) {
  navigator.mediaSession.metadata = new MediaMetadata({ title: "Japanese practice" });
  navigator.mediaSession.setActionHandler("pause", () => {
    if (state === "idle" || state === "paused") return;
    hold();
    listenForResume();
  });
  navigator.mediaSession.setActionHandler("play", () => {
    if (state === "paused") resume();
  });
}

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
/** The Japanese speaker names are fixed, so they get their word lookups without an annotate call. */
const NAME_TOKENS: Record<string, Token> = {
  P: { s: "店員", r: "てんいん", b: "", g: "shop clerk; store employee", n: "店 (shop) + 員 (member, staff)." },
  T: { s: "先生", r: "せんせい", b: "", g: "teacher", n: "先 (ahead) + 生 (life): one born before you. Also used for doctors and other experts." },
};
function addLine(kind: string, text: string) {
  const row = document.createElement("div");
  row.className = `line line-${kind}`;
  const who = document.createElement("span");
  who.className = "who";
  const role = kind === "P" ? scenes.find((x) => x.id === (session?.plan ?? plan)?.sceneId)?.role : undefined;
  const name = role && role !== "店員" ? undefined : NAME_TOKENS[kind];
  if (role && !name) {
    who.lang = "ja";
    renderPlain(who, role);
    pendingAnnotations.push({ el: who, text: role });
  } else if (name) {
    who.lang = "ja";
    renderTokens(who, name.s, [name]);
  } else who.textContent = LABEL[kind] ?? kind;
  const body = document.createElement("span");
  body.className = "text";
  const japanese = JAPANESE_KINDS.has(kind) && /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text);
  body.lang = japanese ? "ja" : "en";
  if (japanese) {
    renderPlain(body, text);
    pendingAnnotations.push({ el: body, text });
    // Your lines and notes are tappable right away. The partner's lines are batched until their reply
    // finishes, which would leave yours plain for the whole reply (or longer, if you interrupt it).
    if (kind === "you" || kind === "note") void flushAnnotations();
  } else body.textContent = text;
  const side = document.createElement("div");
  side.className = "side";
  side.append(who);
  row.append(side, body);
  if (japanese) side.append(translateButton(row, text));
  if (kind === "P" || kind === "T" || kind === "TE" || kind === "R") {
    const play = document.createElement("button");
    play.type = "button";
    play.className = "replay";
    play.setAttribute("aria-label", "Replay this line");
    play.textContent = "▶︎";
    play.addEventListener("click", () => replayLine(kind, text));
    row.append(play);
  }
  transcriptEl.append(row);
  row.scrollIntoView({ block: "end", behavior: "smooth" });
}

// ---------- word lookup ----------
const JAPANESE_KINDS = new Set(["you", "P", "T", "R", "note"]); // notes: Japanese status messages (一時停止…) get tap-to-look-up too
let pendingAnnotations: { el: HTMLElement; text: string }[] = [];

/** Adds furigana and tappable words to the lines shown since the last call (one request per turn). */
/** "EN" under the speaker name: shows (or hides) an English translation of the whole line. */
function translateButton(row: HTMLElement, text: string): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "translate";
  btn.setAttribute("aria-label", "Translate this line");
  btn.textContent = "EN";
  let out: HTMLDivElement | null = null;
  btn.addEventListener("click", async () => {
    if (out) {
      out.hidden = !out.hidden;
      btn.classList.toggle("on", !out.hidden);
      return;
    }
    out = document.createElement("div");
    out.className = "trans";
    out.lang = "en";
    out.textContent = "…";
    row.append(out);
    btn.classList.add("on");
    try {
      out.textContent = await translate(text, settings.passcode);
    } catch (e) {
      out.textContent = `Couldn't translate: ${(e as Error).message}`;
      const failed = out;
      out = null; // tap again to retry
      window.setTimeout(() => failed.remove(), 4000);
      btn.classList.remove("on");
    }
  });
  return btn;
}

/** Queues every lang="ja" element inside `root` (lesson card, wrap-up card) for furigana and tappable words. */
function annotateWithin(root: HTMLElement) {
  for (const el of root.querySelectorAll<HTMLElement>('[lang="ja"]')) {
    const text = el.textContent ?? "";
    if (text) pendingAnnotations.push({ el, text });
  }
  void flushAnnotations();
}

async function flushAnnotations() {
  const batch = pendingAnnotations.splice(0, 16);
  if (!batch.length || !settings.passcode) return;
  try {
    const lines = await annotate(
      batch.map((b) => b.text.slice(0, 300)),
      settings.passcode,
    );
    batch.forEach((b, i) => b.el.isConnected && lines[i]?.length && renderTokens(b.el, b.text, lines[i]));
  } catch (e) {
    console.warn("annotate failed", e);
  }
  if (pendingAnnotations.length) void flushAnnotations();
}

new LookupSheet(document.querySelector("main")!, {
  async markHard(w) {
    await updateWord(settings.passcode, { ...w, action: "hard" });
    return "★ Marked as hard";
  },
  speak(text) {
    if (state !== "idle" && state !== "paused") return false; // the mic would hear it
    speaker.cancel();
    speaker.unlock();
    speaker.onIdle = null;
    speaker.speak("P", text);
    return true;
  },
});

function note(text: string) {
  addLine("note", text);
}

function showLatency(l: TurnLog) {
  const s = (ms?: number) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)}s`);
  latencyEl.textContent = `stop talking → voice: ${s(l.speechEndToAudioMs)}  (${l.engine ?? "phone"} ${s(l.sttMs)}, wait ${s(l.endToRequestMs)}, model+tts ${s(l.requestToFirstAudioMs)})`;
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

// ---------- settings menu ----------
const settingsDialog = $<HTMLDialogElement>("settings");
closeOnBack(settingsDialog);
closeOnBack($<HTMLDialogElement>("words"));
$("open-settings").addEventListener("click", () => settingsDialog.showModal());
$("close-settings").addEventListener("click", () => settingsDialog.close());
// A tap on the backdrop (outside the panel) closes it.
settingsDialog.addEventListener("click", (e) => {
  if (e.target === settingsDialog) settingsDialog.close();
});

const form = $<HTMLFormElement>("settings-form");
function syncSettingsForm() {
  for (const [k, v] of Object.entries(settings)) {
    const el = form.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement | null;
    if (!el) continue;
    if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = Boolean(v);
    else el.value = String(v);
  }
  document.body.classList.toggle("audio-only", settings.audioOnly);
  document.body.classList.toggle("no-furigana", !settings.furigana);
  if (!isTheme(settings.theme)) settings.theme = "dark";
  document.documentElement.dataset.theme = settings.theme;
  document.body.dataset.recognizer = settings.recognizer;
  // Every theme but Dark uses the shared scenic layout in style.css (see THEMES.md).
  document.documentElement.toggleAttribute("data-scenic", settings.theme !== "dark");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[settings.theme]);
  $("rate-value").textContent = settings.rate.toFixed(2);
  $("patience-value").textContent = `${(settings.patienceMs / 1000).toFixed(1)}s`;
}
let passcodeTimer: number | undefined;
form.addEventListener("input", () => {
  const f = new FormData(form);
  settings.model = f.get("model") === "sonnet" ? "sonnet" : "haiku";
  settings.patienceMs = Number(f.get("patienceMs"));
  settings.rate = Number(f.get("rate"));
  const passcodeChanged = settings.passcode !== String(f.get("passcode") ?? "");
  settings.passcode = String(f.get("passcode") ?? "");
  settings.ttsEngine = f.get("ttsEngine") === "phone" ? "phone" : "cloud";
  settings.cloudPartner = String(f.get("cloudPartner") ?? settings.cloudPartner);
  settings.cloudPartnerMale = String(f.get("cloudPartnerMale") ?? settings.cloudPartnerMale);
  settings.cloudTeacher = String(f.get("cloudTeacher") ?? settings.cloudTeacher);
  settings.cloudEnglish = String(f.get("cloudEnglish") ?? settings.cloudEnglish);
  settings.partnerVoice = String(f.get("partnerVoice") ?? settings.partnerVoice);
  settings.teacherVoice = String(f.get("teacherVoice") ?? settings.teacherVoice);
  settings.englishVoice = String(f.get("englishVoice") ?? settings.englishVoice);
  settings.audioOnly = f.get("audioOnly") === "on";
  settings.dualAsr = f.get("dualAsr") === "on";
  settings.furigana = f.get("furigana") === "on";
  settings.quickCheck = f.get("quickCheck") === "on";
  settings.endQuiz = f.get("endQuiz") === "on";
  settings.continuousMic = f.get("continuousMic") === "on";
  const recognizer = f.get("recognizer");
  settings.recognizer = recognizer === "soniox" || recognizer === "vosk" ? recognizer : "phone";
  const theme = f.get("theme");
  settings.theme = isTheme(theme) ? theme : "dark";
  setRecognizer(settings.recognizer);
  listener.continuous = settings.continuousMic;
  applyVoiceSettings();
  saveSettings();
  syncSettingsForm();
  if (passcodeChanged) {
    // Typing fires per keystroke: wait until it settles.
    clearTimeout(passcodeTimer);
    passcodeTimer = window.setTimeout(() => {
      refreshCloudVoices();
      void loadPlan();
    }, 800);
  }
});

// Picking a voice plays a short sample in it (not mid-lesson, where the mic would hear it).
const VOICE_SAMPLES: Record<string, [Tag, string]> = {
  cloudPartner: ["P", "いらっしゃいませ。温めますか？"],
  cloudPartnerMale: ["P", "いらっしゃいませ。どちらまでですか？"],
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
  if (![settings.cloudPartner, settings.cloudPartnerMale, settings.cloudTeacher, settings.cloudEnglish].every((n) => names.has(n))) {
    const d = defaultCloudChoice(voices);
    settings.cloudPartner = names.has(settings.cloudPartner) ? settings.cloudPartner : d.partner;
    settings.cloudPartnerMale = names.has(settings.cloudPartnerMale) ? settings.cloudPartnerMale : d.partnerMale;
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
  fill("cloudPartnerMale", voices.ja);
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

// ---------- recognizer status (Settings → Microphone) ----------
const SONIOX_USD_PER_HOUR = 0.12;
async function refreshSonioxStatus() {
  const el = $("soniox-status");
  if (!settings.passcode) return void (el.textContent = "Enter the passcode to see Soniox usage.");
  try {
    const res = await fetch("/api/stt/usage", { headers: { "x-passcode": settings.passcode } });
    const u = (await res.json()) as { seconds?: number; limit?: number; configured?: boolean };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const min = (sec: number) => Math.round(sec / 60).toLocaleString();
    const used = u.seconds ?? 0;
    el.textContent =
      (u.configured ? "" : "No Soniox key on the server yet (wrangler secret put SONIOX_API_KEY). ") +
      `Used this month: ${min(used)} of ${min(u.limit ?? 0)} minutes (about $${((used / 3600) * SONIOX_USD_PER_HOUR).toFixed(2)}). Needs a connection the whole time.`;
  } catch (e) {
    el.textContent = `Soniox usage unavailable (${(e as Error).message}).`;
  }
}
async function refreshVoskStatus() {
  $("vosk-status").textContent = (await voskDownloaded())
    ? "Models downloaded (about 86 MB). Works offline; less accurate on learner Japanese."
    : "Models not downloaded yet (about 86 MB). Download them on Wi-Fi, or they load the first time you start a lesson.";
}
const voskBtn = $<HTMLButtonElement>("vosk-download");
voskBtn.addEventListener("click", async () => {
  voskBtn.disabled = true;
  const el = $("vosk-status");
  try {
    await downloadVosk((done, total) => (el.textContent = `Downloading… ${Math.round(done / 1e6)} of ${Math.round(total / 1e6)} MB`));
    await refreshVoskStatus();
  } catch (e) {
    el.textContent = `Download failed: ${(e as Error).message}`;
  } finally {
    voskBtn.disabled = false;
  }
});
function refreshRecognizerStatus() {
  if (settings.recognizer === "soniox") void refreshSonioxStatus();
  if (settings.recognizer === "vosk") void refreshVoskStatus();
}
$("open-settings").addEventListener("click", refreshRecognizerStatus);
form.addEventListener("change", (e) => {
  if ((e.target as HTMLSelectElement).name === "recognizer") refreshRecognizerStatus();
});

new WordsDialog(() => settings.passcode);

// ---------- backup ----------
const backupStatus = $("backup-status");
$("export-data").addEventListener("click", async () => {
  backupStatus.textContent = "Exporting…";
  try {
    const res = await fetch("/api/export", { headers: { "x-passcode": settings.passcode } });
    if (!res.ok) throw new Error(res.status === 401 ? "wrong passcode" : `HTTP ${res.status}`);
    const data = (await res.json()) as { tables: Record<string, unknown[]>; settings?: unknown };
    const { passcode: _omit, ...appSettings } = settings;
    data.settings = appSettings;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    a.download = `jp-practice-${localDay()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    backupStatus.textContent = `Exported ${describeBackup(data.tables)}.`;
  } catch (e) {
    backupStatus.textContent = `Export failed: ${(e as Error).message}`;
  }
});
const importFile = $<HTMLInputElement>("import-file");
$("import-data").addEventListener("click", () => importFile.click());
importFile.addEventListener("change", async () => {
  const file = importFile.files?.[0];
  importFile.value = "";
  if (!file) return;
  let data: { app?: string; exported?: string; tables?: Record<string, unknown[]>; settings?: Partial<Settings> };
  try {
    data = JSON.parse(await file.text());
    if (data.app !== "jp-practice" || !data.tables) throw new Error("not a JP Practice export");
  } catch (e) {
    backupStatus.textContent = `Can't read that file: ${(e as Error).message}`;
    return;
  }
  // Replacing everything is hard to undo: ask with a second, explicit button.
  const confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.textContent = "Replace server data with this file";
  backupStatus.replaceChildren(
    `${file.name}: ${describeBackup(data.tables)}, exported ${data.exported?.slice(0, 10) ?? "?"}. This replaces everything on the server. `,
    confirmBtn,
  );
  confirmBtn.addEventListener("click", async () => {
    if (state !== "idle") {
      backupStatus.textContent = "Stop the lesson first, then import.";
      return;
    }
    confirmBtn.disabled = true;
    try {
      const res = await fetch("/api/import", {
        method: "POST",
        headers: { "content-type": "application/json", "x-passcode": settings.passcode },
        body: JSON.stringify(data),
      });
      const r = (await res.json().catch(() => ({}))) as { imported?: Record<string, number>; error?: string };
      if (!res.ok) throw new Error(r.error ?? `HTTP ${res.status}`);
      if (data.settings && typeof data.settings === "object") {
        const { passcode: _omit, ...rest } = data.settings;
        Object.assign(settings, rest);
        saveSettings();
        applyVoiceSettings();
        syncSettingsForm();
      }
      backupStatus.textContent = `Imported ${Object.entries(r.imported ?? {}).map(([t, n]) => `${n} ${t}`).join(", ")}.`;
      plan = null;
      planPicked = false;
      void loadPlan();
    } catch (e) {
      backupStatus.textContent = `Import failed: ${(e as Error).message}`;
    }
  });
});
function describeBackup(tables: Record<string, unknown[]> = {}): string {
  const n = (t: string) => tables[t]?.length ?? 0;
  return `${n("items")} tracked items, ${n("sessions")} sessions`;
}

/** Diagnostics for Copy log and Send feedback: latency per turn, mic cycles, device and settings (no passcode). */
function appLog() {
  const { passcode: _omit, ...shared } = settings;
  return { at: new Date().toISOString(), userAgent: navigator.userAgent, settings: shared, voices: (refreshVoices(), voiceSummary), turns: turnLog.slice(-60), mic: micLog };
}

const feedbackText = $("feedback-text") as HTMLTextAreaElement;
const feedbackLog = $("feedback-log") as HTMLInputElement;
const feedbackStatus = $("feedback-status");
const sendFeedbackBtn = $("send-feedback-btn") as HTMLButtonElement;
sendFeedbackBtn.addEventListener("click", async () => {
  const typed = feedbackText.value.trim();
  if (!typed && !feedbackLog.checked) return void (feedbackStatus.textContent = "Type a note or attach the log.");
  sendFeedbackBtn.disabled = true;
  feedbackStatus.textContent = "Sending…";
  try {
    const p = session?.plan ?? plan;
    const { id } = await sendFeedback(settings.passcode, {
      text: typed || "(log only)",
      sessionId: session?.id,
      sceneId: p?.sceneId,
      context: history.slice(-8),
      log: feedbackLog.checked ? appLog() : undefined,
    });
    feedbackText.value = "";
    feedbackStatus.textContent = `Sent (#${id}).`;
  } catch (e) {
    feedbackStatus.textContent = `Couldn't send: ${(e as Error).message}. Your note is still in the box.`;
  } finally {
    sendFeedbackBtn.disabled = false;
  }
});

$("copy-log").addEventListener("click", async () => {
  const data = JSON.stringify(appLog(), null, 2);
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
  micLog.length = 0;
  localStorage.removeItem("micLog");
  renderLog();
});
$("test-voices").addEventListener("click", () => {
  if (state !== "idle") return note("Stop the lesson before testing voices.");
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
void loadPlan();
if (!sttSupported()) note("Speech recognition is not available in this browser. Use Chrome on Android.");
