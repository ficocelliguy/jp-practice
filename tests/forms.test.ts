// Verb/adjective form families: conjugation keys and telling which form a line used.
import { describe, expect, it } from "vitest";
import { classOf, entryOf, formItemId, formKeys, formReading, formsFor, formsSaid, formTable, formTarget, formText, isIrregular, parseFormId, type FormKey } from "../worker/src/forms";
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
    expect(keysOf("いい", "いい", "i", "i-neg")).toContain("よくない");
    expect(keysOf("いい", "いい", "i", "i-past")).toContain("よかった");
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
    expect(said("いってください", "行く", "いく", "v5")).toEqual(["tekudasai"]);
    expect(said("いって、かえります", "行く", "いく", "v5")).toEqual(["te"]);
  });
  it("な-adjective: です is not the て form, でした is past", () => {
    expect(said("静かです", "静か", "しずか", "na")).toEqual([]);
    expect(said("静かでした", "静か", "しずか", "na")).toEqual(["na-past"]);
    expect(said("静かで、きれいです", "静か", "しずか", "na")).toEqual(["na-te"]);
  });
  it("い-adjective forms", () => {
    expect(said("高くないです", "高い", "たかい", "i")).toEqual(["i-neg"]);
    expect(said("高かったです", "高い", "たかい", "i")).toEqual(["i-past"]);
  });
  it("several forms in one line", () => {
    expect(said("食べて、食べました", "食べる", "たべる", "v1")).toEqual(["mashita", "te"]);
  });
  it("the longer endings win over the forms inside them", () => {
    expect(said("食べたほうがいいです", "食べる", "たべる", "v1")).toEqual(["hougaii"]);
    expect(said("食べないほうがいい", "食べる", "たべる", "v1")).toEqual(["naihougaii"]);
    expect(said("食べたら、寝ます", "食べる", "たべる", "v1")).toEqual(["tara"]);
    expect(said("今食べています", "食べる", "たべる", "v1")).toEqual(["teiru"]);
    expect(said("食べなければなりません", "食べる", "たべる", "v1")).toEqual(["nakereba"]);
    expect(said("一緒に食べましょう", "食べる", "たべる", "v1")).toEqual(["mashou"]);
  });
  it("combinations built on て, た, ない and ます", () => {
    const v = (line: string) => said(line, "食べる", "たべる", "v1");
    expect(v("ここで食べてください")).toEqual(["tekudasai"]);
    expect(v("食べてもいいですか")).toEqual(["temoii"]);
    expect(v("食べてから行きます")).toEqual(["tekara"]);
    expect(v("納豆を食べてみたいです")).toEqual(["temiru"]);
    expect(v("全部食べてしまいました")).toEqual(["teshimau"]);
    expect(v("全部食べちゃった")).toEqual(["teshimau"]);
    expect(v("食べないでください")).toEqual(["naidekudasai"]);
    expect(v("食べたことがありますか")).toEqual(["takotogaaru"]);
    expect(v("食べた後で散歩します")).toEqual(["taato"]);
    expect(v("一緒に食べませんか")).toEqual(["masenka"]);
    expect(v("昨日は食べませんでした")).toEqual(["masendeshita"]);
    expect(said("写真を撮ってもらえますか", "撮る", "とる", "v5")).toEqual(["temoraeru"]);
  });
  it("must, must not, should, should not", () => {
    const v = (line: string) => said(line, "食べる", "たべる", "v1");
    expect(v("食べなければなりません")).toEqual(["nakereba"]);
    expect(v("もう食べないといけない")).toEqual(["nakereba"]);
    expect(v("ここで食べてはいけません")).toEqual(["tewaikenai"]);
    expect(v("食べちゃだめ")).toEqual(["tewaikenai"]);
    expect(v("食べたほうがいいです")).toEqual(["hougaii"]);
    expect(v("食べないほうがいいですよ")).toEqual(["naihougaii"]);
  });
  it("can-do forms", () => {
    expect(said("生魚が食べられます", "食べる", "たべる", "v1")).toEqual(["pot"]);
    expect(said("日本語が話せます", "話す", "はなす", "v5")).toEqual(["pot"]);
    expect(said("運転できます", "運転", "うんてん", "vs")).toEqual(["pot"]);
  });
});

