import { describe, expect, it } from "vitest";
import { seamPoints } from "./seams";

describe("seam points", () => {
  it("are the start of each outer-wall loop", () => {
    const g = ["G1 Z0.2", "G1 X5 Y5", ";TYPE:Outer wall", "G1 X10 Y5 E0.5", "G1 X10 Y10 E0.5", ";TYPE:Inner wall", "G1 X1 Y1", "G1 X2 Y1 E0.2", "G1 Z0.4", "G0 X7 Y3", ";TYPE:Outer wall", "G1 X8 Y3 E0.1"].join("\n");
    expect([...seamPoints(g)].map((v) => +v.toFixed(2))).toEqual([5, 5, 0.2, 7, 3, 0.4]);
  });
});
