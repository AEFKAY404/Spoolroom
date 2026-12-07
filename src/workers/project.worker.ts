/// <reference lib="webworker" />
import { packProject, unpackProject, type PackInput } from "@/lib/project/format";

/**
 * Project files off the main thread (v2.5): packing copies geometry and computes CRCs; unpacking
 * validates every entry. Input is untrusted on unpack; errors come back as messages.
 */
type In = { id: number; op: "pack"; input: PackInput } | { id: number; op: "unpack"; bytes: Uint8Array };
const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data;
  try {
    if (m.op === "pack") {
      const out = packProject(m.input);
      post({ id: m.id, ok: true, result: out }, [out.buffer]);
    } else {
      const r = unpackProject(m.bytes);
      post({ id: m.id, ok: true, result: r }, [...[...r.geometry.values()].map((g) => g.buffer), ...[...r.gcode.values()].map((g) => g.buffer), ...[...r.paint.values()].map((g) => g.buffer)]);
    }
  } catch (err) {
    post({ id: m.id, ok: false, error: err instanceof RangeError ? "Not enough memory on this device for this project." : (err as Error).message });
  }
};
