# Slicing engine licensing assessment (Phase 2B.1)

**Status: decided, 2 Dec 2026. Option A: Spoolroom is licensed AGPL-3.0-or-later, and
OrcaWasm stays the primary engine.** The engine is distributed only by a build that passes
the release check (`scripts/release/engine-release.ts`). The check requires the complete
corresponding source to be published first (docs/CORRESPONDING_SOURCE.md). The licence texts
are in `LICENSE`; per-component notices are in `THIRD_PARTY_NOTICES.md`.

The assessment below is kept as it was written before the decision.

This is an engineering assessment to support that decision. It is not legal advice. Where the
answer depends on legal interpretation, it says so and lists the options, rather than picking
the convenient one.

Facts checked on 2 Dec 2026.

## 1. What would be distributed

The OrcaWasm engine is pinned in `src/lib/slicing/engines/orcawasm/manifest.ts`:

- `slicer-mt.js` (150 KB) and `slicer-mt.wasm` (29.0 MB), from the OrcaWasm release
  `wasm-v2.4.2-patch29-multithreaded`.
- That release was built by OrcaWasm's CI from the repository at the release tag, using
  OrcaSlicer **v2.4.2** (commit `8500fcdccaa10b5099ac20d252af3a7c560046f1`).

The Sovol SV06 and generic filament profiles are taken from the same OrcaSlicer commit:
- `resources/profiles/Sovol/…` and `resources/profiles/OrcaFilamentLibrary/…`.
- That includes the SV06 start and end G-code.

Under the current development setup, **neither the engine nor these profile files are in
Spoolroom's git repository.** `npm run engine:fetch` downloads them, by pinned URL and
SHA-256, into the git-ignored `public/engines/`. A guard in `next.config.ts` refuses to build on
Vercel if that directory exists. `.vercelignore` excludes it too.

## 2. Licences involved

| Component | Licence | Notes |
|---|---|---|
| OrcaSlicer 2.4.2 (libslic3r, PrusaSlicer/Slic3r lineage) | **AGPL-3.0** | `LICENSE.txt` at the tag. Bulk of the engine. |
| OrcaWasm (bridge, patches, build scripts) | **AGPL-3.0** | `LICENSE`, `NOTICE.md`. States that the corresponding source of its modified build is the repository. |
| OrcaSlicer vendor/filament profiles (JSON, start/end G-code) | AGPL-3.0, being part of the OrcaSlicer repository | No separate licence in `resources/profiles`. Profile values are largely factual settings; the G-code scripts are small but are copied verbatim. |
| one-slicer-api glue (`oneslicer-emscripten-glue.js`, linked into `slicer-mt.js`) | Apache-2.0 | Compatible with (A)GPLv3. |
| oneTBB 2021.13.2 | Apache-2.0 | Compatible with (A)GPLv3. |
| OCCT 7.8.1 | LGPL-2.1 with Open CASCADE exception | Static linking is permitted by the exception. |
| libnoise | LGPL-2.1 | |
| GMP 6.3.0 / MPFR 4.2.1 | LGPL-3.0 (GMP dual LGPL-3/GPL-2) | |
| CGAL 5.6.2 | GPL-3.0+ for some packages, LGPL-3 for others | Combined into an AGPL-3 work, which is allowed under GPLv3 §13 / AGPLv3 §13. |
| Boost 1.83.0 | BSL-1.0 | Permissive. |
| Eigen 5.0.1 | MPL-2.0 | File-level copyleft; compatible. |
| nlohmann/json 3.11.3, expat 2.5.0, cereal 1.3.2, NLopt 2.7.1 | MIT / MIT / BSD-3 / MIT (with LGPL parts) | |
| zlib, libpng, libjpeg (Emscripten ports) | zlib / libpng / IJG | Permissive. |
| Emscripten 3.1.74 runtime code | MIT / UIUC | Permissive. |

The dependency list and versions come from OrcaWasm's `NOTICE.md` and its CI workflow
(`.github/workflows/build-wasm.yml`) at the release tag. The whole artifact is therefore
distributable only under **AGPL-3.0**.

**Spoolroom itself:**
- The repository is **private** and has **no licence file** (by default, all rights reserved).
- Its runtime dependencies are MIT, ISC (lucide) and SIL OFL (Geist font). All are
  compatible with AGPL-3.0 if you ever chose to license Spoolroom under it.

**Kiri:Moto (fallback):**
- grid-apps is **MIT** (`license.md`, © Stewart Allen).
- The libraries it bundles (three.js, Clipper, earcut, manifold, JSZip, …) are permissive.
- Distributing it requires only preserving the notices.

## 3. What AGPL-3.0 requires if Spoolroom serves OrcaWasm

Serving the engine to browsers is **conveying object code** (§6). In this case the engine
itself runs on the user's device, so the network-interaction clause (§13) matters less than
§6. Spoolroom would have to:

1. **Provide the Corresponding Source** of exactly the build it serves. Under §6(d), this is
   access from the same place at no charge, available for as long as the object code is
   offered. It means:
   - the OrcaWasm repository at the release tag;
   - OrcaSlicer v2.4.2 source;
   - the dependency sources at the pinned versions in §2 (they are not "System Libraries");
   - the scripts used to build them (OrcaWasm's CI workflow and `build-local-wsl.sh`, with
     Emscripten 3.1.74).
   - In practice: mirror the tagged OrcaWasm repository and the dependency tarballs, or
     confirm that upstream links remain available. Relying on someone else's hosting is
     permitted only while it stays available.
