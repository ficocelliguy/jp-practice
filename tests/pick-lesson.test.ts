// pickLesson: which scene or workshop comes next, at what tier, with which review words.
import { beforeEach, describe, expect, it } from "vitest";
import { TestD1, asD1 } from "./helpers/d1";
import { SCENES, mixKinds, pickLesson, type FitPicker } from "../worker/src/lesson";

const TODAY = "2026-12-03";
let db: TestD1;
beforeEach(() => {
  db = new TestD1();
});
const pick = (opts: { sceneId?: string; tier?: number; exclude?: string; fit?: FitPicker } = {}) => pickLesson(asD1(db), { today: TODAY, ...opts });
/** A scene run `runs` times, the last on `day`, with a session row. */
const ran = (sceneId: string, day: string, runs = 1, tier = 0) => {
  db.addProgress(sceneId, tier, runs, day);
  db.addSession(`s-${sceneId}-${day}`, sceneId, `${day}T10:00:00Z`);
};

describe("pickLesson: which scene", () => {
  it("first session: the first scene, at tier 2 for placement", async () => {
    const p = await pick();
    expect(p).toMatchObject({ kind: "scene", sceneId: SCENES[0].id, tier: 2, twist: -1, reason: "First session: placement at tier 2." });
  });

  it("honors a requested scene and tier", async () => {
    const p = await pick({ sceneId: "cafe", tier: 3 });
    expect(p).toMatchObject({ sceneId: "cafe", tier: 3, reason: "Your choice." });
    const cafe = SCENES.find((s) => s.id === "cafe")!;
    expect(p.twist).toBeGreaterThanOrEqual(0);
    expect(p.twist).toBeLessThan(cafe.twists.length);
  });

  it("tier 0 only when asked for: it runs without a twist, and the next auto pick goes to tier 1", async () => {
    const p = await pick({ sceneId: "cafe", tier: 0 });
    expect(p).toMatchObject({ sceneId: "cafe", tier: 0, twist: -1 });
    ran("cafe", "2026-12-01", 1, 0);
    expect(await pick({ sceneId: "cafe" })).toMatchObject({ sceneId: "cafe", tier: 1 });
  });

  it("an unknown requested scene falls back to the picker", async () => {
    expect((await pick({ sceneId: "nope" })).sceneId).toBe(SCENES[0].id);
  });

  it("exclude skips a scene", async () => {
    expect((await pick({ exclude: SCENES[0].id })).sceneId).toBe(SCENES[1].id);
  });

  it("after a scene's first run, replays it one tier up", async () => {
    ran("konbini", "2026-12-02");
    expect(await pick()).toMatchObject({ sceneId: "konbini", tier: 1, reason: "Replay (last run 2026-12-02)." });
  });

  it("doesn't replay a scene already run today", async () => {
    ran("konbini", TODAY);
    expect((await pick()).sceneId).toBe("cafe");
  });

  it("moves on to the next new scene", async () => {
    ran("konbini", "2026-12-02", 2, 1);
    expect(await pick()).toMatchObject({ sceneId: "cafe", reason: "Next new scene." });
  });

  it("weaves in a small-talk chat after two roleplay scenes", async () => {
    ran("konbini", "2026-12-01", 2);
    ran("cafe", "2026-12-02", 2);
    const p = await pick();
    expect(SCENES.find((s) => s.id === p.sceneId)?.type).toBe("chat");
    expect(p.reason).toMatch(/Small-talk/);
  });

  it("the next chat slot after a structured chat is a free chat with review words", async () => {
    ran("self-intro", "2026-11-29", 1, 2);
    db.addSession("s-workshop", "workshop", "2026-11-30T10:00:00Z"); // keeps the one-in-four workshop away
    ran("konbini", "2026-12-01", 2, 2);
    ran("cafe", "2026-12-02", 2, 2);
    db.addItem({ id: "水|みず", familiarity: 5 });
    db.addItem({ id: "食べる|たべる", familiarity: 60 });
    db.addItem({ id: "高い|たかい", hard: 1, familiarity: 50 });
    const p = await pick();
    expect(SCENES.find((s) => s.id === p.sceneId)?.type).toBe("free");
    expect(p.reason).toMatch(/Free chat/);
    expect(p).toMatchObject({ warmup: [], cameos: [], twist: -1 });
    // Hard first, then least familiar; a short pile is topped up with useful new words.
    expect(p.words.slice(0, 3).map((w) => w.word)).toEqual(["高い", "水", "食べる"]);
    expect(p.words.length).toBeGreaterThanOrEqual(4);
  });

  it("free chats aren't replays; the next one is the one run longest ago", async () => {
    const free = SCENES.filter((s) => s.type === "free");
    free.forEach((s, i) => db.addProgress(s.id, 1, 1, i === 0 ? "2026-11-20" : `2026-11-${10 + i}`));
    ran("self-intro", "2026-11-28", 1, 2);
    db.addSession("s-workshop", "workshop", "2026-11-30T10:00:00Z");
    ran("konbini", "2026-12-01", 2, 2);
    const first = await pick();
    expect(SCENES.find((s) => s.id === first.sceneId)?.type).toBe("scene");
    ran("cafe", "2026-12-02", 2, 2);
    expect((await pick()).sceneId).toBe(free[1].id);
  });

  it("once every structured chat has run, chat slots still alternate, rotating the structured ones", async () => {
    const chats = SCENES.filter((s) => s.type === "chat");
    chats.forEach((s, i) => db.addProgress(s.id, 3, 1, `2026-10-${String(10 + i).padStart(2, "0")}`));
    db.addSession("s-free", "free-real-open", "2026-11-29T10:00:00Z");
    db.addSession("s-workshop", "workshop", "2026-11-30T10:00:00Z");
    ran("konbini", "2026-12-01", 2, 2);
    ran("cafe", "2026-12-02", 2, 2);
    const p = await pick();
    expect(p.sceneId).toBe(chats[0].id);
    expect(p.reason).toMatch(/again/);
  });

  it("a replayed scene's tier follows the tier reached", async () => {
    db.addProgress("konbini", 2, 3, "2026-11-01");
    expect((await pick({ sceneId: "konbini" })).tier).toBe(3);
  });
});

