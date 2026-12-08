import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { ORCAWASM } from "./src/lib/slicing/engines/orcawasm/manifest";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
/** The exact commit this build is made from: shown on /open-source so users can get its source. */
const commit = (() => {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
})();

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// The slicing engine (AGPL-3.0) may only reach a Vercel deployment through the release check
// (scripts/release/engine-release.ts, run as "prebuild"), which verifies the licensing and
// corresponding-source artifacts and writes an approval marker. Anything else is refused.
if (process.env.VERCEL && existsSync(new URL("./public/engines", import.meta.url)) && !existsSync(new URL("./public/engines/.release-approved.json", import.meta.url))) {
  throw new Error("public/engines/ is present without the engine release check's approval (scripts/release/engine-release.ts).");
}

// Whether this build ships the slicing engine at all. Without it, Studio never creates the
// engine client, never probes for it, and shows slicing as unavailable. SPOOLROOM_SLICING=off
// forces an engine-free build locally (the engine files must then also be absent from public/).
const engineShipped = process.env.SPOOLROOM_SLICING !== "off" && existsSync(new URL(`./public${ORCAWASM.basePath}/${ORCAWASM.artifacts.wasm.file}`, import.meta.url));
if (process.env.SPOOLROOM_SLICING === "off" && existsSync(new URL("./public/engines", import.meta.url))) {
  throw new Error("SPOOLROOM_SLICING=off but public/engines/ exists: an engine-free build must not contain the engine files.");
}

// The printer catalog (docs/PRINTER_REGISTRY.md): a build that ships the engine must ship the
// catalog index the app is pinned to, or the public slicer's printer selector couldn't load.
const catalogPin = /sha256": "([0-9a-f]{64})"/.exec(readFileSync(new URL("./src/lib/printers/registry/pinned.ts", import.meta.url), "utf8"))?.[1];
if (process.env.VERCEL && /"development": true/.test(readFileSync(new URL("./src/lib/printers/registry/pinned.ts", import.meta.url), "utf8"))) {
  throw new Error("The printer catalog was published from an incomplete harness run (--dev-progress): not for deployment.");
}
if (process.env.VERCEL && engineShipped && !(catalogPin && existsSync(new URL(`./public/profiles/orca-2.4.2/f/${catalogPin}.json`, import.meta.url)))) {
  throw new Error("The pinned printer catalog index is missing from public/profiles/ (npm run profiles:build).");
}

/**
 * Cross-origin isolation for Studio only (docs/SLICER_ARCHITECTURE.md): the slicing engine needs
 * SharedArrayBuffer. COOP/COEP apply to the /studio document; the same-origin scripts and engine
 * files it loads (including worker scripts, which need their own COEP to be created from an
 * isolated document) carry COEP + CORP. No other page changes.
 */
const isolationHeaders = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
];
const isolatedSubresourceHeaders = [
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // Every Spoolroom page is per-user and session-bound, so we render
  // dynamically rather than opting into Cache Components.
  poweredByHeader: false,
  // Shown in Studio diagnostics reports (not secret).
  env: { NEXT_PUBLIC_APP_VERSION: version, NEXT_PUBLIC_COMMIT_SHA: commit, NEXT_PUBLIC_SLICING_ENGINE: engineShipped ? "available" : "unavailable" },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/studio", headers: isolationHeaders },
      // The public tools (src/lib/public-routes.ts) run the same Studio, workers and engine.
      { source: "/", headers: isolationHeaders },
      { source: "/analyze", headers: isolationHeaders },
      { source: "/slice", headers: isolationHeaders },
      { source: "/studio/:path*", headers: isolationHeaders },
      { source: "/_next/static/:path*", headers: isolatedSubresourceHeaders },
      { source: "/engines/:path*", headers: [...isolatedSubresourceHeaders, { key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/engines/:path*.wasm", headers: [{ key: "Content-Type", value: "application/wasm" }] },
      // Content-addressed printer profile files (the name is the SHA-256 of the bytes).
      { source: "/profiles/:path*", headers: [...isolatedSubresourceHeaders, { key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/open-source", headers: [{ key: "Cache-Control", value: "public, max-age=300" }] },
      // v2.9 offline support: the service worker is always revalidated, so updates reach everyone.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }, { key: "Content-Type", value: "text/javascript; charset=utf-8" }] },
    ];
  },
};

/**
 * Design prototypes (src/app/lab/**, files named `page.dev.tsx`) are pages only on the
 * development server: a production build has no such route and ships none of their code.
 */
export default function config(phase: string): NextConfig {
  return phase === PHASE_DEVELOPMENT_SERVER ? { ...nextConfig, pageExtensions: ["dev.tsx", "tsx", "ts", "jsx", "js"] } : nextConfig;
}
