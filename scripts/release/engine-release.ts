/**
 * Release check for the slicing engine (docs/SLICER_ARCHITECTURE.md → "Release check").
 * Runs before every build (npm "prebuild"). It replaces the earlier blanket "never deploy
 * public/engines" guard with a deliberate, verifiable decision:
 *
 *  - Local builds: nothing changes; a locally fetched engine is used as is.
 *  - Vercel builds: the engine ships only when release/engine-release.json enables it for that
 *    environment (`preview` or `production`) AND every licensing/distribution artifact checks
 *    out. Otherwise the build proceeds without an engine (Studio says slicing isn't available)
 *    and any stray public/engines directory fails the build.
 *  - When it ships, the engine is fetched by pinned URL and SHA-256 (scripts/slicer/fetch-orcawasm.ts)
 *    and a marker is written; next.config.ts refuses a Vercel build with engines but no marker.
 *
 *   node --import tsx scripts/release/engine-release.ts [--check-only]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";

const root = process.cwd();
const cfg = JSON.parse(readFileSync(join(root, "release/engine-release.json"), "utf8")) as {
  engine: string; production: boolean; preview: boolean; sourceRepository: string; applicationSourceRef: "version-tag" | "commit"; applicationSourcePublished: boolean;
  engineSourceRelease: string; engineSourceArchive: string; engineSourceArchiveSha256: string; engineSourceReleasePublished: boolean;
};
const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;
const releaseTag = cfg.engineSourceRelease.replace(/^.*\/releases\/tag\//, "");
/** The published archive's checksum file (small; the archive itself is ~400 MB). */
const archiveSumsUrl = `${cfg.sourceRepository}/releases/download/${releaseTag}/${cfg.engineSourceArchive}.sha256`;
const vercelEnv = process.env.VERCEL ? process.env.VERCEL_ENV ?? "preview" : null;
const enginesDir = join(root, "public", "engines");
const marker = join(enginesDir, ".release-approved.json");
const checkOnly = process.argv.includes("--check-only");

/** Every licensing and distribution artifact needed to convey the engine. */
export function complianceProblems(target: "preview" | "production"): string[] {
  const p: string[] = [];
  const read = (f: string) => (existsSync(join(root, f)) ? readFileSync(join(root, f), "utf8") : "");
  if (!/GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3/.test(read("LICENSE"))) p.push("LICENSE must contain the AGPL-3.0 text");
  const notices = read("THIRD_PARTY_NOTICES.md");
  for (const n of ["OrcaWasm", "OrcaSlicer", "PrusaSlicer", "Open CASCADE", "CORRESPONDING_SOURCE"]) if (!notices.includes(n)) p.push(`THIRD_PARTY_NOTICES.md must mention ${n}`);
  const cs = read("docs/CORRESPONDING_SOURCE.md");
  if (!cs.includes(ORCAWASM.build) || !cs.includes("60a09e04f1990be39c8f6f35dffef1a2c9e224c4")) p.push("docs/CORRESPONDING_SOURCE.md must name the exact engine build and commit");
  // Pins for the complete source bundle: required before public (production) distribution.
  // Previews are protected (Vercel SSO, team only) and aren't public distribution.
  const lock = target === "production" ? read("scripts/slicer/SOURCES.lock") : null;
  if (lock !== null) for (const t of ["boost_1_83_0.tar.gz", "gmp-6.3.0.tar.xz", "mpfr-4.2.1.tar.xz", "CGAL-5.6.2.tar.xz", "eigen-5.0.1.tar.gz", "expat-2.5.0.tar.xz"]) {
    if (!new RegExp(`^[0-9a-f]{64}  ${t.replace(/\./g, "\\.")}$`, "m").test(lock)) p.push(`scripts/slicer/SOURCES.lock must pin ${t} (run PIN=1 scripts/slicer/corresponding-source.sh)`);
  }
  if (cfg.engine !== `orcawasm-${ORCAWASM.basePath.split("/").pop()}`) p.push("release/engine-release.json names a different engine than the manifest");
  // v2.6: Spoolroom's own build — the patch, the build script and the binaries must be in the
  // repository (and so in the public source of this version), and the binaries must be the pinned ones.
  for (const f of ["engine/orcawasm/spoolroom_model_patch.py", "engine/emscripten/proxying_fix.py", "scripts/slicer/build-engine.sh", "docs/ENGINE_CONTRACT.md"]) if (!existsSync(join(root, f))) p.push(`${f} is missing (the engine's corresponding source)`);
  for (const a of Object.values(ORCAWASM.artifacts)) {
    const path = (a as { path?: string }).path;
    if (!path) continue;
    const full = join(root, path);
    if (!existsSync(full)) p.push(`${path} is missing`);
    else if (createHash("sha256").update(readFileSync(full)).digest("hex") !== a.sha256) p.push(`${path} doesn't match its pinned SHA-256`);
  }
  if (!/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(cfg.sourceRepository)) p.push("sourceRepository must be the public https://github.com/<owner>/<repo> URL");
  if (!cfg.engineSourceRelease.startsWith(`${cfg.sourceRepository}/releases/tag/`)) p.push("engineSourceRelease must be a release of sourceRepository");
  if (target === "production" && !cfg.engineSourceReleasePublished) p.push("the corresponding-source release must be published (engineSourceReleasePublished: true) before production");
  if (target === "production" && !cfg.applicationSourcePublished) p.push("the application source must be public (applicationSourcePublished: true) before the engine is distributed")
  if (target === "production" && !/^[0-9a-f]{64}$/.test(cfg.engineSourceArchiveSha256)) p.push("release/engine-release.json must pin engineSourceArchiveSha256 (the verified corresponding-source archive)");
  if (!["version-tag", "commit"].includes(cfg.applicationSourceRef)) p.push("applicationSourceRef must be version-tag or commit");
  for (const f of ["README.txt", "orcaslicer-LICENSE.txt", "gmp-COPYING.LESSERv3.txt", "eigen-COPYING.MPL2.txt", "libjpeg-README.txt", "SHA256SUMS"]) {
    if (!existsSync(join(root, "public/licenses/engine", f))) p.push(`public/licenses/engine/${f} is missing (scripts/licenses/engine-licenses.sh)`);
  }
  return p;
}

