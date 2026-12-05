// Familiarity scores and transcript usage counting: what decides whether a word is "hard" and when it returns.
import { formTable } from "../worker/src/forms";
import { describe, expect, it } from "vitest";
import {
  FAMILIARITY_NEW,
  NO_USAGE,
  countUsage,
  nextFamiliarity,
  normJa,
  outcomeFromUsage,
  startFamiliarity,
  wordKeys,
  type Turn,
  type Usage,
} from "../worker/src/familiarity";

const usage = (u: Partial<Usage>): Usage => ({ ...NO_USAGE, ...u });

describe("nextFamiliarity", () => {
  it("a new word with nothing happening stays at the starting value", () => {
    expect(nextFamiliarity(null, null, NO_USAGE)).toBe(FAMILIARITY_NEW);
  });
  it("the grader's outcome already counts as one event of its kind", () => {
    // confident (+12) and one clean use: the use is the confident event, not extra
    expect(nextFamiliarity(50, "confident", usage({ uses: 1 }))).toBe(62);
    // two more clean uses on top: +6 each
    expect(nextFamiliarity(50, "confident", usage({ uses: 3 }))).toBe(74);
  });
  it("caps the gain in one session", () => {
    expect(nextFamiliarity(50, "confident", usage({ uses: 20, heard: 20 }))).toBe(75);
  });
  it("caps the loss in one session", () => {
    expect(nextFamiliarity(60, "failed_repeat", usage({ slips: 10, asks: 10, missed: 10 }))).toBe(25);
  });
  it("stays within 0..100", () => {
    expect(nextFamiliarity(98, "confident", usage({ uses: 3 }))).toBe(100);
    expect(nextFamiliarity(5, "failed_repeat", NO_USAGE)).toBe(0);
  });
  it("transcript counts alone move the score with no outcome", () => {
    expect(nextFamiliarity(40, null, usage({ asks: 1 }))).toBe(28);
    expect(nextFamiliarity(40, null, usage({ heard: 2 }))).toBe(46);
  });
  it("an unknown outcome adds nothing", () => {
    expect(nextFamiliarity(40, "bogus", NO_USAGE)).toBe(40);
  });
});

describe("outcomeFromUsage", () => {
  it("prefers the worst signal", () => {
    expect(outcomeFromUsage(usage({ asks: 1, slips: 1, uses: 5 }))).toBe("asked");
    expect(outcomeFromUsage(usage({ slips: 1, uses: 5 }))).toBe("corrected_simple");
    expect(outcomeFromUsage(usage({ uses: 1, missed: 1 }))).toBe("confident");
    expect(outcomeFromUsage(usage({ missed: 1, heard: 3 }))).toBe("missed_hearing");
    expect(outcomeFromUsage(usage({ heard: 1 }))).toBe("heard");
    expect(outcomeFromUsage(NO_USAGE)).toBeNull();
  });
});

describe("startFamiliarity", () => {
  it("loanwords start higher", () => {
    expect(startFamiliarity(undefined)).toBe(40);
    expect(startFamiliarity(0)).toBe(40);
    expect(startFamiliarity(2)).toBe(60);
    expect(startFamiliarity(9)).toBe(40);
  });
});

describe("normJa", () => {
  it("folds katakana, full-width and punctuation", () => {
    expect(normJa("コーヒー、ください！")).toBe("こーひーください");
    expect(normJa("ＡＢＣ　です。")).toBe("ABCです");
  });
});

describe("wordKeys", () => {
  it("a verb matches its written form, reading and stems", () => {
    expect(wordKeys("食べる", "たべる").sort()).toEqual(["たべ", "たべる", "食べ", "食べる"].sort());
  });
  it("a kana い-adjective uses conjugated endings, not the bare stem", () => {
    const keys = wordKeys("あまい", "あまい");
    expect(keys).toContain("あまい");
    expect(keys).toContain("あまかっ");
    expect(keys).not.toContain("あま"); // would match あまり
  });
  it("strict mode drops short kana keys", () => {
    expect(wordKeys("いい", "いい", true)).toEqual([]);
  });
});