describe("pickLesson: review words", () => {
  const addPile = () => {
    db.addItem({ id: "a|a", hard: 1, familiarity: 20, due: "2026-12-20" }); // hard: a candidate even when not due
    db.addItem({ id: "b|b", familiarity: 30 });
    db.addItem({ id: "c|c", familiarity: 10 });
    db.addItem({ id: "later|later", due: "2026-12-20" }); // neither due nor hard
    db.addItem({ id: "f:te", kind: "form" });
    db.addItem({ id: "袋|ふくろ", familiarity: 5 }); // the scene's own word: already a target
  };

  it("the fit picker sees due and hard words, hard first, and its picks become the review words", async () => {
    addPile();
    let seen: string[] = [];
    const p = await pick({
      sceneId: "konbini",
      fit: async (scene, cands) => {
        seen = cands.map((c) => c.id);
        expect(scene.id).toBe("konbini");
        return ["c|c", "nope", "c|c", "a|a", "b|b", "x"];
      },
    });
    expect(seen).toEqual(["a|a", "c|c", "b|b"]);
    expect(p.warmup.map((w) => w.id)).toEqual(["c|c", "a|a", "b|b"]);
    expect(p.cameos).toEqual([]);
  });

  it("the picker can choose none", async () => {
    addPile();
    const p = await pick({ sceneId: "konbini", fit: async () => [] });
    expect(p.warmup).toEqual([]);
  });

  it("without a picker, or when it fails, words that appear in the scene's text fit", async () => {
    addPile();
    db.addItem({ id: "箸|はし", familiarity: 50 }); // konbini: 「お箸はお付けしますか」
    db.addItem({ id: "持つ|もつ", familiarity: 60 }); // verb stem 持 in 「お持ちですか」
    expect((await pick({ sceneId: "konbini" })).warmup.map((w) => w.id)).toEqual(["箸|はし", "持つ|もつ"]);
    const failing = await pick({ sceneId: "konbini", fit: async () => Promise.reject(new Error("down")) });
    expect(failing.warmup.map((w) => w.id)).toEqual(["箸|はし", "持つ|もつ"]);
  });

  it("plans at most one form at tier 1, two otherwise", async () => {
    expect((await pick({ sceneId: "konbini", tier: 1 })).forms.length).toBeLessThanOrEqual(1);
    const p = await pick({ sceneId: "konbini", tier: 2 });
    expect(p.forms.length).toBeGreaterThan(0);
    expect(p.forms.length).toBeLessThanOrEqual(2);
  });

  it("a due ending comes back first, with today's words to use it on", async () => {
    db.addItem({ id: "f:te", kind: "form", text: "〜て", due: "2026-12-01" });
    const p = await pick({ sceneId: "konbini" });
    expect(p.forms[0]).toMatchObject({ id: "f:te", form: "te" });
    expect(p.forms[0].words.length).toBeGreaterThan(0);
  });

  it("new endings come in learning order, skipping ones already met", async () => {
    expect((await pick({ sceneId: "konbini", tier: 1 })).forms[0]?.id).toBe("f:masen");
    db.addItem({ id: "f:masen", kind: "form", due: "2026-12-20" });
    expect((await pick({ sceneId: "konbini", tier: 1 })).forms[0]?.id).toBe("f:mashita");
  });

  it("a due ending none of today's words take uses words you know well", async () => {
    db.addItem({ id: "f:na-past", kind: "form", due: "2026-12-01" }); // konbini has no な-adjectives
    db.addItem({ id: "静か|しずか", text: "静か", reading: "しずか", familiarity: 80 });
    const p = await pick({ sceneId: "konbini" });
    expect(p.forms.find((f) => f.id === "f:na-past")?.words).toEqual([{ word: "静か", reading: "しずか" }]);
  });
});

