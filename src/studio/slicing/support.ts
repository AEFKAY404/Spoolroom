import type { DeviceBudget } from "../budget";
import { ORCAWASM } from "@/lib/slicing/engines/orcawasm/manifest";
import { ENGINE_CACHE } from "@/lib/offline";

/**
 * Can this browser run the slicing engine? Checked before anything is downloaded, so an
 * unsupported browser gets a clear message instead of an engine that never starts. Model
 * preparation, G-code viewing, analysis and accounting don't depend on any of this.
 */
export type SlicingSupport =
  | { ok: true; untested?: string }
  | { ok: false; code: "checking" | "no_wasm" | "no_worker" | "insecure" | "not_isolated" | "no_shared_memory" | "phone" | "low_memory" | "not_installed"; message: string; canReload?: boolean };

/**
 * Browsers slicing has actually been verified in (docs/RELEASE_v1.2.0.md → Browser support).
 * Anything else that passes the capability checks may slice, but is told it's untested.
 */
export const SLICING_TESTED_BROWSERS = "desktop Chrome / Edge (Chromium)";

export function checkSlicingSupport(budget: Pick<DeviceBudget, "device"> | null, env: {
  wasm: boolean; worker: boolean; secure: boolean; isolated: boolean; sharedMemory: boolean; deviceMemory?: number; chromium?: boolean; mobile?: boolean;
} = readEnv()): SlicingSupport {
  // Phones never download the engine: it needs more memory than phone browsers reliably allow.
  // Tablets (v2.9) may slice, with the same checks as a desktop, and are told it's untested.
  const tablet = budget?.device === "tablet";
  if (budget?.device === "phone" || (env.mobile && !tablet)) {
    return { ok: false, code: "phone", message: "Slicing isn't available on phones: the engine needs more memory than phone browsers reliably allow. You can still prepare models, view G-code and register prints here." };
  }
  if (!env.wasm) return { ok: false, code: "no_wasm", message: "This browser can't run WebAssembly, which the slicing engine needs." };
  if (!env.worker) return { ok: false, code: "no_worker", message: "This browser can't run the slicing engine in the background (no Web Workers)." };
  if (!env.secure) return { ok: false, code: "insecure", message: "Slicing needs a secure (HTTPS) connection." };
  if (!env.isolated) return { ok: false, code: "not_isolated", message: "Slicing needs Studio to be opened directly (not from another page). Reload Studio to enable it — models on the plate will be cleared.", canReload: true };
  if (!env.sharedMemory) return { ok: false, code: "no_shared_memory", message: "This browser doesn't provide shared memory (SharedArrayBuffer), which the slicing engine's threads need." };
  if (env.deviceMemory !== undefined && env.deviceMemory < 4) return { ok: false, code: "low_memory", message: `This device reports about ${env.deviceMemory} GB of memory; the slicing engine needs at least 4 GB.` };
  if (tablet) return { ok: true, untested: `Slicing on tablets is new and hasn't been tested on every model${env.deviceMemory === undefined ? " (this browser doesn't report its memory)" : ""}. Large or detailed plates may run out of memory: if slicing fails or stalls, cancel and slice on a computer.` };
  if (env.chromium === false) return { ok: true, untested: `Slicing hasn't been tested in this browser yet (tested: ${SLICING_TESTED_BROWSERS}). If it fails or stalls, cancel and use one of those.` };
  return { ok: true };
}

function readEnv() {
  const g = globalThis as typeof globalThis & { crossOriginIsolated?: boolean; isSecureContext?: boolean };
  const nav = (typeof navigator !== "undefined" ? navigator : {}) as Navigator & { deviceMemory?: number; userAgentData?: { brands?: { brand: string }[]; mobile?: boolean } };
  const ua = typeof nav.userAgent === "string" ? nav.userAgent : "";
  const brands = nav.userAgentData?.brands?.map((b) => b.brand) ?? [];
  return {
    wasm: typeof WebAssembly === "object",
    worker: typeof Worker === "function",
    secure: g.isSecureContext !== false,
    isolated: g.crossOriginIsolated === true,
    sharedMemory: typeof SharedArrayBuffer === "function",
    deviceMemory: typeof nav.deviceMemory === "number" ? nav.deviceMemory : undefined,
    chromium: brands.length ? brands.some((b) => /Chromium|Google Chrome|Microsoft Edge/.test(b)) : /\b(Chrome|Chromium|Edg)\//.test(ua) && !/\bFirefox\//.test(ua),
    mobile: nav.userAgentData?.mobile === true || /\b(iPhone|iPad|iPod|Android)\b/.test(ua) || (/\bMacintosh\b/.test(ua) && (nav.maxTouchPoints ?? 0) > 1),
  };
}

/** Whether this build has the engine at all (it's fetched locally for development only). */
export async function engineInstalled(base: string = ORCAWASM.basePath): Promise<boolean> {
  try {
    const r = await fetch(`${base}/${ORCAWASM.profiles.file}`, { method: "HEAD", credentials: "same-origin" });
    return r.ok;
  } catch {
    // Offline (v2.9): installed if this browser kept the engine for offline use.
    try {
      return typeof caches !== "undefined" && !!(await (await caches.open(ENGINE_CACHE)).match(`${base}/${ORCAWASM.profiles.file}`));
    } catch {
      return false;
    }
  }
}
