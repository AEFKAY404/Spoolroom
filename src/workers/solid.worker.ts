/// <reference lib="webworker" />
import { readFont } from "@/lib/solid/fonts";
import { piece, type Piece } from "@/lib/mesh/edit";
import { SolidError, inv3, mapSoup, toSolid, toSoup } from "@/lib/solid/bridge";
import { cutWithConnectors, layoutConnectors, planeFrame } from "@/lib/solid/connectors";
import { MANIFOLD_WASM_URL, loadKernel, type Kernel, type Manifold } from "@/lib/solid/kernel";
import { booleanOp, simplifySolid } from "@/lib/solid/ops";
import { checkText, placedText, textSection, textSolid, TEXT_FONTS } from "@/lib/solid/text";
import type { SolidIn, SolidInput } from "@/studio/prepare/solid-protocol";

/**
 * Solid geometry off the main thread (v2.11): Manifold (WebAssembly) loads on the first job. The
 * worker keeps the last few objects' solids (keyed by geometry and transform), so moving a
 * connector re-runs only the boolean. Everything stays in this browser.
 */
const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const piecesBuffers = (ps: (Piece | null)[]): Transferable[] => ps.flatMap((p) => (p ? [p.positions.buffer, p.hull.buffer] : []));

/** Metric (rotation·scale applied) or world (also translated) solids, by object key and frame. */
const cache = new Map<string, Manifold>();
const geometry = new Map<string, Float32Array>();
function solidOf(k: Kernel, o: SolidInput, world: boolean): Manifold {
  if (o.positions) geometry.set(o.key, o.positions);
  const p = geometry.get(o.key);
  if (!p) throw new SolidError("failed", "The object's geometry isn't loaded.");
  const id = `${o.key}|${o.lin.map((x) => x.toFixed(6)).join(",")}|${world ? o.t.map((x) => x.toFixed(4)).join(",") : ""}`;
  let m = cache.get(id);
  if (!m) {
    m = toSolid(k, mapSoup(p, o.lin, world ? o.t : [0, 0, 0]));
    cache.set(id, m);
    // Keep a few: a cut and its preview, a boolean's objects.
    while (cache.size > 6) {
      const [first] = cache.keys();
      cache.get(first)!.delete();
      cache.delete(first);
    }
    while (geometry.size > 6) geometry.delete(geometry.keys().next().value!);
  }
  return m;
}

self.onmessage = async (e: MessageEvent<SolidIn>) => {
  const m = e.data;
  try {
    const k = await loadKernel(MANIFOLD_WASM_URL);
    if (m.op === "check") {
      try { solidOf(k, m.obj, false); post({ type: "done", jobId: m.jobId, result: { solid: true } }); }
      catch (err) { post({ type: "done", jobId: m.jobId, result: { solid: false, message: err instanceof Error ? err.message : String(err) } }); }
      return;
    }
    if (m.op === "layout") {
      const s = solidOf(k, m.obj, false);
      post({ type: "done", jobId: m.jobId, result: layoutConnectors(k, s, planeFrame(m.normal, m.d), m.count, m.spec) });
      return;
    }
    if (m.op === "connect") {
      const s = solidOf(k, m.obj, false);
      const r = cutWithConnectors(k, s, planeFrame(m.normal, m.d), m.specs);
      try {
        // Back to the object's mesh coordinates (its rotation and scale are applied again later).
        const back = inv3(m.obj.lin);
        const below = m.preview ? null : piece(mapSoup(toSoup(r.below), back));
        const above = m.preview ? null : piece(mapSoup(toSoup(r.above), back));
        const dowels = m.preview ? [] : r.dowels.map((d) => piece(toSoup(d)));
        post({ type: "done", jobId: m.jobId, result: { below, above, dowels, report: r.report } }, piecesBuffers([below, above, ...dowels]));
      } finally {
        for (const x of [r.below, r.above, ...r.dowels]) x.delete();
      }
      return;
    }
    if (m.op === "boolean") {
      const a = solidOf(k, m.primary, true);
      const tools = m.tools.map((t) => solidOf(k, t, true));
      const { result, stats } = booleanOp(k, m.op2, a, tools);
      try {
        const p = piece(toSoup(result));
        post({ type: "done", jobId: m.jobId, result: { piece: p, stats, check: null } }, piecesBuffers([p]));
      } finally { result.delete(); }
      return;
    }
    if (m.op === "text") {
      const font = await readFont(TEXT_FONTS.find((f) => f.id === m.def.font)?.file ?? TEXT_FONTS[0].file);
      const cs = textSection(k, font, m.def);
      if (!cs) throw new SolidError("empty", "Type some text with letters the font has (Latin characters).");
      try {
        const check = checkText(cs, m.def, m.lineWidth, m.layerHeight);
        let out: Manifold;
        if (m.def.mode === "standalone" || !m.target) out = textSolid(k, cs, m.def.thickness);
        else {
          const target = solidOf(k, m.target, true);
          const placed = placedText(k, cs, m.def, m.point, m.normal, m.tangent);
          try {
            out = booleanOp(k, m.def.mode === "emboss" ? "union" : "difference", target, [placed]).result;
          } finally { placed.delete(); }
        }
        try {
          const p = piece(toSoup(out));
          post({ type: "done", jobId: m.jobId, result: { piece: p, stats: null, check } }, piecesBuffers([p]));
        } finally { out.delete(); }
      } finally { cs.delete(); }
      return;
    }
    if (m.op === "simplify") {
      const s = solidOf(k, m.obj, false);
      const { result, stats } = simplifySolid(s, m.tolerance);
      try {
        const p = piece(mapSoup(toSoup(result), inv3(m.obj.lin)));
        post({ type: "done", jobId: m.jobId, result: { piece: p, stats } }, piecesBuffers([p]));
      } finally { result.delete(); }
    }
  } catch (err) {
    post({ type: "error", jobId: m.jobId, kind: err instanceof SolidError ? err.kind : undefined, message: err instanceof RangeError ? "Not enough memory on this device for this operation." : err instanceof Error ? err.message : String(err) });
  }
};
