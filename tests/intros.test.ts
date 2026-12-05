// First-time intro cards: every kind of session has one, including any new kind of content.
import { describe, expect, it } from "vitest";
import { INTROS, introKind } from "../app/src/intros";
import { SCENES } from "../worker/src/lesson";
import type { LessonPlan } from "../app/src/lesson";

const plan = (kind: "scene" | "workshop" = "scene") => ({ kind }) as LessonPlan;

describe("intros", () => {
  it("maps each session to its kind", () => {
    expect(introKind(plan("workshop"), undefined)).toBe("workshop");
    expect(introKind(plan(), { type: "scene" })).toBe("scene");
    expect(introKind(plan(), { type: "chat" })).toBe("chat");
    expect(introKind(plan(), { type: "free" })).toBe("free");
    expect(introKind(plan(), { type: "free", real: true })).toBe("real");
  });

  it("every kind has a title and instructions", () => {
    for (const [kind, i] of Object.entries(INTROS)) {
      expect(i.title, kind).toBeTruthy();
      expect(i.lines.length, kind).toBeGreaterThan(0);
    }
  });

  // A new scenario type needs its own first-time card: add it to app/src/intros.ts, then here.
  it("knows every scenario type in the curriculum", () => {
    expect([...new Set(SCENES.map((s) => s.type))].sort()).toEqual(["chat", "free", "scene"]);
  });
});
