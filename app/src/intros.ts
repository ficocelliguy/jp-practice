// First-time instructions: a short English card in the transcript the first time you do each kind of
// session (and the warm-up / end quiz). On screen only; nothing is spoken (keeps spoken cues tiny).
//
// ADDING A NEW KIND OF CONTENT? Add an IntroKind and an INTROS entry for it, map it in introKind (or show it
// where it starts, like the warm-up), and give everyone a first-time card. See CURRICULUM.md §6a.

import type { LessonPlan, SceneInfo } from "./lesson";

export type IntroKind = "scene" | "chat" | "free" | "real" | "workshop" | "warmup" | "quiz" | "endings";

const COMMANDS =
  "Voice commands: もう一度 (again), ゆっくり (slower), 説明して or \"break that down\" (explain the last line), \"English\" (ask in English), ちょっと待って (pause), 終わり (finish). Tap any word to look it up.";

export const INTROS: Record<IntroKind, { title: string; lines: string[] }> = {
  scene: {
    title: "First roleplay scene",
    lines: [
      "You're in a scene with a goal (shown above). The partner talks to you; just answer out loud in Japanese. No tapping needed.",
      "A teacher voice steps in now and then: a quick fix, or a green line for you to say again.",
      "Stuck? Say わかりません, or say \"English\" and ask in English.",
      COMMANDS,
      "Say 次 to move on to the next scene. When it ends you get a wrap-up card with your corrections and words.",
    ],
  },
  chat: {
    title: "First chat",
    lines: [
      "This is a conversation with a person, not a task. Answer their questions, ask some back, and try longer answers (〜て、〜から).",
      "The teacher still corrects big mistakes. Stuck? Say わかりません, or say \"English\" and ask in English.",
      COMMANDS,
    ],
  },
  free: {
    title: "First free chat",
    lines: [
      "No task and no script: you're told who you're talking to, then talk about anything.",
      "The partner steers toward a few of your review words (listed above). Try to use them, but don't force it.",
      "It wraps up after about ten of your turns, or say 終わり.",
      COMMANDS,
    ],
  },
  real: {
    title: "First real chat",
    lines: [
      "No roleplay: you're just you. Talk about your real life; the partner asks rather than making things up about you.",
      "It steers toward a few of your review words (listed above). Use them if you can.",
      "It wraps up after about ten of your turns, or say 終わり.",
      COMMANDS,
    ],
  },
  workshop: {
    title: "First word workshop",
    lines: [
      "No roleplay: the teacher works through a few words with you (meanings, your own examples, memory hooks), then a short chat to use them.",
      "Some questions want an English answer; the app switches to English listening on its own.",
      "Make up your own memory hook if you like: say it, even in English, and it's saved with the word.",
      COMMANDS,
    ],
  },
  warmup: {
    title: "First warm-up",
    lines: [
      "You'll hear an English word: say it in Japanese.",
      "🎧 lines are the other way round: you hear Japanese and say what it means in English.",
      "Don't know it? Say わかりません or just stay quiet; it moves on, and the word comes back later.",
      "Say \"skip\" to go straight to the lesson. You can turn the warm-up off in Settings.",
    ],
  },
  endings: {
    title: "First ending to practise",
    lines: [
      "This lesson also practises a verb or adjective ending (listed under Endings above), with a few of the lesson's words to try it on.",
      "Nobody names it: the partner asks questions whose natural answer uses that ending. Try it with each listed word.",
      "An ending is tracked once, whatever word it's on: 食べて and 買って both count for て. Irregular forms (して, 来て, 行って, よくない) are words of their own in your word list.",
      "A longer ending also helps the shorter one inside it a little: 食べないといけない is practice of \"must\", and a small boost for ない.",
    ],
  },
  quiz: {
    title: "First end-of-lesson quiz",
    lines: [
      "A few words from today's lesson: you hear English, say it in Japanese.",
      "Don't know it? Stay quiet and it moves on. Say \"skip\" to finish.",
    ],
  },
};

/** The intro kind for a lesson plan. */
export function introKind(plan: LessonPlan, scene: Pick<SceneInfo, "type" | "real"> | undefined): IntroKind {
  if (plan.kind === "workshop") return "workshop";
  if (scene?.type === "free") return scene.real ? "real" : "free";
  return scene?.type === "chat" ? "chat" : "scene";
}

const KEY = "introsSeen";
const seen = (): Set<string> => new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]);

/**
 * The card for `kind` if this is the first time (not shown before here, and `done` says there's no history of
 * it on the server either); marks it shown. Null otherwise.
 */
export function firstTimeIntro(kind: IntroKind, done = false): HTMLElement | null {
  const s = seen();
  if (s.has(kind)) return null;
  s.add(kind);
  localStorage.setItem(KEY, JSON.stringify([...s]));
  if (done) return null;
  const { title, lines } = INTROS[kind];
  const card = document.createElement("section");
  card.className = "intro";
  const h = document.createElement("h3");
  h.textContent = title;
  const ul = document.createElement("ul");
  for (const l of lines) {
    const li = document.createElement("li");
    li.textContent = l;
    ul.append(li);
  }
  card.append(h, ul);
  return card;
}
