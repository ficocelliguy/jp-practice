// Leitner scheduling (CURRICULUM.md §5): which box a word moves to, and when it comes back.
import { describe, expect, it } from "vitest";
import { schedule } from "../worker/src/review";
import { addDays, intervalDays } from "../worker/src/lesson";

const TODAY = "2026-12-03";
const due = (box: number) => ({ box, due: "2026-12-01" });
const notDue = (box: number) => ({ box, due: "2026-12-10" });

describe("schedule: first time seen", () => {
  it.each([
    ["confident", 4],
    ["understood", 3],
    ["helped", 2],
    ["asked", 1],
    ["failed_repeat", 1],
  ])("%s → box %i", (outcome, box) => {
    expect(schedule(null, outcome, TODAY)).toBe(box);
  });
});

describe("schedule: moving up", () => {
  it("confident on a due word at box 2+ skips a box", () => {
    expect(schedule(due(2), "confident", TODAY)).toBe(4);
  });
  it("confident on a word that isn't due yet moves up one", () => {
    expect(schedule(notDue(2), "confident", TODAY)).toBe(3);
  });
  it("confident at box 0/1 moves up one even when due", () => {
    expect(schedule(due(1), "confident", TODAY)).toBe(2);
  });
  it("a word due today counts as due", () => {
    expect(schedule({ box: 3, due: TODAY }, "confident", TODAY)).toBe(5);
  });
  it("understood moves up one", () => {
    expect(schedule(due(3), "understood", TODAY)).toBe(4);
  });
  it("never goes past box 6", () => {
    expect(schedule(due(5), "confident", TODAY)).toBe(6);
    expect(schedule(due(6), "understood", TODAY)).toBe(6);
  });
});

describe("schedule: moving down", () => {
  it.each(["corrected_simple", "avoided", "missed_hearing"])("%s drops one box", (outcome) => {
    expect(schedule(due(3), outcome, TODAY)).toBe(2);
  });
  it.each(["corrected_significant", "asked", "misunderstood"])("%s drops two boxes", (outcome) => {
    expect(schedule(due(4), outcome, TODAY)).toBe(2);
  });
  it("never drops below box 0", () => {
    expect(schedule(due(1), "asked", TODAY)).toBe(0);
  });
  it("failed_repeat resets to box 0", () => {
    expect(schedule(due(4), "failed_repeat", TODAY)).toBe(0);
  });
  it("a slip from box 6 lands at box 3, not lower", () => {
    expect(schedule(due(6), "corrected_simple", TODAY)).toBe(3);
    expect(schedule(due(6), "asked", TODAY)).toBe(3);
    expect(schedule(due(6), "failed_repeat", TODAY)).toBe(3);
  });
  it.each(["helped", "heard", "something_else"])("%s leaves the box alone", (outcome) => {
    expect(schedule(due(3), outcome, TODAY)).toBe(3);
  });
});

describe("intervalDays", () => {
  it("follows the box ladder 0, 1, 2, 4, 7, 14, 30", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((b) => intervalDays(b, false))).toEqual([0, 1, 2, 4, 7, 14, 30]);
  });
  it("halves (rounding up) for hard words", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((b) => intervalDays(b, true))).toEqual([0, 1, 1, 2, 4, 7, 15]);
  });
  it("clamps out-of-range boxes", () => {
    expect(intervalDays(-3, false)).toBe(0);
    expect(intervalDays(99, false)).toBe(30);
  });
});

describe("addDays", () => {
  it("crosses month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-01-31", 30)).toBe("2026-03-02");
  });
  it("handles leap years", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });
  it("goes backwards and zero", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays(TODAY, 0)).toBe(TODAY);
  });
});
