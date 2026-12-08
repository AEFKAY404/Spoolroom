/**
 * Offline use of the public tools (v2.9, public/sw.js). The service worker keeps the public pages,
 * the build's own files and printer profiles as they are used; the slicing engine (about 29 MB)
 * is kept only when the person asks for it ("Available offline"). Nothing is uploaded: these are
 * copies of Spoolroom's own public files, in this browser's storage.
 */
import { ORCAWASM } from "@/lib/slicing/engines/orcawasm/manifest";

export const ENGINE_CACHE = `sr-engine-${ORCAWASM.build.replace(/[^A-Za-z0-9.+_-]/g, "_")}`;
const engineFiles = () => [ORCAWASM.artifacts.wasm.file, ORCAWASM.artifacts.js.file, ORCAWASM.profiles.file].map((f) => `${ORCAWASM.basePath}/${f}`);

const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "caches" in window && window.isSecureContext;

/** Registers the service worker once per page load (production builds only). */
export function registerOffline(version: string) {
  if (!supported() || process.env.NODE_ENV !== "production") return;
  navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(version || "dev")}`, { scope: "/" }).catch(() => { /* offline use just isn't available */ });
}

export type OfflineState = { supported: false } | { supported: true; engine: boolean; bytes: number | null };

export async function offlineState(): Promise<OfflineState> {
  if (!supported()) return { supported: false };
  const cache = await caches.open(ENGINE_CACHE);
  const have = await Promise.all(engineFiles().map((u) => cache.match(u)));
  let bytes: number | null = null;
  try { bytes = (await navigator.storage?.estimate?.())?.usage ?? null; } catch { /* unknown */ }
  return { supported: true, engine: have.every(Boolean), bytes };
}

/**
 * Keeps the engine in this browser for offline slicing; older engine builds are removed. Asks the
 * browser to keep the storage (it may still decline).
 */
export async function keepEngineOffline(onProgress?: (done: number, total: number) => void) {
  if (!supported()) throw new Error("This browser can't keep Spoolroom for offline use.");
  // The service worker must control this page, so the scripts loaded next are kept too.
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 10_000))]);
  if (!reg?.active) throw new Error("Offline use isn't ready in this browser yet: reload the page and try again.");
  if (!navigator.serviceWorker.controller) {
    await new Promise<void>((r) => { navigator.serviceWorker.addEventListener("controllerchange", () => r(), { once: true }); setTimeout(r, 5000); });
  }
  await new Promise<void>((r) => {
    const on = (e: MessageEvent) => { if (e.data?.type === "kept-pages") { navigator.serviceWorker.removeEventListener("message", on); r(); } };
    navigator.serviceWorker.addEventListener("message", on);
    const files = performance.getEntriesByType("resource").map((e) => e.name).filter((u) => u.startsWith(`${location.origin}/_next/static/`));
    reg.active!.postMessage({ type: "keep-pages", files });
    setTimeout(r, 15_000);
  });
  const files = engineFiles();
  const cache = await caches.open(ENGINE_CACHE);
  let done = 0;
  for (const url of files) {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw new Error(`Couldn't download ${url.split("/").pop()} (${res.status}).`);
    await cache.put(url, res);
    onProgress?.(++done, files.length);
  }
  for (const k of await caches.keys()) if (k.startsWith("sr-engine-") && k !== ENGINE_CACHE) await caches.delete(k);
  try { await navigator.storage?.persist?.(); } catch { /* best effort */ }
}

export async function dropEngineOffline() {
  if (supported()) await caches.delete(ENGINE_CACHE);
}
