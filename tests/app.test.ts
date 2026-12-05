// App-side logic that runs without a model call: splitting the streamed reply into speakable pieces, and
// matching what the recognizer heard in the warm-up.
import { describe, expect, it } from "vitest";
import { LineParser, type LineTag } from "../app/src/turn";
import { DONT_KNOW, SKIP_ALL, matches, matchesMeaning, type QcWord } from "../app/src/quickcheck";

function parse(...chunks: string[]): [LineTag, string][] {
  const out: [LineTag, string][] = [];
  const p = new LineParser((tag, text) => out.push([tag, text]));
  for (const c of chunks) p.push(c);
  p.end();
  return out;
}

describe("LineParser", () => {
  it("emits at each Japanese sentence end, before the line is finished", () => {
    const out: [LineTag, string][] = [];
    const p = new LineParser((tag, text) => out.push([tag, text]));
    p.push("[P] いらっしゃいませ。ご注文は");
    expect(out).toEqual([["P", "いらっしゃいませ。"]]);
    p.push("？\n");
    expect(out).toEqual([
      ["P", "いらっしゃいませ。"],
      ["P", "ご注文は？"],
    ]);
  });

  it("never speaks a marker the model wrote as text; [WRAPUP] and [END] still come through", () => {
    expect(parse("[P] ありがとうございました。\n[P] [WRAPUP]\n")).toEqual([
      ["P", "ありがとうございました。"],
      ["WRAPUP", ""],
    ]);
    expect(parse("[P] はい。\n[WRAPUP]")).toEqual([
      ["P", "はい。"],
      ["WRAPUP", ""],
    ]);
    expect(parse("[T] [END]\n")).toEqual([["END", ""]]);
    expect(parse("[P] [SILENCE]\n[P] どうぞ。\n")).toEqual([["P", "どうぞ。"]]);
  });

  it("waits for a tag split across chunks", () => {
    expect(parse("[T", "E] Say it slowly.\n")).toEqual([["TE", "Say it slowly."]]);
    expect(parse("[", "P] こんにちは。")).toEqual([["P", "こんにちは。"]]);
  });

  it("a complete line arrives whole; a streaming one splits and carries its tag", () => {
    expect(parse("[T] はい。いいえ。\n")).toEqual([["T", "はい。いいえ。"]]);
    expect(parse("[T] はい。いいえ。")).toEqual([
      ["T", "はい。"],
      ["T", "いいえ。"],
    ]);
  });

  it("never splits META/HOOK lines at sentence ends", () => {
    expect(parse('[META] {"note":"a。b？"}\n')).toEqual([["META", '{"note":"a。b？"}']]);
    expect(parse("[HOOK] 水 = みず。Me's.\n")).toEqual([["HOOK", "水 = みず。Me's."]]);
  });

  it("END, CHAT and ANSWER-EN carry no text", () => {
    expect(parse("[P] では。\n[END] bye\n")).toEqual([
      ["P", "では。"],
      ["END", ""],
    ]);
    expect(parse("[CHAT]\n")).toEqual([["CHAT", ""]]);
    expect(parse("[TE] Is it 'to eat' or 'to drink'?\n[ANSWER-EN]\n")).toEqual([
      ["TE", "Is it 'to eat' or 'to drink'?"],
      ["ANSWER-EN", ""],
    ]);
  });

  it("drops fragments with nothing speakable", () => {
    expect(parse("[P] 「はい。", "」")).toEqual([["P", "「はい。"]]);
  });

  it("flushes the last piece on end()", () => {
    expect(parse("[P] ありがとう")).toEqual([["P", "ありがとう"]]);
  });
});

describe("quick-check matches", () => {
  const w = (word: string, reading: string, prompt: string): QcWord => ({ id: word, word, reading, prompt });

  it("accepts the word in kanji, kana or katakana", () => {
    const taberu = w("食べる", "たべる", "to eat");
    expect(matches(["食べる"], taberu)).toBe(true);
    expect(matches(["タベル"], taberu)).toBe(true);
  });
  it("accepts conjugated forms", () => {
    expect(matches(["食べました"], w("食べる", "たべる", "to eat"))).toBe(true);
    expect(matches(["高かった"], w("高い", "たかい", "expensive"))).toBe(true);
  });
  it("two-kana verbs match by conjugation, not a lone kana", () => {
    const iku = w("行く", "いく", "to go");
    expect(matches(["いきます"], iku)).toBe(true);
    expect(matches(["いえ"], iku)).toBe(false);
    expect(matches(["みます"], w("見る", "みる", "to see"))).toBe(true);
  });
  it("tries every recognizer alternative", () => {
    expect(matches(["ちがう", "水"], w("水", "みず", "water"))).toBe(true);
    expect(matches(["ちがう"], w("水", "みず", "water"))).toBe(false);
  });
});

describe("quick-check matchesMeaning", () => {
  const w = (gloss: string): QcWord => ({ id: "x", word: "x", reading: "x", prompt: gloss, gloss });

  it("is lenient on wording", () => {
    expect(matchesMeaning("eat", w("to eat"))).toBe(true);
    expect(matchesMeaning("eating", w("to eat"))).toBe(true);
    expect(matchesMeaning("um I think it means to eat", w("to eat"))).toBe(true);
  });
  it("any sense counts", () => {
    expect(matchesMeaning("tasty", w("delicious; tasty"))).toBe(true);
  });
  it("rejects wrong or empty answers", () => {
    expect(matchesMeaning("drink", w("to eat"))).toBe(false);
    expect(matchesMeaning("", w("to eat"))).toBe(false);
    expect(matchesMeaning("um", w("to eat"))).toBe(false);
  });
});

describe("quick-check voice commands", () => {
  it("recognizes don't-know and skip", () => {
    expect(DONT_KNOW.test("わかりません")).toBe(true);
    expect(DONT_KNOW.test("idontknow")).toBe(true);
    expect(DONT_KNOW.test("わかります")).toBe(false);
    expect(SKIP_ALL.test("スキップ")).toBe(true);
    expect(SKIP_ALL.test("startthelesson")).toBe(true);
    expect(SKIP_ALL.test("水")).toBe(false);
  });
});
