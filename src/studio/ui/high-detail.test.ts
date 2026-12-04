import { describe, expect, it } from "vitest";
import { detailDecision } from "./high-detail";

describe("detailed rendering above the recommendation", () => {
  const big = { quality: "detailed" as const, segments: 2_054_684, threshold: 1_500_000, ready: true };
  it("renders small models in detail without asking", () => {
    expect(detailDecision({ ...big, segments: 900_000, key: "a", choice: null })).toBe("detailed");
  });
  it("asks once the file is complete, drawing lines meanwhile", () => {
    expect(detailDecision({ ...big, ready: false, key: "a", choice: null })).toBe("fast");
    expect(detailDecision({ ...big, key: "a", choice: null })).toBe("ask");
  });
  it("remembers the answer for this file only", () => {
    expect(detailDecision({ ...big, key: "a", choice: { key: "a", approved: true } })).toBe("detailed");
    expect(detailDecision({ ...big, key: "a", choice: { key: "a", approved: false } })).toBe("fast");
    // A new file or slice asks again.
    expect(detailDecision({ ...big, key: "b", choice: { key: "a", approved: true } })).toBe("ask");
  });
  it("never asks in Fast mode", () => {
    expect(detailDecision({ ...big, quality: "fast", key: "a", choice: null })).toBe("fast");
  });
});
