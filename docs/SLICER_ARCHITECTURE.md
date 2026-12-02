# Local slicing: architecture (Phase 2B/2C)

Studio can now take a prepared plate to G-code **on the user's device**:

```
Import → Prepare → Configure → Slice → Preview → Download G-code → Register print
```

It is a real slicer, OrcaSlicer 2.4.2 compiled to WebAssembly (OrcaWasm). It is
**experimental and local-development only**:

- the engine is AGPL-3.0 and its distribution is not approved (docs/SLICER_LICENSING.md);
- nothing it produces has been printed yet (docs/PRINTER_VALIDATION.md).

## Overview

```
Prepare (PrepareStore: full-resolution assets + placements)
   │  buildSliceRequest() — visible objects, asset.positions (never the preview), 4×4 placement
   ▼
useSlicing (src/studio/slicing/use-slicing.tsx) — settings, validation, readiness, results
   │  SlicingClient (client.ts) — lazy engine, watchdogs, cancel, retry, stale-message guard
   ▼  postMessage (protocol.ts)
slicer.worker.ts — fetch same-origin engine → SHA-256 verify → OrcaHost
   │  OrcaHost (src/lib/slicing/engines/orcawasm/host.ts) — the same code the Node tests run
   │    fresh one-slicer-api session per slice:
   │      upstream SV06 machine → process → filament profile chain (verified, pinned)
   │      + Spoolroom settings → native keys (mapping.ts)
   │      setObjects(one STL per distinct asset, one instance per object, row-major matrix)
   │      slice({signal, onProgress}) on an engine pthread → G-code asset + statistics
   ▼  G-code bytes (transferred, in memory)
validateGeneratedGcode() → File (memory) → existing Preview (toolpath worker + analyzer)
   │
   ▼  explicit "Register planned/completed print" → existing Analyze flow → accounting RPCs
```

## The engine-neutral contract

`src/lib/slicing/contract.ts` (version 2):

- **`SlicerCapabilities`.** What an adapter declares, measured rather than assumed:
  - engine identity, build and licence;
  - runtime needs (cross-origin isolation, threads, download size, initial memory);
  - multi-object and transform support;
  - **which settings it maps, and which enum values it accepts**;
  - G-code flavour and metadata quality;
  - cancellation and progress support.
- **`SliceRequest`.** The printer profile, the full `PrintSettings`, and the objects. Each
  object carries its asset id, its full `positions`, its triangle count, and its local→plate
  matrix.