describe("countUsage", () => {
  const W = {
    mizu: { id: "mizu", word: "水", reading: "みず" },
    ocha: { id: "ocha", word: "お茶", reading: "おちゃ" },
    fukuro: { id: "fukuro", word: "袋", reading: "ふくろ" },
    card: { id: "card", word: "カード", reading: "かーど" },
    pcard: { id: "pcard", word: "ポイントカード", reading: "ぽいんとかーど" },
    atatameru: { id: "atatameru", word: "温める", reading: "あたためる" },
  };
  const u = (role: Turn["role"], content: string): Turn => ({ role, content });

  it("a word said with no correction is a use", () => {
    const h = [u("assistant", "[P] いらっしゃいませ"), u("user", "水をください"), u("assistant", "[P] はい、どうぞ")];
    expect(countUsage(h, [W.mizu], []).get("mizu")).toEqual(usage({ uses: 1 }));
  });

  it("a correction that supplies a different word is a slip for both", () => {
    const h = [u("user", "お茶をください"), u("assistant", "[P] はい")];
    const out = countUsage(h, [W.mizu, W.ocha], [{ said: "お茶をください", correct: "水をください" }]);
    expect(out.get("mizu")).toEqual(usage({ slips: 1 })); // should have said it, didn't
    expect(out.get("ocha")).toEqual(usage({ slips: 1 })); // said it, and the fix replaced it
  });

  it("a correction that keeps the word (a particle fix) still counts as a use", () => {
    const h = [u("user", "水ください"), u("assistant", "[P] はい")];
    const out = countUsage(h, [W.mizu], [{ said: "水ください", correct: "水をください" }]);
    expect(out.get("mizu")).toEqual(usage({ uses: 1 }));
  });

  it("asking what a word means in Japanese is an ask", () => {
    const h = [u("user", "温めるは何ですか"), u("assistant", "[TE] It means to heat up.")];
    expect(countUsage(h, [W.atatameru], []).get("atatameru")).toEqual(usage({ asks: 1 }));
  });

  it("asking in English credits the words in the teacher's answer", () => {
    const h = [u("user", "[EN] how do I say bag"), u("assistant", "[T] 袋 です")];
    expect(countUsage(h, [W.fukuro], []).get("fukuro")).toEqual(usage({ asks: 1 }));
  });

  it("answering a partner line sensibly is recognition", () => {
    const h = [u("assistant", "[P] 袋はいりますか？"), u("user", "いいえ、大丈夫です")];
    expect(countUsage(h, [W.fukuro], []).get("fukuro")).toEqual(usage({ heard: 1 }));
  });

  it("a verb stem doesn't count inside keigo or a kanji compound", () => {
    const motsu = { id: "motsu", word: "持つ", reading: "もつ" };
    const iku = { id: "iku", word: "行く", reading: "いく" };
    const heard = (line: string, w: typeof motsu) =>
      countUsage([u("assistant", `[P] ${line}`), u("user", "はい")], [w], []).get(w.id);
    expect(heard("ポイントカードはお持ちですか？", motsu)).toBeUndefined();
    expect(heard("気持ちはどうですか？", motsu)).toBeUndefined();
    expect(heard("旅行はどうでしたか？", iku)).toBeUndefined();
    expect(heard("袋を持ちますか？", motsu)).toEqual(usage({ heard: 1 }));
    expect(heard("東京に行きますか？", iku)).toEqual(usage({ heard: 1 }));
  });

  it("a whole word still counts after お (お茶)", () => {
    const h = [u("assistant", "[P] お茶はいかがですか？"), u("user", "はい")];
    expect(countUsage(h, [W.ocha], []).get("ocha")).toEqual(usage({ heard: 1 }));
  });

  it("not following a partner line is a miss", () => {
    const h = [u("assistant", "[P] 袋はいりますか？"), u("user", "え？わかりません")];
    expect(countUsage(h, [W.fukuro], []).get("fukuro")).toEqual(usage({ missed: 1 }));
  });

  it("an off-base answer flagged by the grader is a miss", () => {
    const h = [u("assistant", "[P] 袋はいりますか？"), u("user", "三百円です")];
    expect(countUsage(h, [W.fukuro], [], ["三百円です"]).get("fukuro")).toEqual(usage({ missed: 1 }));
  });

  it("asking for a breakdown marks its words missed, except well-known ones", () => {
    const h = [u("user", "[EXPLAIN] 袋はいりますか")];
    expect(countUsage(h, [W.fukuro], []).get("fukuro")).toEqual(usage({ missed: 1 }));
    expect(countUsage(h, [{ ...W.fukuro, fam: 80 }], []).get("fukuro")).toBeUndefined();
  });

  it("repeating after the teacher isn't a use of your own", () => {
    const h = [u("assistant", "[R] 水をください"), u("user", "水をください")];
    expect(countUsage(h, [W.mizu], []).get("mizu")).toBeUndefined();
  });

  it("a longer word wins over a shorter word inside it", () => {
    const h = [u("user", "ポイントカードはありません"), u("assistant", "[P] はい")];
    const out = countUsage(h, [W.card, W.pcard], []);
    expect(out.get("pcard")).toEqual(usage({ uses: 1 }));
    expect(out.get("card")).toBeUndefined();
  });

  it("session markers are ignored", () => {
    const h = [u("user", "[START]"), u("assistant", "[P] 袋はいりますか？"), u("user", "[SILENCE]")];
    expect(countUsage(h, [W.fukuro], []).size).toBe(0);
  });

  it("an ending is found on any word, apart from the dictionary words", () => {
    const tai = { id: "f:tai", word: "〜たい", reading: "", form: true };
    const said = (line: string, reply = "[P] いいですね") =>
      countUsage([u("user", line), u("assistant", reply)], [tai], [], [], formTable(normJa(line + reply))).get(tai.id);
    expect(said("ラーメンを食べたいです")).toEqual(usage({ uses: 1 }));
    expect(said("京都に行きたいです")).toEqual(usage({ uses: 1 }));
    expect(said("ラーメンを食べました")).toBeUndefined();
  });

  it("an ending is tracked for saying it, not for hearing it", () => {
    const te = { id: "f:te", word: "〜て", reading: "", form: true };
    const h = [u("assistant", "[P] ここに座ってください"), u("user", "はい")];
    expect(countUsage(h, [te], [], [], formTable(normJa("ここに座ってください"))).get("f:te")).toBeUndefined();
  });
});