async function reachable(url: string) {
  try {
    const r = await fetch(url, { method: "HEAD", redirect: "follow" });
    return r.ok;
  } catch {
    return false;
  }
}

async function main() {
  if (!vercelEnv && checkOnly) {
    // Two independent gates. The application gate admits an engine-free build; the engine
    // activation gate is mandatory whenever the engine is enabled and is never relaxed.
    const engineProblems = complianceProblems("production");
    if (cfg.engineSourceReleasePublished) {
      for (const [what, url] of [["source repository", cfg.sourceRepository], [`source of v${version}`, `${cfg.sourceRepository}/tree/v${version}`], ["corresponding-source release", cfg.engineSourceRelease]] as const) {
        if (!(await reachable(url))) engineProblems.push(`${what} isn't publicly reachable: ${url}`);
      }
      const sums = await fetch(archiveSumsUrl, { redirect: "follow" }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
      if (!sums.startsWith(`${cfg.engineSourceArchiveSha256}  `)) engineProblems.push(`published ${cfg.engineSourceArchive}.sha256 doesn't match the pin (${archiveSumsUrl})`);
    }
    if (cfg.production) {
      console.log(engineProblems.length ? `application deployment gate: BLOCKED — the engine is enabled, so the engine activation gate must pass:\n - ${engineProblems.join("\n - ")}` : "application deployment gate: OK (with engine)\nengine activation gate: OK — ready to distribute the engine.");
      process.exitCode = engineProblems.length ? 2 : 0;
    } else {
      console.log("application deployment gate: OK — engine-free build (production: false): no engine files are fetched or shipped, and any stray public/engines fails the Vercel build.");
      console.log(engineProblems.length ? `engine activation gate (not requested): not ready:\n - ${engineProblems.join("\n - ")}` : "engine activation gate (not requested): ready.");
      process.exitCode = 0;
    }
    return;
  }
  if (!vercelEnv) {
    console.log("engine release check: local build — using whatever `npm run engine:fetch` installed (not distributed).");
    return;
  }
  const target = vercelEnv === "production" ? "production" : "preview";
  // Each environment has its own switch: enabling production never ships the engine in previews.
  const enabled = target === "production" ? cfg.production : cfg.preview;
  if (!enabled) {
    if (existsSync(enginesDir)) throw new Error(`public/engines exists but release/engine-release.json doesn't enable the engine for ${target}.`);
    console.log(`engine release check: engine not enabled for ${target}; building without it.`);
    return;
  }
  const problems = complianceProblems(target);
  if (target === "production" && cfg.engineSourceReleasePublished && !(await reachable(cfg.engineSourceRelease))) problems.push(`the corresponding-source release isn't reachable at ${cfg.engineSourceRelease}`);
  if (target === "production" && !(await reachable(cfg.sourceRepository))) problems.push(`the source repository isn't publicly reachable at ${cfg.sourceRepository}`);
  if (target === "production" && cfg.applicationSourceRef === "version-tag" && !(await reachable(`${cfg.sourceRepository}/tree/v${version}`))) problems.push(`the public source of this version isn't reachable at ${cfg.sourceRepository}/tree/v${version} (push the v${version} tag to the public repository first)`);
  if (target === "production" && cfg.engineSourceReleasePublished) {
    const sums = await fetch(archiveSumsUrl, { redirect: "follow" }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
    if (!sums.startsWith(`${cfg.engineSourceArchiveSha256}  `)) problems.push(`the published ${cfg.engineSourceArchive}.sha256 doesn't match the pinned checksum (${archiveSumsUrl})`);
  }
  if (problems.length) throw new Error(`engine release check failed for ${target}:\n - ${problems.join("\n - ")}`);
  if (checkOnly) return console.log(`engine release check: ${target} compliant (check only).`);
  rmSync(enginesDir, { recursive: true, force: true });
  execFileSync(process.execPath, ["--import", "tsx", "scripts/slicer/fetch-orcawasm.ts"], { stdio: "inherit" });
  writeFileSync(marker, JSON.stringify({ engine: cfg.engine, target, at: new Date().toISOString(), commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null }));
  console.log(`engine release check: ${cfg.engine} fetched, verified and approved for ${target}.`);
}

main().catch((e) => {
  console.error(String(e instanceof Error ? e.message : e));
  process.exit(1);
});
