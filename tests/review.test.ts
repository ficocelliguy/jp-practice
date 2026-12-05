// Saving a graded session: Leitner moves, familiarity, scene tier, session row. And the /api/session/end
// endpoint around it, with the grading model mocked.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TestD1, asD1, post } from "./helpers/d1";

const create = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status = 500;
  }
  class Anthropic {
    static APIError = APIError;
    messages = { create };
  }
  return { default: Anthropic, APIError };
});

import { handleSessionEnd, saveReview, type Review, type Turn } from "../worker/src/review";
import { SCENES, parsePlan, type LessonPlan } from "../worker/src/lesson";

const TODAY = "2026-12-03";
const TOMORROW = "2026-12-04";
const KONBINI = SCENES.find((s) => s.id === "konbini")!;
const id = (word: string) => KONBINI.produce.find((w) => w.word === word)!.id;
const plan = (tier = 2) => parsePlan({ sceneId: "konbini", tier }) as LessonPlan;
const review = (r: Partial<Review>): Review => ({
  items: [],
  forms: [],
  incidental: [],
  corrections: [],
  offbase: [],
  summary_en: "ok",
  remember: [],
  ...r,
});
const u = (content: string): Turn => ({ role: "user", content });
const a = (content: string): Turn => ({ role: "assistant", content });
const HISTORY = [a("[P] いらっしゃいませ"), u("温めてください"), a("[P] はい、少々お待ちください")];

let db: TestD1;
beforeEach(() => {
  db = new TestD1();
  create.mockReset();
});
const save = (r: Review, extra: Partial<Parameters<typeof saveReview>[2]> = {}) =>
  saveReview(asD1(db), r, { sessionId: "sess-0001", plan: plan(), history: HISTORY, started: TODAY, today: TODAY, learnerTurns: 4, model: "haiku", ...extra });
const item = (itemId: string) =>
  db.row<{ box: number; due: string; familiarity: number; hard: number; uses: number; seen: number; confident: number }>("SELECT * FROM items WHERE id = ?", itemId);