describe("form ids", () => {
  it("parses an ending's id and an irregular word's", () => {
    expect(parseFormId("f:te")).toEqual({ form: "te" });
    expect(parseFormId("f:i-neg")).toEqual({ form: "i-neg" });
    expect(parseFormId("f:来る|くる#te")).toEqual({ form: "te", wordId: "来る|くる", word: "来る", reading: "くる" });
  });
  it("rejects unknown forms and non-form ids", () => {
    expect(parseFormId("f:bogus")).toBeNull();
    expect(parseFormId("f:食べる|たべる#bogus")).toBeNull();
    expect(parseFormId("食べる|たべる")).toBeNull();
  });
  it("formsFor by class", () => {
    expect(formsFor("v5")).toContain("tai");
    expect(formsFor("v5")).toContain("hougaii");
    expect(formsFor("i")).toEqual(["i-neg", "i-past", "i-te"]);
    expect(formsFor("na")).toEqual(["na-neg", "na-past", "na-te"]);
    expect(formsFor("")).toEqual([]);
  });
  it("a regular word's form counts toward the ending; an irregular one toward the word", () => {
    expect(formItemId("食べる", "te")).toBe("f:te");
    expect(formItemId("買う", "te")).toBe("f:te");
    expect(formItemId("散歩", "te")).toBe("f:te"); // 散歩して follows する once you know it
    expect(formItemId("高い", "i-neg")).toBe("f:i-neg");
    expect(formItemId("来る", "te")).toBe(`f:${entryOf("来る")![0]}#te`);
    expect(formItemId("する", "te")).toBe(`f:${entryOf("する")![0]}#te`);
    expect(formItemId("する", "masu")).toBe("f:masu"); // します: the standard ending on the stem
    expect(formItemId("来る", "tai")).toBe("f:tai");
    expect(formItemId("行く", "te")).toBe(`f:${entryOf("行く")![0]}#te`);
    expect(formItemId("行く", "masu")).toBe("f:masu"); // 行きます is regular
    expect(formItemId("いい", "i-neg")).toBe(`f:${entryOf("いい")![0]}#i-neg`);
    expect(formItemId("高い", "tai")).toBeNull(); // adjectives have no たい form
    expect(formItemId("notaword", "te")).toBeNull();
    expect(isIrregular("ある", "ある", "v5", "nai")).toBe(true);
    expect(isIrregular("ある", "ある", "v5", "masu")).toBe(false);
    expect(formItemId("来る", "tekudasai")).toBe("f:tekudasai"); // a combination counts for the ending, on any word
    expect(formItemId("行く", "takotogaaru")).toBe("f:takotogaaru");
  });
  it("formTarget keeps the words that take the ending by the rule", () => {
    expect(formTarget("f:te", [{ word: "食べる" }, { word: "来る" }, { word: "高い" }, { word: "notaword" }, { word: "買う" }])).toEqual({
      id: "f:te",
      form: "te",
      words: [
        { word: "食べる", reading: "たべる" },
        { word: "買う", reading: "かう" },
      ],
    });
    expect(formTarget("f:te", [{ word: "高い" }])).toBeNull();
    const kuru = `f:${entryOf("来る")![0]}#te`;
    expect(formTarget(kuru, [])).toEqual({ id: kuru, form: "te", text: "来て", words: [{ word: "来る", reading: "くる" }] });
    expect(formTarget(`f:${entryOf("食べる")![0]}#te`, [])).toBeNull(); // regular: not a per-word item
  });
  it("homographs: the lower-pri reading by default, the reading given otherwise", () => {
    expect(entryOf("辛い")?.[0]).toBe("辛い|からい");
    expect(entryOf("辛い", "つらい")?.[0]).toBe("辛い|つらい");
    expect(entryOf("辛い", "からい")?.[0]).toBe("辛い|からい");
    expect(entryOf("開く")?.[0]).toBe("開く|あく");
    expect(entryOf("一日")?.[0]).toBe("一日|いちにち");
    expect(formTarget("f:te", [{ word: "開く", reading: "ひらく" }])?.words).toEqual([{ word: "開く", reading: "ひらく" }]);
  });
  it("な-adjectives whose adj-na sense isn't the first one", () => {
    expect(classOf("大変")).toBe("na");
    expect(classOf("暇")).toBe("na");
  });
});

describe("formTable", () => {
  const ids = (line: string) =>
    [...formsSaid(normJa(line), formTable(normJa(line)).map((e): [string, string] => [e.id, e.key]))].sort();
  it("credits an ending on any dictionary word", () => {
    expect(ids("昨日ラーメンを食べて、ビールを飲みました")).toEqual(["f:mashita", "f:te"]);
    expect(ids("薬を飲んだほうがいいですよ")).toEqual(["f:hougaii"]);
  });
  it("credits an irregular form to its word", () => {
    expect(ids("友達が来て")).toEqual([`f:${entryOf("来る")![0]}#te`]);
  });
  it("only looks at words whose stem is in the text", () => {
    expect(formTable(normJa("こんにちは")).some((e) => e.key.startsWith("食べ"))).toBe(false);
  });
  it("a longer ending knows the shorter ones it's built on", () => {
    const entry = (key: string) => formTable(normJa(key)).find((e) => e.key === key);
    expect(entry("食べないといけな")).toMatchObject({ id: "f:nakereba", also: [], implied: ["f:nai"] });
    expect(entry("来てくださ")).toMatchObject({ id: "f:tekudasai", also: ["f:来る|くる#te"], implied: [] });
  });
  it("irregular forms are spelled out like words", () => {
    expect(formText("f:来る|くる#te")).toBe("来て");
    expect(formReading("f:来る|くる#te")).toBe("きて");
    expect(formText("f:来る|くる#nai")).toBe("来ない");
    expect(formReading("f:来る|くる#nai")).toBe("こない");
    expect(formText(`f:${entryOf("いい")![0]}#i-neg`)).toBe("よくない");
    expect(formText(`f:${entryOf("ある")![0]}#nai`)).toBe("ない");
    expect(formText("f:te")).toBe("〜て");
  });
});
