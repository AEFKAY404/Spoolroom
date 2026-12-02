import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { apportion, planAllocation } from "./apportion";

describe("apportion", () => {
  it("splits equally with deterministic residuals", () => {
    expect(apportion(1_000_000, [1, 1, 1, 1])).toEqual([250_000, 250_000, 250_000, 250_000]);
    expect(apportion(1_000_000, [1, 1, 1])).toEqual([333_334, 333_333, 333_333]);
    expect(apportion(825_000, [1, 1, 1, 1, 1])).toEqual(Array(5).fill(165_000));
    expect(apportion(10, [0, 1, 1])).toEqual([0, 5, 5]);
  });

  it("always sums exactly, never goes negative, and is within 1 mg of the exact share", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 50_000_000 }), fc.array(fc.integer({ min: 0, max: 10_000 }), { minLength: 1, maxLength: 12 }), (amount, weights) => {
        const parts = apportion(amount, weights);
        const total = weights.reduce((a, b) => a + b, 0);
        if (total === 0) return parts.every((p) => p === 0);
        expect(parts.reduce((a, b) => a + b, 0)).toBe(amount);
        parts.forEach((p, i) => {
          expect(p).toBeGreaterThanOrEqual(0);
          expect(Math.abs(p - (amount * weights[i]) / total)).toBeLessThan(1);
          if (weights[i] === 0) expect(p).toBe(0);
        });
        return true;
      }),
    );
  });
});

describe("planAllocation", () => {
  const members = ["a", "b", "c", "d"].map((userId) => ({ userId, currentMg: 0 }));
  it("equal / custom / percentage", () => {
    expect(planAllocation("equal", 1_000_000, members, {}).targets).toEqual({ a: 250_000, b: 250_000, c: 250_000, d: 250_000 });
    expect(planAllocation("custom", 1_000_000, members, { a: 400_000, b: 300_000, c: 200_000, d: 100_000 }).unallocatedAfterMg).toBe(0);
    expect(planAllocation("custom", 1_000_000, members, { a: 900_000, b: 300_000 }).error).toMatch(/exceed/);
    expect(planAllocation("percentage", 1_000_000, members, { a: 4000, b: 3000, c: 2000, d: 1000 }).targets).toEqual({ a: 400_000, b: 300_000, c: 200_000, d: 100_000 });
    expect(planAllocation("percentage", 1_000_000, members, { a: 5000, b: 2500 }).unallocatedAfterMg).toBe(250_000);
    expect(planAllocation("percentage", 1_000_000, members, { a: 6000, b: 5000 }).error).toMatch(/100%/);
  });
});
