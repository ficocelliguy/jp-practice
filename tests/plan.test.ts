// parsePlan validates the lesson plan the app sends back with every turn; it's the trust boundary for /api/turn.
import { describe, expect, it } from "vitest";
import { SCENES, WORKSHOP, parsePlan } from "../worker/src/lesson";

const scene = SCENES[0];
const item = { id: "x", word: "水", reading: "みず", gloss: "water", hook: "" };

describe("parsePlan", () => {
  it("rejects nothing and unknown scenes", () => {
    expect(parsePlan(null)).toBeNull();
    expect(parsePlan({ sceneId: "no-such-scene" })).toBeNull();
    expect(parsePlan({ sceneId: 42 })).toBeNull();
  });

  it("accepts a valid scene plan", () => {
    const p = parsePlan({ sceneId: scene.id, tier: 3, twist: 0, warmup: [item], cameos: [], forms: [], reason: "due" });
    expect(p).toMatchObject({ kind: "scene", sceneId: scene.id, tier: 3, twist: 0, warmup: [item], reason: "due" });
  });

  it("keeps words only for free chats", () => {
    const free = SCENES.find((s) => s.type === "free")!;
    expect(parsePlan({ sceneId: free.id, words: [item] })?.words).toEqual([item]);
    expect(parsePlan({ sceneId: scene.id, words: [item] })?.words).toEqual([]);
  });

  it("accepts tier 0", () => {
    expect(parsePlan({ sceneId: scene.id, tier: 0 })?.tier).toBe(0);
  });

  it("falls back to tier 2 and no twist on bad values", () => {
    const p = parsePlan({ sceneId: scene.id, tier: 7, twist: scene.twists.length });
    expect(p?.tier).toBe(2);
    expect(p?.twist).toBe(-1);
    expect(parsePlan({ sceneId: scene.id, twist: 0.5 })?.twist).toBe(-1);
    expect(parsePlan({ sceneId: scene.id, twist: -2 })?.twist).toBe(-1);
  });

  it("clips long strings and drops items without a word", () => {
    const p = parsePlan({
      sceneId: scene.id,
      warmup: [{ ...item, gloss: "g".repeat(500) }, { id: "empty", word: "" }, null],
      reason: "r".repeat(1000),
    });
    expect(p?.warmup).toHaveLength(1);
    expect(p?.warmup[0].gloss).toHaveLength(80);
    expect(p?.reason).toHaveLength(200);
  });

  it("caps item lists", () => {
    const p = parsePlan({ sceneId: scene.id, cameos: Array(20).fill(item) });
    expect(p?.cameos).toHaveLength(6);
  });

  it("keeps only real form targets", () => {
    const p = parsePlan({
      sceneId: scene.id,
      forms: [
        { id: "f:te", form: "te", words: [{ word: "食べる", reading: "たべる" }, { word: "高い" }, { word: "買う" }] },
        { word: "来る", form: "te" }, // a plan saved before endings were tracked on their own: irregular → its word
        { id: "f:食べる|たべる#tai", word: "食べる", reading: "たべる", form: "tai" }, // old shape, regular → the ending
      ],
    });
    expect(p?.forms).toEqual([
      { id: "f:te", form: "te", words: [{ word: "食べる", reading: "たべる" }, { word: "買う", reading: "かう" }] },
      { id: "f:来る|くる#te", form: "te", text: "来て", words: [{ word: "来る", reading: "くる" }] },
      { id: "f:tai", form: "tai", words: [{ word: "食べる", reading: "たべる" }] },
    ]);
    const bad = parsePlan({
      sceneId: scene.id,
      tier: 2,
      forms: [
        { id: "f:bogus", form: "bogus", words: [{ word: "食べる" }] },
        { id: "f:te", form: "te", words: [{ word: "notaword" }] },
        { id: "f:te", form: "te", words: [{ word: "来る" }] }, // irregular: not practice for the ending
        "junk",
      ],
    });
    expect(bad?.forms).toEqual([]);
  });

  it("workshop plans need words", () => {
    expect(parsePlan({ kind: "workshop", words: [] })).toBeNull();
    const p = parsePlan({ sceneId: WORKSHOP, words: Array(9).fill(item) });
    expect(p).toMatchObject({ kind: "workshop", sceneId: WORKSHOP, tier: 2, twist: -1 });
    expect(p?.words).toHaveLength(5);
  });
});
