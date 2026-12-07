/**
 * Fetches the pinned OrcaWasm engine and upstream OrcaSlicer profiles for LOCAL DEVELOPMENT.
 *
 *   npm run engine:fetch
 *
 * Every file is checked against the SHA-256 pinned in src/lib/slicing/engines/orcawasm/manifest.ts
 * before it is written. Output goes to public/engines/ (git-ignored, excluded from Vercel builds;
 * next.config.ts refuses to build on Vercel when it exists). AGPL-3.0: see docs/SLICER_LICENSING.md
 * before distributing anything this script downloads.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const out = join(process.cwd(), "public", ORCAWASM.basePath);
mkdirSync(out, { recursive: true });

async function get(url: string): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { redirect: "follow" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      if (attempt >= 4) throw new Error(`${url}: ${(e as Error).message}`);
      await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
    }
  }
}

async function main() {
  for (const a of Object.values(ORCAWASM.artifacts)) {
    const dest = join(out, a.file);
    if (existsSync(dest) && sha(readFileSync(dest)) === a.sha256) {
      console.log(`ok (cached) ${a.file}`);
      continue;
    }
    // v2.6: Spoolroom's own engine build is kept in the repository (engine/dist/); upstream builds by URL.
    const p = (a as { path?: string }).path;
    const local = p ? join(process.cwd(), p) : null;
    const bytes = local && existsSync(local) ? new Uint8Array(readFileSync(local)) : await get(a.url);
    const h = sha(bytes);
    if (h !== a.sha256) throw new Error(`${a.file}: SHA-256 ${h} does not match the pinned ${a.sha256}`);
    writeFileSync(dest, bytes);
    console.log(`ok ${a.file} ${bytes.length} bytes`);
  }

  const p = ORCAWASM.profiles;
  const files: Record<string, { sha256: string; text: string }> = {};
  for (const [path, expected] of p.files) {
    const url = `https://raw.githubusercontent.com/SoftFever/OrcaSlicer/${p.commit}/${p.root}${path.split("/").map(encodeURIComponent).join("/")}`;
    const bytes = await get(url);
    const h = sha(bytes);
    if (h !== expected) throw new Error(`${path}: SHA-256 ${h} does not match the pinned ${expected}`);
    files[path] = { sha256: h, text: new TextDecoder().decode(bytes) };
  }
  const bundle = {
    kind: "spoolroom-orca-profiles",
    source: `https://github.com/SoftFever/OrcaSlicer/tree/${p.commit}/${p.root}`,
    commit: p.commit,
    license: "AGPL-3.0 (part of the OrcaSlicer repository)",
    files,
  };
  writeFileSync(join(out, p.file), JSON.stringify(bundle));
  console.log(`ok ${p.file} (${p.files.length} upstream files)`);
  console.log(`\nEngine ready under public${ORCAWASM.basePath} (AGPL-3.0; corresponding source: docs/CORRESPONDING_SOURCE.md).`);
}

main().catch((e) => {
  console.error(String(e instanceof Error ? e.message : e));
  process.exit(1);
});
