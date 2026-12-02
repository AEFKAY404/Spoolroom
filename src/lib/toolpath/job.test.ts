import { describe, expect, it } from "vitest";
import { runToolpathJob } from "./job";

// 200 layers × 30 extrusions (~6,000 segments, ~110 kB).
const text = (() => {
  let s = "M83\nG1 F1800\n";
  for (let l = 1; l <= 200; l++) {
    s += `;LAYER_CHANGE\n;Z:${(l * 0.2).toFixed(1)}\nG1 Z${(l * 0.2).toFixed(1)}\n`;
    for (let i = 0; i < 30; i++) s += `G1 X${i % 2 ? 10 : 40} Y${(10 + i * 0.5).toFixed(1)} E0.5\n`;
  }
  return new TextEncoder().encode(s);
})();

/** Hands the file over in the given slice sizes (browsers' File.stream() chunks vary). */
function source(sizes: number[]) {
  let o = 0;
  let k = 0;
  return {
    size: text.byteLength,
    read: async () => {
      if (o >= text.byteLength) return null;
      const n = sizes[Math.min(k++, sizes.length - 1)];
      const v = text.subarray(o, o + n);
      o += n;
      return v;
    },
    cancel: async () => {},
  };
}

const run = (sizes: number[], extrude: number) =>
  runToolpathJob(source(sizes), { budget: { extrude, travel: extrude, chunk: 1024 } }, { onChunk: () => {}, onLayers: () => {}, onProgress: () => {}, cancelled: () => false });

describe("toolpath job", () => {
  it("a file that fits the budget is drawn whole, however the browser slices the stream", async () => {
    for (const sizes of [[4096], [text.byteLength], [3000, text.byteLength], [20_000, 90_000]]) {
      const r = await run(sizes, 7000);
      if (r.cancelled) throw new Error("cancelled");
      expect(r.summary.sampledEvery).toBe(1);
      expect(r.summary.truncatedAfterLayer).toBeNull();
    }
  });

  it("a file over budget is sampled but keeps its top layers, whatever the slicing", async () => {
    for (const sizes of [[4096], [3000, text.byteLength]]) {
      const r = await run(sizes, 2500);
      if (r.cancelled) throw new Error("cancelled");
      expect(r.summary.sampledEvery).toBeGreaterThan(1);
      expect(r.summary.truncatedAfterLayer).toBeNull();
      expect(r.summary.extrudeSegments).toBeLessThanOrEqual(2500);
    }
  });

  it("stops promptly when cancelled", async () => {
    let n = 0;
    const r = await runToolpathJob(source([1024]), { budget: { extrude: 1e6, travel: 1e6, chunk: 1024 } }, { onChunk: () => {}, onLayers: () => {}, onProgress: () => {}, cancelled: () => ++n > 3 });
    expect(r.cancelled).toBe(true);
  });
});
