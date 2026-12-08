/**
 * v2.9 offline: starts each of Studio's background workers once, so their scripts (and the files
 * they import) are fetched while online and kept by the service worker (public/sw.js). Each worker
 * is stopped after loading; nothing is computed.
 */
export async function warmWorkers(ms = 3000) {
  const ws = [
    new Worker(new URL("../workers/gcode.worker.ts", import.meta.url), { type: "module" }),
    new Worker(new URL("../workers/toolpath.worker.ts", import.meta.url), { type: "module" }),
    new Worker(new URL("../workers/project.worker.ts", import.meta.url), { type: "module" }),
    new Worker(new URL("../workers/geometry.worker.ts", import.meta.url), { type: "module" }),
    new Worker(new URL("../workers/mesh.worker.ts", import.meta.url), { type: "module" }),
  ];
  await new Promise((r) => setTimeout(r, ms));
  for (const w of ws) w.terminate();
}
