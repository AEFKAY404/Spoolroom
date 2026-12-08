/**
 * Solid geometry (v2.11): the Manifold kernel (Apache-2.0, WebAssembly), loaded only when a solid
 * operation first runs — never at Studio start. Manifold guarantees watertight (manifold) output
 * for every boolean, which is why connectors, joints, booleans, text and simplification share it.
 *
 * Everything runs in this browser (a worker); nothing is sent anywhere.
 */
import type { CrossSection, Manifold, ManifoldToplevel, Mesh } from "manifold-3d/manifold";

export type Kernel = ManifoldToplevel;
export type { CrossSection, Manifold, Mesh };

/** Served from this origin (public/geometry), versioned, cached for offline use by the service worker. */
export const MANIFOLD_VERSION = "3.5.5";
export const MANIFOLD_WASM_URL = `/geometry/manifold-${MANIFOLD_VERSION}.wasm`;

let kernel: Promise<Kernel> | null = null;
/** Loads the kernel once. `wasmUrl` is given in the browser; Node (tests) finds the file itself. */
export function loadKernel(wasmUrl?: string): Promise<Kernel> {
  if (!kernel) {
    kernel = import("manifold-3d/manifold").then(async (mod) => {
      const k = await mod.default(wasmUrl ? { locateFile: () => wasmUrl } : undefined);
      k.setup();
      return k;
    });
    kernel.catch(() => { kernel = null; });
  }
  return kernel;
}

/**
 * Frees WebAssembly memory: every Manifold and CrossSection made in `fn` that isn't returned must be
 * passed to `own` (or created through it), and is deleted when `fn` ends, also on error.
 */
export function scoped<T>(fn: (own: <X extends { delete(): void }>(x: X) => X) => T): T {
  const owned: { delete(): void }[] = [];
  const own = <X extends { delete(): void }>(x: X) => { owned.push(x); return x; };
  try {
    return fn(own);
  } finally {
    for (const o of owned) { try { o.delete(); } catch { /* already freed */ } }
  }
}