describe("saveReview", () => {
  it("a word used confidently the first time starts at box 4", async () => {
    const out = await save(review({ items: [{ id: id("温める"), outcome: "confident" }] }));
    expect(item(id("温める"))).toMatchObject({ box: 4, due: "2026-12-10", familiarity: 52, hard: 0, uses: 1, seen: 1, confident: 1 });
    expect(out.moves.find((m) => m.id === id("温める"))).toMatchObject({ from: null, to: 4, famFrom: null, famTo: 52 });
    expect(db.row("SELECT event, box_after FROM item_events WHERE item_id = ?", id("温める"))).toEqual({ event: "confident", box_after: 4 });
  });

  it("scene words that never came up enter the pool at box 1, due tomorrow", async () => {
    await save(review({ items: [{ id: id("温める"), outcome: "confident" }] }));
    expect(item(id("袋"))).toMatchObject({ box: 1, due: TOMORROW, seen: 0 });
    expect(db.rows("SELECT id FROM items WHERE kind != 'form'")).toHaveLength(KONBINI.produce.length);
    expect(db.rows("SELECT id FROM items WHERE kind = 'form'")).toEqual([{ id: "f:tekudasai" }, { id: "f:te" }]); // 温めてください, and the て inside it
  });

  it("moves an existing due word up, and a box-6 word that slips down to 3", async () => {
    db.addItem({ id: id("温める"), box: 2, due: "2026-12-01", familiarity: 50 });
    db.addItem({ id: id("袋"), box: 6, due: "2026-12-01", familiarity: 85 });
    await save(review({ items: [{ id: id("温める"), outcome: "confident" }, { id: id("袋"), outcome: "asked" }] }));
    expect(item(id("温める"))).toMatchObject({ box: 4, seen: 1 });
    expect(item(id("袋"))).toMatchObject({ box: 3, familiarity: 70 });
  });

  it("a hard word gets a shorter interval", async () => {
    db.addItem({ id: id("温める"), box: 3, due: "2026-12-01", familiarity: 30 });
    await save(review({ items: [{ id: id("温める"), outcome: "corrected_significant" }] }), { history: [u("はい")] });
    // box 3 → 1, familiarity 30 − 15 → 15 (hard): 1 day halved, rounded up
    expect(item(id("温める"))).toMatchObject({ box: 1, hard: 1, familiarity: 15, due: TOMORROW });
  });

  it("the transcript overrides a grader's not_used", async () => {
    const history = [a("[P] 袋はご利用ですか？"), u("袋はいりません"), a("[P] かしこまりました")];
    await save(review({ items: [{ id: id("袋"), outcome: "not_used" }] }), { history });
    expect(item(id("袋"))).toMatchObject({ box: 4, uses: 1 });
    expect(db.row("SELECT event FROM item_events WHERE item_id = ?", id("袋"))).toEqual({ event: "seen_confident" });
  });

  it("ignores grades for unknown ids and recognize outcomes on produce words", async () => {
    await save(
      review({ items: [{ id: "nope|nope", outcome: "confident" }, { id: id("温める"), outcome: "understood" }] }),
      { history: [u("はい")] },
    );
    expect(db.row("SELECT 1 FROM items WHERE id = 'nope|nope'")).toBeUndefined();
    expect(item(id("温める"))).toMatchObject({ box: 1, seen: 0 }); // treated as not graded → new, unused
  });

  it("a tracked word that comes up on its own is counted", async () => {
    db.addItem({ id: "水|みず", box: 2, due: "2026-12-01", familiarity: 50 });
    await save(review({}), { history: [a("[P] ほかに何か"), u("水もください"), a("[P] はい")] });
    expect(item("水|みず")).toMatchObject({ box: 4, uses: 1, familiarity: 62 });
    expect(db.row("SELECT event FROM item_events WHERE item_id = '水|みず'")).toEqual({ event: "seen_confident" });
  });

  it("records verb-form grades per ending, and per word only for irregular ones", async () => {
    await save(
      review({
        forms: [
          { word: "温める", form: "te", outcome: "confident" },
          { word: "払う", form: "te", outcome: "corrected_simple" },
          { word: "食べる", form: "te", outcome: "confident" },
          { word: "来る", form: "te", outcome: "confident" },
          { word: "熱い", form: "tai", outcome: "confident" }, // adjectives have no たい form
          { word: "notaword", form: "te", outcome: "confident" },
        ],
      }),
    );
    expect(db.rows("SELECT id, text, last_outcome FROM items WHERE kind = 'form' ORDER BY id")).toEqual([
      { id: "f:te", text: "〜て", last_outcome: "confident" }, // two of three confident
      { id: "f:tekudasai", text: "〜てください", last_outcome: "confident" }, // the transcript's 温めてください
      { id: "f:来る|くる#te", text: "来て", last_outcome: "confident" },
    ]);
  });

  it("an ending you use or get corrected on counts, even one not tracked or graded yet", async () => {
    await save(review({ corrections: [{ said: "京都に行きて", correct: "京都に行って", kind: "simple", note_en: "" }] }), {
      history: [a("[P] 何がしたいですか"), u("ラーメンを食べたいです"), a("[P] いいですね"), u("京都に行きて"), a("[R] 京都に行って")],
    });
    expect(item("f:tai")).toMatchObject({ uses: 1, slips: 0 });
    expect(item("f:行く|いく#te")).toMatchObject({ uses: 0, slips: 1 });
  });

  it("a longer ending gives the shorter one inside it a small boost; an irregular form inside it, a use", async () => {
    db.addItem({ id: "f:nai", kind: "form", familiarity: 50 });
    await save(review({}), { history: [a("[P] 明日は？"), u("早く起きないといけないです"), a("[P] 大変ですね"), u("友達が来てくれます"), a("[P] いいですね")] });
    expect(item("f:nakereba")).toMatchObject({ uses: 1 });
    expect(item("f:nai")).toMatchObject({ uses: 0, familiarity: 52, last_outcome: "implied" });
    expect(item("f:来る|くる#te")).toMatchObject({ uses: 1, text: "来て", reading: "きて" });
  });

  it("a tracked ending used on any word is counted", async () => {
    db.addItem({ id: "f:tai", kind: "form", box: 2, due: "2026-12-01", familiarity: 50 });
    await save(review({}), { history: [a("[P] 何がしたいですか"), u("お寺を見たいです"), a("[P] いいですね")] });
    expect(item("f:tai")).toMatchObject({ uses: 1 });
  });

  it("dictionary incidental words keep their dictionary id; others get w:", async () => {
    await save(
      review({
        incidental: [
          { word: "水", reading: "みず", gloss: "water", outcome: "confident" },
          { word: "ぴよぴよ", reading: "ぴよぴよ", gloss: "tweet", outcome: "helped" },
        ],
      }),
    );
    expect(db.row("SELECT kind FROM items WHERE id = '水|みず'")).toEqual({ kind: "produce" });
    expect(db.row("SELECT kind FROM items WHERE id = 'w:ぴよぴよ'")).toEqual({ kind: "incidental" });
  });

  describe("scene tier", () => {
    const allUsed = () => KONBINI.produce.map((w) => ({ id: w.id, outcome: "confident" as const }));
    const sig = (n: number) => Array.from({ length: n }, () => ({ said: "x", correct: "y", kind: "significant" as const, note_en: "" }));

    it("passes with ≥80% of scene words used and ≤1 significant correction", async () => {
      const out = await save(review({ items: allUsed(), corrections: sig(1) }));
      expect(out).toMatchObject({ tierPassed: true, produceUsed: KONBINI.produce.length });
      expect(db.row("SELECT tier_reached, runs, last_run FROM scene_progress")).toEqual({ tier_reached: 2, runs: 1, last_run: TODAY });
    });
    it("fails with two significant corrections", async () => {
      const out = await save(review({ items: allUsed(), corrections: sig(2) }));
      expect(out.tierPassed).toBe(false);
      expect(db.row("SELECT tier_reached FROM scene_progress")).toEqual({ tier_reached: 0 });
    });
    it("fails when too few scene words came up", async () => {
      const out = await save(review({ items: allUsed().slice(0, 5) }), { history: [u("はい")] });
      expect(out.tierPassed).toBe(false);
    });
    it("never lowers a tier already reached", async () => {
      db.addProgress("konbini", 3, 4, "2026-11-01");
      await save(review({}), { history: [u("はい")] });
      expect(db.row("SELECT tier_reached, runs FROM scene_progress")).toEqual({ tier_reached: 3, runs: 5 });
    });
  });

  it("a continued session merges with the earlier part instead of counting a new run", async () => {
    await save(review({ items: [{ id: id("温める"), outcome: "confident" }] }));
    await save(review({ items: [{ id: id("袋"), outcome: "confident" }] }), {
      continued: true,
      learnerTurns: 3,
      history: [a("[P] 袋は？"), u("袋をください"), a("[P] はい")],
    });
    expect(db.row("SELECT runs FROM scene_progress")).toEqual({ runs: 1 });
    const s = db.row<{ turns: number; transcript_json: string; review_json: string }>("SELECT * FROM sessions");
    expect(s!.turns).toBe(7);
    expect(JSON.parse(s!.transcript_json)).toHaveLength(6);
    expect(JSON.parse(s!.review_json).items.map((i: { id: string }) => i.id)).toEqual([id("温める"), id("袋")]);
  });

  it("saves the session row", async () => {
    await save(review({ summary_en: "Nice work" }));
    expect(db.row("SELECT id, scene_id, tier, turns, model, summary_en FROM sessions")).toEqual({
      id: "sess-0001",
      scene_id: "konbini",
      tier: 2,
      turns: 4,
      model: "haiku",
      summary_en: "Nice work",
    });
  });

  it("a workshop saves its words but no scene progress", async () => {
    const w = parsePlan({ kind: "workshop", words: [{ id: "水|みず", word: "水", reading: "みず", gloss: "water", hook: "" }] })!;
    const out = await save(review({ items: [{ id: "水|みず", outcome: "helped" }] }), { plan: w });
    expect(out).toMatchObject({ kind: "workshop", tierPassed: false, produceTotal: 1, produceUsed: 1 });
    expect(item("水|みず")).toMatchObject({ box: 2 });
    expect(db.rows("SELECT * FROM scene_progress")).toEqual([]);
    expect(db.row("SELECT scene_id FROM sessions")).toEqual({ scene_id: "workshop" });
  });
});

