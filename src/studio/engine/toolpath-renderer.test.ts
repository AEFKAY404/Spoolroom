import { describe, expect, it } from "vitest";
import { analyzeWithToolpath } from "@/lib/toolpath";
import { ToolpathRenderer } from "./toolpath-renderer";

// 20 layers × 30 segments, 64 segments per chunk → ~10 chunks, each covering ~2 layers.
const text = (() => {
  let s = "M83\nG1 F1800\n";
  for (let l = 1; l <= 20; l++) {
    s += `;LAYER_CHANGE\n;Z:${(l * 0.2).toFixed(1)}\nG1 Z${(l * 0.2).toFixed(1)}\n`;
    for (let i = 0; i < 30; i++) s += `G1 X${i % 2 ? 10 : 40} Y${10 + i} E0.5\n`;
  }
  return s;
})();

describe("ToolpathRenderer chunk culling", () => {
  const { chunks } = analyzeWithToolpath(text, { extrude: 1e6, travel: 1e6, chunk: 64 });
  const r = new ToolpathRenderer();
  for (const c of chunks) r.add(c);
  const visibleSegments = () => [...r.group.children[0].children].filter((o) => o.visible).length;
  const extrudeChunks = chunks.filter((c) => c.kind === "extrude");

  it("skips whole chunks outside the layer range but never one the shader would draw from", () => {
    expect(extrudeChunks.length).toBeGreaterThan(5);
    r.setCull({ layerMin: 0, layerMax: 1e9, playMode: 0, play: 0 });
    expect(visibleSegments()).toBe(extrudeChunks.length);
    for (let layer = 0; layer < 20; layer++) {
      r.setCull({ layerMin: layer, layerMax: layer, playMode: 0, play: 0 });
      const needed = extrudeChunks.filter((c) => Array.from(c.layer.slice(0, c.count)).some((l) => Math.abs(l - layer) <= 0.5)).length;
      expect(visibleSegments()).toBe(needed); // exactly the chunks holding that layer
      expect(needed).toBeLessThanOrEqual(2);
    }
  });

  it("playback by sequence hides chunks that start after the playhead", () => {
    r.setCull({ layerMin: 0, layerMax: 1e9, playMode: 1, play: 100 });
    const needed = extrudeChunks.filter((c) => c.seq[0] <= 100).length;
    expect(visibleSegments()).toBe(needed);
    expect(r.drawCalls).toBe(needed);
  });

  it("quality switches keep culling", () => {
    r.setCull({ layerMin: 3, layerMax: 3, playMode: 0, play: 0 });
    const before = visibleSegments();
    r.setQuality("detailed");
    expect(visibleSegments()).toBe(before);
    r.setQuality("fast");
    expect(visibleSegments()).toBe(before);
    r.dispose();
  });
});
