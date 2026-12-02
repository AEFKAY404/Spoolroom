/// <reference lib="webworker" />
import { GcodeAnalyzer } from "@/lib/gcode/analyzer";
import { compactThumbnail } from "@/lib/gcode/thumbnail";
import { Sha256 } from "@/lib/hash/sha256";

/**
 * Analyses a G-code File entirely on the device. The file is streamed once: each chunk
 * feeds the SHA-256 hash and the parser, so memory stays bounded regardless of size.
 * Nothing is sent anywhere. The caller can cancel at any time (message or terminate()).
 */
export type WorkerOut =
  | { type: "progress"; fraction: number; bytes: number }
  | { type: "done"; analysis: ReturnType<GcodeAnalyzer["finish"]>; sha256: string; bytes: number; ms: number; thumbnail: { mime: string; base64: string } | null }
  | { type: "cancelled" }
  | { type: "error"; message: string };

let cancelled = false;
const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<{ type?: "cancel"; file?: File }>) => {
  if (e.data.type === "cancel") {
    cancelled = true;
    return;
  }
  const file = e.data.file;
  if (!file) return;
  cancelled = false;
  const t0 = performance.now();
  try {
    const analyzer = new GcodeAnalyzer();
    const hash = new Sha256();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const reader = file.stream().getReader();
    let read = 0;
    let lastPost = 0;
    for (;;) {
      if (cancelled) {
        await reader.cancel();
        post({ type: "cancelled" });
        return;
      }
      const { value, done } = await reader.read();
      if (done) break;
      hash.update(value);
      analyzer.push(decoder.decode(value, { stream: true }));
      read += value.byteLength;
      const now = performance.now();
      if (now - lastPost > 80) {
        lastPost = now;
        post({ type: "progress", fraction: Math.min(1, read / Math.max(file.size, 1)), bytes: read });
      }
    }
    analyzer.push(decoder.decode());
    const analysis = analyzer.finish();
    const thumbnail = analysis.thumbnail ? await compactThumbnail(analysis.thumbnail).catch(() => null) : null;
    // The full-size embedded image never leaves the worker.
    delete analysis.thumbnail;
    post({ type: "done", analysis, sha256: hash.digestHex(), bytes: read, ms: performance.now() - t0, thumbnail });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : "Could not read the file." });
  }
};
