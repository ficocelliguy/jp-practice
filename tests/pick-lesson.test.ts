// pickLesson: which scene or workshop comes next, at what tier, with which review words.
import { beforeEach, describe, expect, it } from "vitest";
import { TestD1, asD1 } from "./helpers/d1";
import { SCENES, pickLesson } from "../worker/src/lesson";

const TODAY = "2026-12-03";
let db: TestD1;
beforeEach(() => {
  db = new TestD1();
});
const pick = (opts: { sceneId?: string; tier?: number; exclude?: string } = {}) => pickLesson(asD1(db), { today: TODAY, ...opts });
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

  it("a replayed scene's tier follows the tier reached", async () => {
    db.addProgress("konbini", 2, 3, "2026-11-01");
    expect((await pick({ sceneId: "konbini" })).tier).toBe(3);
  });
});

describe("pickLesson: review words", () => {
  it("due words fill the warm-up then cameos: hard first, then least familiar", async () => {
    db.addItem({ id: "a|a", hard: 1, familiarity: 20 });
    db.addItem({ id: "b|b", familiarity: 30 });
    db.addItem({ id: "c|c", familiarity: 10 });
    db.addItem({ id: "d|d", familiarity: 50 });
    db.addItem({ id: "later|later", due: "2026-12-20" });
    db.addItem({ id: "f:食べる|たべる#te", kind: "form" });
    db.addItem({ id: "袋|ふくろ", familiarity: 5 }); // the scene's own word: already a target
    const p = await pick({ sceneId: "konbini" });
    expect(p.warmup.map((w) => w.id)).toEqual(["a|a", "c|c", "b|b"]);
    expect(p.cameos.map((w) => w.id)).toEqual(["d|d"]);
  });

  it("plans at most one form at tier 1, two otherwise", async () => {
    expect((await pick({ sceneId: "konbini", tier: 1 })).forms.length).toBeLessThanOrEqual(1);
    const p = await pick({ sceneId: "konbini", tier: 2 });
    expect(p.forms.length).toBeGreaterThan(0);
    expect(p.forms.length).toBeLessThanOrEqual(2);
  });

  it("a due form item comes back before new ones", async () => {
    db.addItem({ id: "f:温める|あたためる#te", kind: "form", text: "温める", due: "2026-12-01" });
    const p = await pick({ sceneId: "konbini" });
    expect(p.forms[0]).toMatchObject({ word: "温める", form: "te" });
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
