import { describe, expect, it } from "vitest";
import { formatRemaining, remainingSeconds } from "./eta";

describe("analysis time remaining", () => {
  it("waits for enough signal", () => {
    expect(remainingSeconds(0.01, 5000)).toBeNull();
    expect(remainingSeconds(0.5, 1000)).toBeNull();
    expect(remainingSeconds(1, 9000)).toBeNull();
  });
  it("extrapolates from the measured rate", () => {
    // 25% in 30 s → 90 s left (e.g. a 1 GB file on a slow phone).
    expect(remainingSeconds(0.25, 30_000)).toBe(90);
    expect(remainingSeconds(0.5, 4000)).toBe(4);
  });
  it("formats plainly", () => {
    expect(formatRemaining(4)).toBe("Almost done");
    expect(formatRemaining(42)).toBe("About 40 s left");
    expect(formatRemaining(170)).toBe("About 3 min left");
  });
});