describe("pickLesson: word workshops", () => {
  const hardPile = (n: number) => {
    for (let i = 0; i < n; i++) db.addItem({ id: `h${i}|h${i}`, hard: 1, familiarity: 10 + i });
  };

  it("runs a workshop when more than 8 words are hard", async () => {
    ran("konbini", "2026-12-02", 2);
    hardPile(9);
    const p = await pick();
    expect(p).toMatchObject({ kind: "workshop", sceneId: "workshop", reason: "Word workshop: 9 words are marked hard." });
    expect(p.words.slice(0, 3).map((w) => w.id)).toEqual(["h0|h0", "h1|h1", "h2|h2"]);
    expect(p.words.length).toBeLessThanOrEqual(4);
  });

  it("not twice in a row", async () => {
    db.addSession("s1", "workshop", "2026-12-02T10:00:00Z");
    hardPile(9);
    expect((await pick()).kind).toBe("scene");
  });

  it("not when a scene was asked for", async () => {
    ran("konbini", "2026-12-02", 2);
    hardPile(9);
    expect((await pick({ sceneId: "cafe" })).kind).toBe("scene");
  });

  it("runs one when a word failed two sessions running, and leads with it", async () => {
    ran("konbini", "2026-12-01", 2);
    ran("cafe", "2026-12-02", 2);
    db.addItem({ id: "x|x", text: "ペン", hard: 1, familiarity: 30 });
    db.addItem({ id: "y|y", hard: 1, familiarity: 5 });
    for (const s of ["s-konbini-2026-12-01", "s-cafe-2026-12-02"])
      db.raw.prepare("INSERT INTO item_events (item_id, session_id, event, created) VALUES ('x|x', ?, 'asked', ?)").run(s, TODAY);
    const p = await pick();
    expect(p.kind).toBe("workshop");
    expect(p.reason).toContain("ペン");
    expect(p.words[0]).toMatchObject({ id: "x|x", why: "missed two sessions running" });
  });

  it("about one session in four", async () => {
    ran("konbini", "2026-11-30", 2);
    ran("cafe", "2026-12-01", 2);
    ran("ramen", "2026-12-02", 2);
    expect(await pick()).toMatchObject({ kind: "workshop", reason: "Word workshop (about one session in four)." });
  });

  it("asked for directly, fills from upcoming scenes when nothing is hard", async () => {
    const p = await pick({ sceneId: "workshop" });
    expect(p.kind).toBe("workshop");
    expect(p.words.length).toBeGreaterThanOrEqual(3);
    expect(p.words.every((w) => w.why?.startsWith("coming up in") || w.why === "useful verb/adjective")).toBe(true);
  });
});

describe("mixKinds", () => {
  const w = (word: string, reading: string) => ({ word, reading });
  const verbs = [w("食べる", "たべる"), w("飲む", "のむ"), w("高い", "たかい"), w("行く", "いく")];
  const nouns = [w("水", "みず"), w("駅", "えき")];
  it("keeps verbs/adjectives to about half, in order", () => {
    expect(mixKinds([], [...verbs, ...nouns], 4).map((x) => x.word)).toEqual(["食べる", "飲む", "水", "駅"]);
  });
  it("fills from the other kind when one runs out", () => {
    expect(mixKinds([], verbs, 3).map((x) => x.word)).toEqual(["食べる", "飲む", "高い"]);
  });
  it("counts the words already chosen", () => {
    expect(mixKinds([nouns[0], nouns[1]], verbs, 4).map((x) => x.word)).toEqual(["水", "駅", "食べる", "飲む"]);
  });
});
