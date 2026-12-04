// Turning the recognizer's results into new final text, including Android's continuous-mode habits.
import { describe, expect, it } from "vitest";
import { FinalText } from "../app/src/stt";

describe("FinalText", () => {
  it("passes on each new final result once", () => {
    const f = new FinalText();
    expect(f.take([null])).toBe("");
    expect(f.take(["すみません"])).toBe("すみません");
    expect(f.take(["すみません", null])).toBe("");
    expect(f.take(["すみません", "水をください"])).toBe("水をください");
  });
  it("keeps a phrase said twice", () => {
    const f = new FinalText();
    expect(f.take(["はい"])).toBe("はい");
    expect(f.take(["はい", "はい"])).toBe("はい");
  });
  it("takes only the new part of a result that repeats everything so far", () => {
    const f = new FinalText();
    f.take(["はい"]);
    expect(f.take(["はい", "はい元気です"])).toBe("元気です");
  });
  it("keeps going after Android rewrites an earlier result", () => {
    const f = new FinalText();
    f.take(["駅は"]);
    expect(f.take(["駅わ", "どこですか"])).toBe("どこですか");
    expect(f.take(["駅わ", "どこですか", "ありがとう"])).toBe("ありがとう");
  });
  it("passes on the added part when a final result grows", () => {
    const f = new FinalText();
    f.take(["これ"]);
    expect(f.take(["これください"])).toBe("ください");
  });
});
