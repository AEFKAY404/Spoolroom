import { describe, expect, it } from "vitest";
import { modeFor, thumbsFor } from "./timeline";

describe("layer rail thumbs", () => {
  it("derives the mode from the two thumbs and back", () => {
    expect(modeFor(0, 9, 9).mode).toBe("all");
    expect(modeFor(0, 4, 9)).toMatchObject({ mode: "upto", sel: 4 });
    expect(modeFor(4, 4, 9)).toMatchObject({ mode: "single", sel: 4 });
    expect(modeFor(2, 6, 9)).toMatchObject({ mode: "range", range: [2, 6] });
    for (const [lo, hi] of [[0, 9], [0, 4], [4, 4], [2, 6]] as const) {
      const m = modeFor(lo, hi, 9);
      expect(thumbsFor(m.mode, m.sel, m.range, 9)).toEqual([lo, hi]);
    }
  });
});