describe("POST /api/session/end", () => {
  const env = () => ({ ANTHROPIC_API_KEY: "test", DB: asD1(db) });
  const graded = (r: Partial<Review>, stop = "end_turn") =>
    create.mockResolvedValue({ stop_reason: stop, content: [{ type: "text", text: JSON.stringify(review(r)) }] });
  const body = (over: Record<string, unknown> = {}) => ({
    sessionId: "sess-0001",
    plan: { sceneId: "konbini", tier: 2 },
    history: [...HISTORY, u("ありがとう")],
    today: TODAY,
    ...over,
  });
  const call = async (b: unknown) => {
    const res = await handleSessionEnd(post("/api/session/end", b), env());
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };

  it("grades, saves and returns the moves", async () => {
    graded({ items: [{ id: id("温める"), outcome: "confident" }] });
    const r = await call(body());
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ sceneId: "konbini", tier: 2 });
    expect(item(id("温める"))).toMatchObject({ box: 4 });
    // The grader is told the scene's targets
    const sent = JSON.parse(create.mock.calls[0][0].messages[0].content);
    expect(sent.targets.map((t: { id: string }) => t.id)).toEqual(expect.arrayContaining(KONBINI.produce.map((w) => w.id)));
  });

  it.each([
    ["no plan", { plan: null }],
    ["unknown scene", { plan: { sceneId: "nope" } }],
    ["bad session id", { sessionId: "x" }],
    ["no history", { history: [] }],
  ])("rejects %s", async (_, over) => {
    expect((await call(body(over))).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it("skips grading a session with fewer than two learner turns", async () => {
    const r = await call(body({ history: [u("[START]"), a("[P] いらっしゃいませ"), u("はい")] }));
    expect(r.json).toMatchObject({ skipped: "too_short", learnerTurns: 1 });
    expect(create).not.toHaveBeenCalled();
  });

  it("reports a truncated grade instead of saving it", async () => {
    graded({}, "max_tokens");
    expect((await call(body())).status).toBe(502);
    expect(db.rows("SELECT * FROM sessions")).toEqual([]);
  });

  it("reports a model error", async () => {
    create.mockRejectedValue(new Error("overloaded"));
    const r = await call(body());
    expect(r.status).toBe(502);
    expect(r.json.error).toContain("overloaded");
  });

  it("retries a failed save once, and the failed attempt left nothing half-saved", async () => {
    graded({ items: [{ id: id("温める"), outcome: "confident" }] });
    let failures = 1;
    db.beforeQuery = (sql) => {
      if (sql.includes("INTO sessions") && failures-- > 0) throw new Error("D1_ERROR: transient");
    };
    const r = await call(body());
    expect(r.status).toBe(200);
    expect(db.rows("SELECT * FROM sessions")).toHaveLength(1);
    expect(db.rows("SELECT * FROM item_events WHERE item_id = ?", id("温める"))).toHaveLength(1);
    expect(item(id("温める"))).toMatchObject({ box: 4, seen: 1 });
  });

  it("reports a lasting save failure and saves nothing", async () => {
    graded({ items: [{ id: id("温める"), outcome: "confident" }] });
    db.beforeQuery = (sql) => {
      if (sql.includes("INTO sessions")) throw new Error("D1_ERROR: down");
    };
    const r = await call(body());
    expect(r.status).toBe(500);
    expect(r.json.error).toContain("save failed");
    expect(db.rows("SELECT * FROM items")).toEqual([]);
  });
});
