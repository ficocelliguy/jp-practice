// The learner-data endpoints: marking words, warm-up and quiz answers, backup and restore.
import { beforeEach, describe, expect, it } from "vitest";
import { TestD1, asD1, post } from "./helpers/d1";
import { handleExport, handleImport, handleQuickcheck, handleQuickcheckResult, handleQuizResult, handleWordUpdate } from "../worker/src/words";

const TODAY = "2026-12-03";
let db: TestD1;
beforeEach(() => {
  db = new TestD1();
});
const env = () => ({ DB: asD1(db) }) as never;
const call = async (handler: (req: Request, env: never) => Promise<Response>, body: unknown) => {
  const res = await handler(post("/x", body), env());
  return { status: res.status, json: (await res.json()) as Record<string, any> };
};
const item = (id: string) => db.row<Record<string, any>>("SELECT * FROM items WHERE id = ?", id);

describe("POST /api/words/update", () => {
  it("marking an untracked dictionary word hard adds it", async () => {
    const r = await call(handleWordUpdate, { word: "水", action: "hard", today: TODAY });
    expect(r.status).toBe(200);
    expect(item("水|みず")).toMatchObject({ kind: "produce", hard: 1, familiarity: 25, box: 1, due: "2026-12-04" });
    expect(db.row("SELECT event FROM item_events")).toEqual({ event: "marked_hard" });
  });

  it("hard pulls a word's box and due date in", async () => {
    db.addItem({ id: "水|みず", box: 5, due: "2027-01-01", familiarity: 80 });
    await call(handleWordUpdate, { id: "水|みず", action: "hard", today: TODAY });
    expect(item("水|みず")).toMatchObject({ box: 2, familiarity: 25, due: "2026-12-04" });
  });

  it("known sends a word to box 6 for a month", async () => {
    db.addItem({ id: "水|みず", box: 1, hard: 1, familiarity: 20 });
    await call(handleWordUpdate, { id: "水|みず", action: "known", today: TODAY });
    expect(item("水|みず")).toMatchObject({ box: 6, hard: 0, familiarity: 90, due: "2027-01-02" });
  });

  it("unhard lifts familiarity back to at least new", async () => {
    db.addItem({ id: "水|みず", hard: 1, familiarity: 20 });
    await call(handleWordUpdate, { id: "水|みず", action: "unhard" });
    expect(item("水|みず")).toMatchObject({ hard: 0, familiarity: 40 });
  });

  it("hook saves the learner's own hook", async () => {
    db.addItem({ id: "水|みず" });
    await call(handleWordUpdate, { id: "水|みず", action: "hook", hook: "  me's water  " });
    expect(item("水|みず")).toMatchObject({ hook: "me's water", hook_source: "learner" });
    expect(db.rows("SELECT * FROM item_events")).toEqual([]);
  });

  it("a non-dictionary word needs a gloss", async () => {
    expect((await call(handleWordUpdate, { word: "ぴよぴよ", action: "hard" })).status).toBe(400);
    await call(handleWordUpdate, { word: "ぴよぴよ", gloss: "tweet", action: "hard" });
    expect(item("w:ぴよぴよ")).toMatchObject({ kind: "incidental", gloss: "tweet" });
  });

  it("rejects an unknown action", async () => {
    expect((await call(handleWordUpdate, { word: "水", action: "delete" })).status).toBe(400);
    expect(db.rows("SELECT * FROM items")).toEqual([]);
  });
});

describe("POST /api/quickcheck/result", () => {
  const TABERU = "食べる|たべる";
  const NOMU = "飲む|のむ";

  it("instant → box 5 for two weeks; hesitant → box 3; miss → stays new", async () => {
    const r = await call(handleQuickcheckResult, {
      today: TODAY,
      results: [
        { id: TABERU, result: "instant" },
        { id: NOMU, result: "hesitant" },
        { id: "行く|いく", result: "miss" },
        { id: "nope|nope", result: "instant" },
        { id: TABERU, result: "bogus" },
      ],
    });
    expect(r.json.saved).toBe(3);
    expect(item(TABERU)).toMatchObject({ box: 5, familiarity: 80, due: "2026-12-17", confident: 1, quiz_right: 1 });
    expect(item(NOMU)).toMatchObject({ box: 3, familiarity: 55, due: "2026-12-07", helped: 1 });
    expect(item("行く|いく")).toBeUndefined();
    expect(db.rows("SELECT word_id, result FROM quickcheck ORDER BY rowid")).toEqual([
      { word_id: TABERU, result: "instant" },
      { word_id: NOMU, result: "hesitant" },
      { word_id: "行く|いく", result: "miss" },
    ]);
  });

  it("an earlier miss known by ear later becomes a rusty word, due tomorrow", async () => {
    db.raw.exec(`INSERT INTO quickcheck VALUES ('${NOMU}', 'miss', '2026-11-01'), ('${TABERU}', 'miss', '2026-11-01')`);
    await call(handleQuickcheckResult, {
      today: TODAY,
      results: [
        { id: NOMU, result: "instant", dir: "recall" },
        { id: TABERU, result: "miss", dir: "recall" },
      ],
    });
    expect(db.rows("SELECT word_id, result FROM quickcheck ORDER BY rowid")).toEqual([
      { word_id: NOMU, result: "rusty" },
      { word_id: TABERU, result: "new" },
    ]);
    expect(item(NOMU)).toMatchObject({ box: 1, familiarity: 45, due: "2026-12-04" });
    expect(item(TABERU)).toBeUndefined();
  });

  it("listening checks move familiarity but not the box", async () => {
    db.addItem({ id: TABERU, box: 3, familiarity: 40 });
    db.addItem({ id: NOMU, box: 3, familiarity: 40 });
    const r = await call(handleQuickcheckResult, {
      today: TODAY,
      results: [
        { id: TABERU, result: "instant", dir: "listen" },
        { id: NOMU, result: "miss", dir: "listen" },
      ],
    });
    expect(item(TABERU)).toMatchObject({ box: 3, familiarity: 48, hard: 0, last_outcome: "listen_instant" });
    expect(item(NOMU)).toMatchObject({ box: 3, familiarity: 28, hard: 1 });
    expect(r.json.moves).toEqual([
      { id: TABERU, result: "instant", famFrom: 40, famTo: 48 },
      { id: NOMU, result: "miss", famFrom: 40, famTo: 28 },
    ]);
  });
});

