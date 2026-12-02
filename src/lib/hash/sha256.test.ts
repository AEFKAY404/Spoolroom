import { createHash, randomBytes } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Sha256 } from "./sha256";

const node = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

describe("streaming SHA-256", () => {
  it("matches known vectors", () => {
    expect(new Sha256().digestHex()).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(new Sha256().update(new TextEncoder().encode("abc")).digestHex()).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("matches node:crypto for any input split into any chunks", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 3000 }), fc.array(fc.integer({ min: 1, max: 200 }), { maxLength: 30 }), (data, cuts) => {
        const h = new Sha256();
        let i = 0;
        for (const c of cuts) {
          h.update(data.subarray(i, i + c));
          i += c;
        }
        h.update(data.subarray(i));
        expect(h.digestHex()).toBe(node(data));
      }),
      { numRuns: 300 },
    );
  });

  it("hashes 64 MB in a few seconds", () => {
    const chunk = randomBytes(1 << 20);
    const h = new Sha256();
    const ref = createHash("sha256");
    const t0 = performance.now();
    for (let i = 0; i < 64; i++) {
      h.update(chunk);
      ref.update(chunk);
    }
    const hex = h.digestHex();
    const ms = performance.now() - t0;
    expect(hex).toBe(ref.digest("hex"));
    expect(ms).toBeLessThan(8000);
    console.info(`sha256 throughput: ${(64 / (ms / 1000)).toFixed(0)} MB/s`);
  });
});
