/*
 * Spoolroom service worker (v2.9): the public tools (/, /slice, /analyze, /learn, /learn/awards) work offline.
 *
 *  - Public tool pages: network first (always the current version when online); the last copy
 *    is kept, with its own headers (COOP/COEP), and served when the network is unreachable.
 *  - /_next/static: content-hashed build files, cache first; kept per build, older builds' files
 *    are removed when a new build takes over.
 *  - /profiles: content-addressed printer profile files, cache first, kept across builds.
 *  - /mascot: the guide's artwork (versioned paths), cache first, kept once shown.
 *  - /awards: Learn's award artwork (versioned paths: thumbnails, views, models), cache first,
 *    kept once shown; its manifest network first.
 *  - /geometry, /fonts: the solid-geometry kernel and the text tool's fonts (versioned file
 *    names), cache first, kept once used.
 *  - /engines: the slicing engine, served from the cache only if the person made slicing available
 *    offline (the page stores it; this worker never downloads it on its own).
 *  - Everything else (API, sign-in, household pages, other sites) is never touched or stored.
 *
 * Nothing here is ever uploaded: it only keeps copies of Spoolroom's own public files.
 */
const VERSION = new URL(self.location.href).searchParams.get("v") || "dev";
const SHELL = `sr-shell-${VERSION}`;
const STATIC = `sr-static-${VERSION}`;
const PROFILES = "sr-profiles";
const MASCOT = "sr-mascot";
const ENGINE_PREFIX = "sr-engine-";
const AWARDS = "sr-awards";
const PUBLIC_PAGES = new Set(["/", "/slice", "/analyze", "/learn", "/learn/awards"]);

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if ((k.startsWith("sr-shell-") && k !== SHELL) || (k.startsWith("sr-static-") && k !== STATIC)) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

function offlinePage() {
  const html = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Spoolroom — offline</title>"
    + "<body style='font:15px system-ui;background:#0b0b0a;color:#f3f2ee;display:grid;place-items:center;height:100vh;margin:0'><div style='max-width:28rem;padding:1.5rem'>"
    + "<h1 style='font-size:18px'>You're offline</h1><p>This page hasn't been opened on this device while online yet. Open Spoolroom once with a connection, then it works offline too.</p></div>";
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" } });
}

async function page(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    // Only complete, successful pages are kept (never a redirect to sign-in or an error page).
    if (res.ok && res.type === "basic" && !res.redirected) await cache.put(new URL(req.url).pathname, res.clone());
    return res;
  } catch {
    return (await cache.match(new URL(req.url).pathname)) || offlinePage();
  }
}

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === "basic") await cache.put(req, res.clone());
  return res;
}

async function networkFirst(req, name) {
  const cache = await caches.open(name);
  try {
    const res = await fetch(req);
    if (res.ok && res.type === "basic") await cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw e;
  }
}

// A worker's bootstrap URL lists the chunks it loads (`#params=[[…chunks], …]`): keep them all, so
// the worker also starts offline (its own imports don't always pass through this worker).
async function keepWorkerChunks(url) {
  try {
    const params = JSON.parse(decodeURIComponent(url.hash.replace(/^#params=/, "")));
    const chunks = Array.isArray(params?.[0]) ? params[0] : [];
    const cache = await caches.open(STATIC);
    for (const c of chunks.slice(0, 200)) {
      if (typeof c !== "string" || !c.startsWith("/_next/static/") || (await cache.match(c))) continue;
      const res = await fetch(c, { credentials: "same-origin" });
      if (res.ok) await cache.put(c, res);
    }
  } catch { /* not a list: nothing to keep */ }
}

async function engine(req) {
  for (const k of await caches.keys()) {
    if (!k.startsWith(ENGINE_PREFIX)) continue;
    const hit = await (await caches.open(k)).match(req, { ignoreSearch: true });
    if (hit) return hit;
  }
  return fetch(req);
}

// The page asks for the public tools to be kept now (when the person makes Studio available
// offline): the first visit was loaded before this worker took over.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "keep-pages") return;
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    for (const p of ["/slice", "/"]) {
      try {
        const res = await fetch(p, { credentials: "same-origin" });
        if (res.ok && !res.redirected) await cache.put(p, res);
      } catch { /* offline: kept from earlier, if at all */ }
    }
    // Build files the page loaded before this worker took over (only this build's static files).
    const statics = await caches.open(STATIC);
    for (const u of Array.isArray(event.data.files) ? event.data.files.slice(0, 2000) : []) {
      try {
        const url = new URL(u, self.location.origin);
        if (url.origin !== self.location.origin || !url.pathname.startsWith("/_next/static/") || (await statics.match(url.pathname))) continue;
        const res = await fetch(url.pathname, { credentials: "same-origin" });
        if (res.ok) await statics.put(url.pathname, res);
      } catch { /* skipped */ }
    }
    event.source?.postMessage({ type: "kept-pages" });
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    if (PUBLIC_PAGES.has(url.pathname) && !url.search) event.respondWith(page(req));
    return;
  }
  // React Server Component payloads and data requests stay on the network.
  if (url.searchParams.has("_rsc") || req.headers.get("RSC")) return;
  // Any build path (Vercel serves them under /_next/static/immutable/chunks/).
  if (url.pathname.startsWith("/_next/static/") && /\/turbopack-worker-[^/]+\.js$/.test(url.pathname)) {
    // Every worker shares this bootstrap and reads its own chunk list from its URL fragment. A
    // stored response carries the URL it was first stored under, which would start every later
    // worker as the first one: answer with a fresh response, so each keeps its own URL.
    event.waitUntil(keepWorkerChunks(url));
    event.respondWith(cacheFirst(req, STATIC).then(async (r) => new Response(await r.blob(), { status: r.status, statusText: r.statusText, headers: r.headers })));
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) event.respondWith(cacheFirst(req, STATIC));
  else if (url.pathname.startsWith("/profiles/")) event.respondWith(cacheFirst(req, PROFILES));
  else if (url.pathname.startsWith("/geometry/") || url.pathname.startsWith("/fonts/")) event.respondWith(cacheFirst(req, "sr-tools"));
  else if (url.pathname.startsWith("/mascot/")) event.respondWith(url.pathname.endsWith(".json") ? networkFirst(req, MASCOT) : cacheFirst(req, MASCOT));
  else if (url.pathname.startsWith("/awards/")) event.respondWith(url.pathname.endsWith(".json") ? networkFirst(req, AWARDS) : cacheFirst(req, AWARDS));
  else if (url.pathname.startsWith("/engines/")) event.respondWith(engine(req));
});
