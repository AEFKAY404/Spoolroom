/// <reference lib="webworker" />
/**
 * Slicing worker (docs/SLICER_ARCHITECTURE.md). Downloads the pinned engine from Spoolroom's own
 * origin, verifies every byte against the pinned SHA-256 before running it, and slices with
 * OrcaHost — the same code the Node engine tests run. Geometry and G-code only ever exist in
 * this worker's memory and in messages to the page; nothing is stored or sent anywhere.
 *
 * Experimental and local-development only (docs/SLICER_LICENSING.md).
 */
import { Sha256 } from "@/lib/hash/sha256";
import { catalogFile } from "@/lib/printers/registry/client";
import { ORCAWASM } from "@/lib/slicing/engines/orcawasm/manifest";
import { OrcaHost, verifyProfiles, type OsArtifact, type ProfileBundle } from "@/lib/slicing/engines/orcawasm/host";
import { SLICER_PROTOCOL, type SlicerIn, type SlicerOut } from "@/studio/slicing/protocol";

declare const self: DedicatedWorkerGlobalScope;

let host: OrcaHost | null = null;
let gen = 0;
const running = new Map<number, AbortController>();
const post = (m: SlicerOut, transfer: Transferable[] = []) => self.postMessage(m, transfer);
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const shaText = (t: string) => new Sha256().update(new TextEncoder().encode(t)).digestHex();

async function download(url: string, expectedBytes: number, onBytes: (n: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(url, { credentials: "same-origin", cache: "force-cache" });
  if (res.status === 404) throw Object.assign(new Error("The slicing engine isn't installed in this build of Spoolroom."), { name: "NotInstalled" });
  if (!res.ok || !res.body) throw new Error(`Couldn't download the slicing engine (HTTP ${res.status}).`);
  const out = new Uint8Array(expectedBytes);
  const reader = res.body.getReader();
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > expectedBytes) throw new Error("The slicing engine download is larger than the pinned file — refusing it.");
    out.set(value, n);
    n += value.length;
    onBytes(n);
  }
  if (n !== expectedBytes) throw new Error("The slicing engine download was incomplete.");
  return out;
}

async function init(base: string, g: number) {
  const t0 = performance.now();
  const a = ORCAWASM.artifacts;
  const total = a.js.bytes + a.wasm.bytes;
  const progress = (bytes: number) => post({ type: "progress", gen: g, id: null, progress: { phase: "download", message: "Downloading the slicing engine", fraction: bytes / total, bytes, totalBytes: total } });
  const js = await download(`${base}/${a.js.file}`, a.js.bytes, progress);
  const wasm = await download(`${base}/${a.wasm.file}`, a.wasm.bytes, (n) => progress(a.js.bytes + n));
  post({ type: "progress", gen: g, id: null, progress: { phase: "initialize", message: "Checking the engine's integrity", fraction: null } });
  const [jsHash, wasmHash] = await Promise.all([crypto.subtle.digest("SHA-256", js), crypto.subtle.digest("SHA-256", wasm)]);
  if (hex(jsHash) !== a.js.sha256 || hex(wasmHash) !== a.wasm.sha256) throw new Error("The slicing engine failed its integrity check (SHA-256 mismatch). It was not run.");
  const profRes = await fetch(`${base}/${ORCAWASM.profiles.file}`, { credentials: "same-origin", cache: "force-cache" });
  if (!profRes.ok) throw new Error(`Couldn't load the slicing profiles (HTTP ${profRes.status}).`);
  const profiles = (await profRes.json()) as ProfileBundle;
  const bad = verifyProfiles(profiles, shaText);
  if (bad) throw new Error(bad);

  post({ type: "progress", gen: g, id: null, progress: { phase: "initialize", message: "Starting the slicing engine", fraction: null } });
  // Verified bytes only: the engine's pthreads start from the same verified script (a Blob),
  // and the module is evaluated from a Blob of those bytes — nothing is re-fetched unchecked.
  const classic = new Blob([js], { type: "text/javascript" });
  const moduleUrl = URL.createObjectURL(new Blob([js, "\nexport default OneSlicerEngine;\n"], { type: "text/javascript" }));
  let artifact: OsArtifact;
  try {
    artifact = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ moduleUrl)).default as OsArtifact;
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }
  const runtime: Record<string, unknown> = { wasmBinary: wasm.buffer, mainScriptUrlOrBlob: classic, printErr: () => {}, print: () => {} };
  host = await OrcaHost.create(artifact, runtime, profiles, "browser-worker");
  // Registry printers: upstream profile files, fetched by SHA-256 and verified (client.ts).
  host.useCatalog(catalogFile);
  delete runtime.wasmBinary; // compiled; don't keep a second 29 MB copy alive
  post({ type: "ready", gen: g, capabilities: host.capabilities(), initMs: performance.now() - t0 });
}

self.onmessage = async (e: MessageEvent<SlicerIn | { type?: string }>) => {
  const m = e.data as SlicerIn;
  if (!m || typeof m !== "object" || !("gen" in m)) return; // the engine's own progress posts
  if (m.type === "init") {
    gen = m.gen;
    try {
      // A worker cached from another deployment must not drive a different engine build.
      if ((m.build && m.build !== ORCAWASM.build) || (m.protocol !== undefined && m.protocol !== SLICER_PROTOCOL)) throw new Error("Studio was updated: reload the page to use the new slicing engine.");
      await init(m.base, m.gen);
    } catch (err) {
      post({ type: "error", gen: m.gen, id: null, name: (err as Error).name || "Error", message: (err as Error).message || String(err) });
    }
    return;
  }
  if (m.gen !== gen) return;
  if (m.type === "cancel") {
    running.get(m.id)?.abort();
    return;
  }
  if (m.type === "slice") {
    if (!host) {
      post({ type: "error", gen, id: m.id, name: "NotReady", message: "The slicing engine isn't ready." });
      return;
    }
    const ac = new AbortController();
    running.set(m.id, ac);
    try {
      const result = await host.slice(m.request, { signal: ac.signal, onProgress: (p) => post({ type: "progress", gen, id: m.id, progress: p }) });
      post({ type: "result", gen, id: m.id, result }, [result.gcode.buffer]);
    } catch (err) {
      post({ type: "error", gen, id: m.id, name: (err as Error).name || "Error", message: (err as Error).message || String(err) });
    } finally {
      running.delete(m.id);
    }
  }
};