- **`validateSliceRequest`.** Runs before any engine:
  - the mesh is the full import (its triangle count matches the asset's analysis);
  - placements are finite and inside the plate, not below it, not too tall, not floating;
  - the settings validate against the printer and the engine's capabilities;
  - the browser is isolated if the engine needs it.
- **`SlicingProvider`.** `init`, `slice` (with `signal` and `onProgress`) and `dispose`.
  `settingsHash` identifies printer + settings + engine build without geometry.

The UI never calls OrcaWasm APIs. `src/lib/slicing/engines/orcawasm/` is the only place that
knows about them, so a second adapter (Kiri:Moto, if the licensing decision requires it) would
plug in beside it.

## OrcaWasm adapter

- **Pinned artifacts.** `manifest.ts` records:
  - the release URLs, SHA-256 and sizes of `slicer-mt.js` / `slicer-mt.wasm`;
  - the OrcaSlicer commit and the SHA-256 of each upstream profile file used.

  `npm run engine:fetch` (`scripts/slicer/fetch-orcawasm.ts`) downloads and verifies them
  into the git-ignored `public/engines/orcawasm/2.4.2-patch29/`.
- **Verified at runtime too.** The worker fetches the files from Spoolroom's own origin and
  checks SHA-256 again (`crypto.subtle`) **before** evaluating anything.
  - The engine module is evaluated from a Blob of the verified bytes.
  - The engine's pthreads start from a Blob of the same verified script.
  - Nothing is loaded from third-party URLs at runtime.
- **Profiles.** The upstream SV06 machine and process files and the generic filament files
  are applied in inheritance order (base first). OrcaWasm treats each one as a sparse patch,
  which reproduces OrcaSlicer's inheritance without re-implementing it. Spoolroom's settings
  are applied last as `orca.native-json`.
- **Engine corrections,** each found by testing:
  - `use_relative_e_distances=1`: the SV06 start G-code uses `M83`; without this the engine
    refuses the profile.
  - `adaptive_layer_height=0`: it is on in the upstream process, and the cube otherwise came
    out with 80 layers instead of 100.
  - Bed temperatures go through `curr_bed_type="Textured PEI Plate"` and that plate's keys:
    Orca's default plate silently used 35 °C.
- **Only known keys, only finite numbers.**
  - OrcaWasm **silently ignores unknown keys** and **accepts `NaN`**; both were observed.
  - So the adapter sends a fixed set of keys only.
  - It refuses non-finite numbers.
  - An engine test checks that every key it sends is echoed back in the generated G-code's
    config block.
- **Plate.**
  - One binary STL per *distinct* asset: duplicates share geometry.
  - One object and one instance per plate object, with the placement converted to the
    manifest's row-major matrix.
  - No re-centring, merging or arranging: transforms are applied by the engine exactly once.
- **Cancellation.** The binding runs the slice on an engine pthread and calls the engine's
  native cancel when the `AbortSignal` fires; the session stays usable (tested). If the
  engine doesn't stop within 5 s, the client terminates the worker and starts a fresh one on
  the next slice.

## Loading only when needed

- **Not loaded at start-up.** Studio, Preview, Analyze and the rest of the app never load the
  engine.
- **When it loads.** It is fetched the first time the user presses **Slice plate** or
  **Prepare the slicing engine now**. That is about 29.2 MB, cached by the browser after the
  first time.
- **What the user sees.**
  - download progress (bytes);
  - an "integrity check" and "starting" stage;
  - the engine's own stage names during slicing;
  - a determinate bar only when the engine reports a percentage.
- **Watchdogs** (`client.ts`). The client gives up when:
  - downloading stalls for 30 s;
  - start-up takes more than 4 min in total;
  - a slice reports no progress for 3 min.

  It then terminates the worker and offers **Retry**.
- **Stale messages.** Every message carries the worker generation and slice id. Replies from
  a terminated worker or an earlier slice are dropped. The engine's own internal
  `postMessage`s are ignored.

## Cross-origin isolation

The engine's threads need `SharedArrayBuffer`, which browsers only provide to cross-origin
isolated documents. `next.config.ts` scopes the headers:

| Path | Headers |
|---|---|
| `/studio`, `/studio/*` | `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp` |
| `/_next/static/*`, `/engines/*` | `Cross-Origin-Embedder-Policy: require-corp`, `Cross-Origin-Resource-Policy: same-origin` |
| everything else | unchanged |

- **Static files.** The second row is needed because a dedicated worker created by an
  isolated page needs a compatible COEP on its script. It is harmless for every other page.
- **Compatibility checked:**
  - Supabase API requests (CORS) and auth;
  - avatars, which are same-origin (`/api/avatars`);
  - G-code thumbnails, which are data URIs;
  - self-hosted fonts;
  - the existing toolpath and mesh workers.

  These were checked in the E2E suite and the isolation smoke test.
- **Not affected:**
  - auth callbacks live outside `/studio`;
  - no page embeds cross-origin iframes;
  - Spoolroom has no CSP to loosen, and nothing was loosened.
- **Navigation.** Headers only apply to a document load, so the Studio entries in the
  sidebar, bottom bar and print pages are plain `<a>` links (full document navigation).
  - Leaving Studio is a normal client-side navigation; the isolated document keeps working
    for the rest of the app.
  - The Analyze → Studio hand-off stays a client-side navigation because it carries an
    in-memory `File`. Such a Studio isn't isolated: viewing works, and slicing offers
    **Reload Studio**.
- **Unsupported browsers are detected before any download** (`support.ts`):
  - no WebAssembly, workers or secure context;
  - not isolated, or no `SharedArrayBuffer`;
  - a phone, or a device reporting < 4 GB of memory;
  - the engine not installed in this build.

  Each case gets a specific message. In none of them does the engine start and hang.

## Results, preview and accounting

- **In memory only.** The G-code arrives as bytes (transferred, not copied) and is wrapped in
  an in-memory `File`.
- **Validated** (`gcode-validate.ts`; see below).
- **Opened in the existing Preview.** It goes through the same toolpath worker and analyzer
  as any opened file. The preview is the generated G-code, not a rendering of the mesh.
- **Result panel.** Shows:
  - Spoolroom's estimate: weight on the chosen spool, your balance before and after, time,
    layers;
  - the engine's own figures, labelled "for comparison only";
  - the validation checks;
  - the engine build and settings hash.
- **Outdated results.** The panel detects them: a signature covers every visible object's
  asset, placement and visibility, plus the settings and printer. Download and registration
  are disabled until the plate is sliced again.
- **Comparison.** Consecutive slices are compared from lightweight summaries (numbers and
  settings, no G-code): up to 8 per Studio session.
- **Accounting.** **Slicing never reserves, queues or ledgers anything.**
  - **Register planned print** and **Register completed print** hand the in-memory file to
    the existing Analyze registration (`studioSession`, status pre-selected).
  - That is the only path to the transactional accounting RPCs. E2E tests check the household
    books before and after slicing, cancelling and re-slicing (unchanged), and after explicit
    registration (+1 job, +1 reservation).
- **Download** uses an object URL that is revoked after the click. Nothing is uploaded.

## Generated G-code validation

`validateGeneratedGcode(text, printer, settings)` makes one pass and returns checks that pass,
warn or fail. Any fail blocks download and registration.

| Check | Fails when |
|---|---|
| Homing | no `G28`, or extrusion before it |
| Heating | extrusion before waiting for the nozzle (`M109`) |
| Bed | (warn) no `M190` |
| Extrusion mode | not relative (`M83`), which the SV06 start G-code expects |
| Temperature limits | above 300 °C nozzle / 100 °C bed |
| Temperatures vs settings | (warn) first-layer temperatures differ from the settings |
| Printed lines in volume | an extrusion after the start G-code is outside 220 × 220 × 250 |
| All moves in reach | any move (start-up and parking included) leaves the bed area |
| Layers go up | a layer marker lower than the previous one |
| Single extruder | `T1+` (fail), `M600` (warn) |
| No firmware-changing commands | `M500/M501/M502`, `M303`, `M112`, `M997`, `M999`, `M302`, `M211`, `M206`, `M851`, `M92` |
| Only reviewed commands | (warn) any command outside the SV06 profile's set |
| Heaters off at the end | (warn) heaters not off after the last extrusion |
| Extrudes filament | nothing extruded |

**It is a plausibility check, not a safety guarantee,** and the UI says so.

## Memory

| Item | Where | Size (measured: docs/SLICER_BENCHMARKS.md) |
|---|---|---|
| Model geometry | Prepare assets (main thread) | 36 B per triangle, kept by Prepare |
| Copy sent to the engine | structured clone into the worker | 36 B per triangle, during a slice |
| Engine STL blob | worker, then copied into the WASM heap | 50 B per triangle, during a slice |
| WASM heap | worker | starts at 256 MB, grows as needed (max 4 GB). An Emscripten heap never shrinks: re-slicing reuses it. |
| Engine pthread pool | worker | `hardwareConcurrency + 4` threads started with the engine |
| Generated G-code | worker → main (transferred) → `File` | only the latest result is kept; the previous `File` is dropped when a new slice replaces it |
| Preview geometry | existing toolpath budget | unchanged by slicing |

- **Leaving Studio** terminates the worker; the lifecycle E2E test checks that no `File`,
  `Blob` or `Worker` remains in the heap.
- **Phones** are refused before download. The engine's 256 MB starting heap, its threads and
  a large model don't fit what mobile browsers reliably allow. Prepare, Preview, analysis and
  registration still work on phones.

## Privacy

Unchanged guarantees, extended to slicing:

- no model, mesh, prepared geometry, G-code, toolpath or intermediate file is uploaded or
  stored (PostgreSQL, Storage, IndexedDB, localStorage, Cache Storage);
- the slicing E2E test checks every request body for G-code and model content, and that the
  engine files come only from Spoolroom's origin.

The only things stored locally are print-settings preferences and user presets, in
`localStorage` (`spoolroom.slicing.v1`). They hold settings only: no geometry, and no spool
data. They are cleaned and validated when read back.

## Release check

Whether a deployment serves the engine is decided by a committed file,
`release/engine-release.json` (`production`, `preview`), and enforced at build time:

1. `prebuild` runs `scripts/release/engine-release.ts`.
   - Locally it does nothing.
   - On Vercel, if the deployment's environment isn't enabled, it fails the build when any
     engine file is present.
   - If the environment is enabled, it first checks compliance:
     - the AGPL `LICENSE` and the engine notices;
     - `docs/CORRESPONDING_SOURCE.md` names this exact build;
     - for production, all source-tarball pins in `scripts/slicer/SOURCES.lock`, and a
       published, reachable source release.
   - It then fetches and verifies the engine (`scripts/slicer/fetch-orcawasm.ts`) and writes
     `public/engines/.release-approved.json`.
2. `next.config.ts` refuses to build on Vercel with `public/engines` present but no approval
   marker. That keeps the earlier unconditional guard, now tied to the release decision.
3. `npm run release:check` reports production readiness locally (exit 2 when not ready).

Hosting, as verified on a preview deployment on 2 Dec 2026:
- **Serving:** the engine is a static file from the deployment's own origin under a versioned
  path (`/engines/orcawasm/<build>/`), `Content-Type: application/wasm`, Brotli-compressed by
  the edge (29 MB → about 8 MB over the wire, about 0.5–0.7 s).
- **Headers:** `Cache-Control: public, max-age=31536000, immutable`, plus COEP and CORP.
  `/studio` is served with COOP and COEP.
- **Integrity:** the browser verifies every SHA-256 before instantiating.
- **Download only on demand:** pages other than Studio's slicing never request the engine.

## Files

| Path | Role |
|---|---|
| `src/lib/slicing/contract.ts` | engine-neutral contract (v2) |
| `src/lib/slicing/settings/{schema,presets,validate}.ts` | settings schema, printer/material/quality presets, validation |
| `src/lib/slicing/engines/orcawasm/{manifest,mapping,host}.ts` | pinned artifacts, native mapping, engine host |
| `src/lib/slicing/gcode-validate.ts` | generated G-code checks |
| `src/lib/slicing/compare.ts` | slice summaries and comparison |
| `src/workers/slicer.worker.ts` | engine worker |
| `src/studio/slicing/{client,protocol,support,plate,use-slicing}.ts(x)` | client, browser support, request building, UI |
| `scripts/slicer/fetch-orcawasm.ts` | local engine fetch (development only) |
| `tests/engine/*.test.ts` | real-engine configuration-effect and pipeline tests (`npm run test:engine`) |
| `tests/e2e/slicing.spec.ts` | real-engine browser flow, cancellation |
