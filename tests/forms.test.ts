// Verb/adjective form families: conjugation keys and telling which form a line used.
import { describe, expect, it } from "vitest";
import { classOf, entryOf, formKeys, formsFor, formsSaid, formTarget, parseFormId, type FormKey } from "../worker/src/forms";
import { normJa } from "../worker/src/familiarity";

const said = (line: string, word: string, reading: string, cls: string) =>
  [...formsSaid(normJa(line), formKeys(word, reading, cls))].sort();
const keysOf = (word: string, reading: string, cls: string, form: FormKey) =>
  formKeys(word, reading, cls)
    .filter(([f]) => f === form)
    .map(([, k]) => k);

describe("formKeys", () => {
  it("ichidan verbs", () => {
    expect(keysOf("食べる", "たべる", "v1", "te")).toEqual(["食べて", "たべて"]);
    expect(keysOf("食べる", "たべる", "v1", "nai")).toContain("食べない");
  });
  it("godan verbs, including 行く's irregular て form", () => {
    expect(keysOf("飲む", "のむ", "v5", "te")).toContain("飲んで");
    expect(keysOf("飲む", "のむ", "v5", "ta")).toContain("飲んだ");
    expect(keysOf("行く", "いく", "v5", "te")).toContain("行って");
    expect(keysOf("行く", "いく", "v5", "te")).not.toContain("行いて");
    expect(keysOf("書く", "かく", "v5", "te")).toContain("書いて");
  });
  it("ある has no ない key (plain ない would match everything)", () => {
    expect(keysOf("ある", "ある", "v5", "nai")).toEqual([]);
  });
  it("来る in kanji and kana", () => {
    expect(keysOf("来る", "くる", "vk", "te")).toEqual(["来て"]); // きて: too short to match safely
    expect(keysOf("来る", "くる", "vk", "nai")).toEqual(expect.arrayContaining(["来ない", "こない"]));
  });
  it("する nouns", () => {
    expect(keysOf("散歩", "さんぽ", "vs", "mashita")).toContain("散歩しました");
  });
  it("いい conjugates from よ", () => {
    expect(keysOf("いい", "いい", "i", "neg")).toContain("よくない");
    expect(keysOf("いい", "いい", "i", "past")).toContain("よかった");
  });
  it("a spelling the class can't conjugate gives nothing", () => {
    expect(formKeys("食べる", "たべる", "i")).toEqual([]);
  });
  it("drops short kana-only keys", () => {
    for (const [, k] of formKeys("見る", "みる", "v1")) expect(/\p{Script=Han}/u.test(k) || k.length >= 3).toBe(true);
  });
});

describe("formsSaid", () => {
  it("たい isn't also credited as た", () => {
    expect(said("ラーメンを食べたいです", "食べる", "たべる", "v1")).toEqual(["tai"]);
  });
  it("ました isn't also ます", () => {
    expect(said("昨日食べました", "食べる", "たべる", "v1")).toEqual(["mashita"]);
  });
  it("recognizes kana transcripts", () => {
    expect(said("いってください", "行く", "いく", "v5")).toEqual(["te"]);
  });
  it("な-adjective: です is not the て form, でした is past", () => {
    expect(said("静かです", "静か", "しずか", "na")).toEqual([]);
    expect(said("静かでした", "静か", "しずか", "na")).toEqual(["past"]);
    expect(said("静かで、きれいです", "静か", "しずか", "na")).toEqual(["te"]);
  });
  it("い-adjective forms", () => {
    expect(said("高くないです", "高い", "たかい", "i")).toEqual(["neg"]);
    expect(said("高かったです", "高い", "たかい", "i")).toEqual(["past"]);
  });
  it("several forms in one line", () => {
    expect(said("食べて、食べました", "食べる", "たべる", "v1")).toEqual(["mashita", "te"]);
  });
});

describe("form ids", () => {
  it("parses a form id", () => {
    expect(parseFormId("f:食べる|たべる#te")).toEqual({ wordId: "食べる|たべる", word: "食べる", reading: "たべる", form: "te" });
  });
  it("rejects unknown forms and non-form ids", () => {
    expect(parseFormId("f:食べる|たべる#bogus")).toBeNull();
    expect(parseFormId("食べる|たべる")).toBeNull();
  });
  it("formsFor by class", () => {
    expect(formsFor("v5")).toContain("tai");
    expect(formsFor("i")).toEqual(["neg", "past", "te"]);
    expect(formsFor("")).toEqual([]);
  });
  it("formTarget looks words up in the vocab index", () => {
    expect(formTarget("食べる", "te")).toEqual({ id: "f:食べる|たべる#te", word: "食べる", reading: "たべる", form: "te" });
    expect(formTarget("高い", "tai")).toBeNull(); // adjectives have no たい form
    expect(formTarget("notaword", "te")).toBeNull();
  });
  it("homographs: the lower-pri reading by default, the reading given otherwise", () => {
    expect(entryOf("辛い")?.[0]).toBe("辛い|からい");
    expect(entryOf("辛い", "つらい")?.[0]).toBe("辛い|つらい");
    expect(entryOf("辛い", "からい")?.[0]).toBe("辛い|からい");
    expect(entryOf("開く")?.[0]).toBe("開く|あく");
    expect(entryOf("一日")?.[0]).toBe("一日|いちにち");
    expect(formTarget("開く", "te", "ひらく")?.id).toBe("f:開く|ひらく#te");
  });
  it("な-adjectives whose adj-na sense isn't the first one", () => {
    expect(classOf("大変")).toBe("na");
    expect(classOf("暇")).toBe("na");
  });
});