describe("POST /api/quickcheck", () => {
  it("never asks a word already tracked or checked; listens to tracked ones", async () => {
    db.addItem({ id: "食べる|たべる", gloss: "to eat" });
    db.raw.exec("INSERT INTO quickcheck VALUES ('飲む|のむ', 'instant', '2026-11-01')");
    const res = await handleQuickcheck(env());
    const { words, remaining } = (await res.json()) as { words: { id: string; dir: string }[]; remaining: number };
    const produce = words.filter((w) => w.dir === "produce").map((w) => w.id);
    expect(produce).not.toContain("食べる|たべる");
    expect(produce).not.toContain("飲む|のむ");
    expect(words.filter((w) => w.dir === "listen").map((w) => w.id)).toEqual(["食べる|たべる"]);
    expect(words.length).toBeLessThanOrEqual(15);
    expect(remaining).toBeGreaterThan(0);
  });
});

describe("POST /api/quiz/result", () => {
  it("a miss counts as asking: down two boxes; a hit as confident", async () => {
    db.addItem({ id: "a|a", box: 3, due: "2026-12-01", familiarity: 50 });
    db.addItem({ id: "b|b", box: 3, due: "2026-12-01", familiarity: 50 });
    const r = await call(handleQuizResult, {
      today: TODAY,
      sessionId: "sess-0001",
      results: [
        { id: "a|a", result: "miss" },
        { id: "b|b", result: "instant" },
        { id: "zzz", result: "instant" },
      ],
    });
    expect(item("a|a")).toMatchObject({ box: 1, familiarity: 35, quiz_wrong: 1, due: "2026-12-04" });
    expect(item("b|b")).toMatchObject({ box: 5, familiarity: 62, quiz_right: 1, due: "2026-12-17" });
    expect(r.json.moves).toHaveLength(2);
    expect(db.rows("SELECT session_id, event FROM item_events ORDER BY event")).toEqual([
      { session_id: "sess-0001", event: "quiz_instant" },
      { session_id: "sess-0001", event: "quiz_miss" },
    ]);
  });
});

describe("export / import", () => {
  const seed = () => {
    db.addItem({ id: "水|みず", box: 4, familiarity: 70 });
    db.addItem({ id: "w:ぴよ", kind: "incidental", gloss: "tweet" });
    db.addSession("sess-0001", "konbini", "2026-12-01T10:00:00Z");
    db.addProgress("konbini", 2, 1, "2026-12-01");
    db.raw.exec("INSERT INTO tts_usage VALUES ('2026-12', 999)");
  };
  const exported = async () => (await (await handleExport(env())).json()) as { app: string; version: number; tables: Record<string, unknown[]> };

  it("round-trips everything except the TTS billing counter", async () => {
    seed();
    const file = await exported();
    expect(file.tables.tts_usage).toBeUndefined();
    const before = db.rows("SELECT * FROM items ORDER BY id");
    db = new TestD1();
    const r = await call(handleImport, file);
    expect(r.json.imported).toMatchObject({ items: 2, sessions: 1, scene_progress: 1 });
    expect(db.rows("SELECT * FROM items ORDER BY id")).toEqual(before);
    expect(db.row("SELECT tier_reached FROM scene_progress")).toEqual({ tier_reached: 2 });
  });

  it("replaces existing data", async () => {
    seed();
    const file = await exported();
    db.addItem({ id: "extra|extra" });
    await call(handleImport, file);
    expect(item("extra|extra")).toBeUndefined();
  });

  it("loads an old backup missing newer columns", async () => {
    const r = await call(handleImport, {
      app: "jp-practice",
      version: 1,
      tables: { items: [{ id: "水|みず", kind: "produce", text: "水", box: 2, due: "2026-12-01" }] },
    });
    expect(r.status).toBe(200);
    expect(item("水|みず")).toMatchObject({ box: 2, familiarity: 40, uses: 0 });
  });

  it.each([
    ["another app's file", { app: "other", version: 1, tables: {} }],
    ["a newer version", { app: "jp-practice", version: 99, tables: { items: [] } }],
    ["bad rows", { app: "jp-practice", version: 1, tables: { items: [1, 2] } }],
    ["no tables", { app: "jp-practice", version: 1, tables: { nope: [] } }],
  ])("rejects %s and changes nothing", async (_, file) => {
    seed();
    expect((await call(handleImport, file)).status).toBe(400);
    expect(db.rows("SELECT * FROM items")).toHaveLength(2);
  });

  it("is all or nothing: a bad row leaves the old data in place", async () => {
    seed();
    const file = await exported();
    (file.tables.items as Record<string, unknown>[]).push({ id: "broken", kind: null, text: null, due: null });
    const r = await call(handleImport, file);
    expect(r.status).toBe(400);
    expect(r.json.error).toContain("nothing changed");
    expect(db.rows("SELECT id FROM items ORDER BY id")).toEqual([{ id: "w:ぴよ" }, { id: "水|みず" }]);
    expect(db.rows("SELECT * FROM sessions")).toHaveLength(1);
  });
});
