// The Soniox and Vosk recognizers' pure parts: building text from Soniox tokens, and Vosk's pick rule.
import { describe, expect, it } from "vitest";
import { SonioxTokens } from "../app/src/soniox";
import { joinJapanese, meanConf, pickVosk } from "../app/src/vosk";

describe("SonioxTokens", () => {
  it("keeps final tokens and replaces non-final ones each response", () => {
    const t = new SonioxTokens();
    t.update([{ text: "すみ", is_final: false }]);
    expect(t.partial).toBe("すみ");
    t.update([{ text: "すみません", is_final: true, language: "ja" }, { text: "水", is_final: false }]);
    expect(t.pending).toBe("すみません");
    expect(t.partial).toBe("水");
    t.update([{ text: "水を", is_final: false }]);
    expect(t.pending + t.partial).toBe("すみません水を");
  });

  it("drops the <end> and <fin> markers and reports an endpoint", () => {
    const t = new SonioxTokens();
    expect(t.update([{ text: "はい", is_final: true, language: "ja" }])).toBe(false);
    expect(t.update([{ text: "<fin>", is_final: true }, { text: "<end>", is_final: true }])).toBe(true);
    expect(t.takeFinal().text).toBe("はい");
  });

  it("passes final text on once", () => {
    const t = new SonioxTokens();
    t.update([{ text: "はい", is_final: true, language: "ja" }]);
    expect(t.takeFinal().text).toBe("はい");
    t.update([{ text: "、元気", is_final: true, language: "ja" }]);
    expect(t.takeFinal().text).toBe("、元気");
    expect(t.takeFinal()).toEqual({ text: "", langs: {} });
  });

  it("counts letters per language, ignoring spaces and punctuation", () => {
    const t = new SonioxTokens();
    t.update([
      { text: "How", is_final: true, language: "en" },
      { text: " do", is_final: true, language: "en" },
      { text: " I", is_final: true, language: "en" },
      { text: " say", is_final: true, language: "en" },
      { text: " 水", is_final: true, language: "ja" },
      { text: "?", is_final: true, language: "en" },
    ]);
    expect(t.takeFinal()).toEqual({ text: "How do I say 水?", langs: { en: 9, ja: 1 } });
  });
});

describe("Vosk", () => {
  it("joins Japanese words but keeps spaces next to Latin text", () => {
    expect(joinJapanese("水 を ください")).toBe("水をください");
    expect(joinJapanese("コーヒー ください 、 ok")).toBe("コーヒーください、 ok");
  });

  it("averages word confidence", () => {
    expect(meanConf([{ conf: 1 }, { conf: 0.5 }])).toBe(0.75);
    expect(meanConf([])).toBe(0);
    expect(meanConf(undefined)).toBe(0);
  });

  it("keeps the more confident result, with a margin favouring Japanese", () => {
    expect(pickVosk({ text: "はい", conf: 0.8 }, { text: "hi", conf: 0.85 })).toEqual({ lang: "ja", text: "はい" });
    expect(pickVosk({ text: "はい", conf: 0.5 }, { text: "where is the station", conf: 0.9 })).toEqual({
      lang: "en",
      text: "where is the station",
    });
  });

  it("flips the margin when the app expects English", () => {
    expect(pickVosk({ text: "はい", conf: 0.8 }, { text: "hi", conf: 0.75 }, true)).toEqual({ lang: "en", text: "hi" });
  });

  it("uses whichever model heard words", () => {
    expect(pickVosk({ text: "", conf: 0 }, { text: "yes", conf: 0.4 })).toEqual({ lang: "en", text: "yes" });
    expect(pickVosk({ text: "はい", conf: 0.4 }, null)).toEqual({ lang: "ja", text: "はい" });
    expect(pickVosk({ text: " ", conf: 0 }, { text: "", conf: 0 })).toBeNull();
    expect(pickVosk(null, null)).toBeNull();
  });
});