2. **Provide the profile files** that are served, and their source (the OrcaSlicer commit).
3. **Keep notices.** Keep copyright and licence notices intact. Show "Appropriate Legal
   Notices" in the UI where the engine is used: licence name, no warranty, where to get the
   source.
4. **Pass on the same freedoms.** Impose no additional restrictions on recipients of the
   engine (§10), and impose no terms that conflict with the licence.
5. **License any modifications under AGPL-3.0, and publish their source.** Spoolroom does
   not modify the engine today. Its adapter only calls the published API.
6. **LGPL relinking (GMP, MPFR, libnoise, OCCT).** The relinking requirement is met by
   providing full source and build scripts, which item 1 already covers.

## 4. Does the integration create a combined work with Spoolroom's code?

This is the central question, and it cannot be settled by engineering choices alone.

- **The worker that loads the engine** (`src/workers/slicer.worker.ts`) runs the engine in
  the same address space and calls its functions directly. It passes configuration objects
  and geometry buffers through the engine's API. By the FSF's published interpretation, code
  that is linked and shares data structures in one process forms a single work. **This
  adapter should be treated as part of the combined work.**
- **The rest of Spoolroom** (the page, Prepare, accounting) talks to that worker only through
  `postMessage` with Spoolroom's own engine-neutral protocol. The FSF FAQ treats pipes,
  sockets and similar mechanisms as communication between separate programs **unless** the
  exchange is intimate enough to be one program. Spoolroom's messages are generic: a mesh,
  a placement and settings, sent to and from a provider. The FSF also names the exchange of
  complex internal data structures as a sign of a combined work. Whether this boundary holds
  is a legal judgement.
- **Packaging doesn't settle it.** Web Workers, separate bundles, dynamic import and separate
  routes do **not** automatically avoid the AGPL. They are technical boundaries; a court or
  the copyright holders could still view the result as one work.
- **Profile data** (start/end G-code text) is served alongside the engine and must be treated
  as AGPL-licensed material in any case.

## 5. Compliant distribution architectures

| Option | What it means | Obligations / trade-offs |
|---|---|---|
| **A. License Spoolroom under AGPL-3.0** | Publish Spoolroom's source (frontend and server code) under AGPL-3.0 and offer it, plus the engine's Corresponding Source, from the app. | Cleanest legally: no combined-work question. Changes your licensing model and makes the code public. Supabase/Vercel config and secrets stay private; they are not source. |
| **B. Separate AGPL engine package plus a generic protocol** | Publish the worker adapter, engine host and profile bundle as a separate AGPL-3.0 package with full source. Spoolroom (proprietary) loads it as a separate program and talks to it only through a documented, generic slicing protocol. | Keeps Spoolroom proprietary **if** the separate-program reading holds (§4). Needs a source offer for the engine package and legal review of the boundary. Highest legal uncertainty of the options. |
| **C. User-supplied engine** | Spoolroom distributes no engine. The user downloads OrcaWasm from its own releases and points Spoolroom at it, or Spoolroom fetches it from the OrcaWasm release URL at the user's request. | Spoolroom isn't conveying the engine. Worse UX. A same-origin URL is still needed for workers under COEP, which means proxying, which may itself be conveying. Needs review. |
| **D. Kiri:Moto as the production engine** | MIT-licensed: notices only. | No source-offer obligation. Weaker G-code for Spoolroom: no feature/layer comments, a single object per engine call (docs/SLICER_ENGINE_EVALUATION.md). Requires its own adapter and profile mapping, not built in this phase. |

**Recommendation for your decision:** choose **A** if you are willing to publish Spoolroom
under AGPL-3.0. Otherwise choose **D**, or get legal advice before **B**. Do not deploy
OrcaWasm under any option until then.

## 6. Corresponding source and build instructions that would have to be offered (options A–C)

- **OrcaWasm**
  - `https://github.com/Hiosdra/OrcaWasm` at tag `wasm-v2.4.2-patch29-multithreaded`.
  - The `patches/` directory and `bridge/` code.
  - `.github/workflows/build-wasm.yml` and `scripts/build-local-wsl.sh`.
- **OrcaSlicer**: `https://github.com/SoftFever/OrcaSlicer` at `v2.4.2`
  (`8500fcdccaa10b5099ac20d252af3a7c560046f1`).
- **Dependency source archives** at the versions in §2. The URLs are in the OrcaWasm workflow.
- **Toolchain**: Emscripten SDK 3.1.74, plus `CMake`, `Ninja`, `m4` and `texinfo` (as the
  workflow lists).
- **Spoolroom's profile build step** (`scripts/slicer/fetch-orcawasm.mjs`), which says
  exactly which upstream files were used and how they are applied (§2).
- **Spoolroom's adapter** (`src/workers/slicer.worker.ts`, `src/lib/slicing/engines/orcawasm/`)
  under option A or B.

## 7. Current state (development only)

- The engine and profiles are fetched locally by a developer, verified by SHA-256 and git-ignored.
- They are never committed, never built on Vercel, and never deployed.
- The UI labels slicing as **Experimental**. The settings panel shows the engine's name,
  version and licence, with links to its source.
- No production database or deployment was touched.
