import { describe, expect, it } from "vitest";
import { diagnosticReport, sanitizeDetail, workerStartFailure } from "./processing";

const caps = { userAgent: "Mozilla/5.0 Test", secureContext: true, crossOriginIsolated: true, sharedArrayBuffer: true, workers: true, webgl2: true, wasm: true, cores: 8, memoryGb: 8 };

describe("diagnostic report", () => {
  it("has version, capabilities, extension, size, stage and category, and no file name or data", () => {
    const failure = { ...workerStartFailure(), detail: "Failed to load https://app.example.test/_next/static/immutable/chunks/turbopack-worker-x.js#params=%5B%22secret%22%5D for Logo plate.stl" };
    const r = diagnosticReport({ workflow: "model-import", failure, file: { name: "Logo plate.stl", size: 83784 }, capabilities: caps, version: "1.2.2", commit: "abcdef0123" });
    expect(r).toContain("app: 1.2.2 (abcdef0)");
    expect(r).toContain("category: worker-start");
    expect(r).toContain("stage: worker-start");
    expect(r).toContain("file: .stl, 83784 bytes");
    expect(r).toContain("cross-origin isolated: yes");
    expect(r).not.toMatch(/Logo plate/);
    expect(r).not.toContain("params");
    expect(r).not.toContain("secret");
  });
  it("sanitises details: file names, URL queries/fragments, long hex, length", () => {
    expect(sanitizeDetail("bad facet in My Part.stl (My Part)", "My Part.stl")).toBe("bad facet in <file> (<file>)");
    expect(sanitizeDetail("see https://x.test/a.js?token=abc#frag")).toBe("see https://x.test/a.js");
    expect(sanitizeDetail(`sha ${"ab".repeat(32)}`)).toBe("sha <hex>");
    expect(sanitizeDetail("x".repeat(1000)).length).toBeLessThanOrEqual(401);
  });
});
