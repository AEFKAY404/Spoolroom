# Slicer engine evaluation (Phase 2A.5)

Which existing engine Spoolroom should run on the user's device when slicing arrives. Spoolroom
will not write its own slicer. This is a feasibility study: **no engine is in the app**, and
nothing below has been printed. The proofs of concept live in
[`scripts/poc/slicer/`](../scripts/poc/slicer/README.md); the engines themselves were cloned or
downloaded into a scratch directory outside the repository.

**Recommendation: OrcaWasm (OrcaSlicer 2.4.2 compiled to WebAssembly) as the primary engine,
Kiri:Moto as the fallback. Cura WASM is not recommended.** The reasons are in "Recommendation",
below the measurements.

Evaluated 2 Dec 2026 in this development container: 4 vCPUs, Node 22.23.5, Playwright Chromium.
Chromium renders with SwiftShader here, which doesn't affect slicing (CPU only) but does make
the viewer figures software-rendered.

## Phase 2B/2C update (2 Dec 2026)

OrcaWasm is now integrated, as an experiment, behind the engine-neutral contract
(docs/SLICER_ARCHITECTURE.md). Licensing is assessed separately in docs/SLICER_LICENSING.md.

**Reproduced.** All three Phase 2A proofs of concept reproduced with identical results:
- OrcaWasm 1,340.01 mm;
- Cura WASM 1,434.6 mm;
- Kiri:Moto 1,452.1 mm;
- the OrcaWasm artifact SHA-256s are unchanged.

**New findings while integrating OrcaWasm:**

1. **Real SV06 profiles apply cleanly.** OrcaWasm's `applyProfile` treats each upstream
   profile file as a sparse patch. Applying the upstream SV06 machine, process and generic
   filament files in inheritance order reproduces OrcaSlicer's own profile resolution, and the
   output carries the SV06 start and end G-code verbatim.
2. **The bridge defaults to absolute extrusion.** The SV06 start G-code uses `M83`, and the
   engine refuses the profile until `use_relative_e_distances=1`.
3. **Adaptive layer height is on in the upstream SV06 "Standard" process.** It turned the
   cube's 100 layers into 80, so Spoolroom turns it off and the chosen layer height is used.
4. **Bed temperatures depend on the plate type.** The default plate gave 35 °C.
   Spoolroom sets the plate type explicitly (Textured PEI) along with its temperature keys.
5. **Unknown keys are silently ignored, and `NaN` is accepted.** This is the same class of
   risk as Cura's ignored settings. The adapter therefore sends only mapped keys and refuses
   non-finite numbers. An engine test checks that every mapped key is echoed in the G-code
   config block.
6. **Cancellation works.** The engine's own binding runs slices on a pthread. Native
   cancellation stops a running slice, and the same session slices again afterwards.
7. **Multi-object works as declared.** Independent objects with their own 4×4 placements
   land exactly where Prepare put them, and rotation and scale are applied once. Meshes
   shared by several objects are sent once.
8. **Browser.** Through Studio's UI, in headless Chromium on the dev server:
   - the engine downloads, verifies and starts in about 30 s, almost all of it the
     29 MB download;
   - the 20 mm cube then slices in about 1 s, and later slices reuse the running engine.

Kiri:Moto remains the fallback if the AGPL-3.0 distribution question can't be resolved
(docs/SLICER_LICENSING.md §5, option D); its adapter is not built yet. Cura WASM was not
integrated: no new evidence changes its maintenance or settings-propagation problems.

## The test case

The same request for every engine, chosen to resemble a Sovol SV06:

| Setting | Value |
|---|---|
| Model | `tests/fixtures/models/cube20-binary.stl` — 20 mm cube, 12 triangles |
| Bed | 220 × 220 × 250 mm, origin front-left |
| Nozzle / filament | 0.4 mm / 1.75 mm |
| Layers | 0.2 mm, first layer 0.2 mm |
| Walls / top / bottom | 2 / 4 / 4 (Kiri and Cura kept their own wall defaults; see notes) |
| Infill | 20 %, grid |
| Material | PLA, 210 °C nozzle, 60 °C bed |
| Supports | none |

None of the engines ships an SV06 profile in the form used here: Kiri got a hand-written
device, Cura got its `creality_ender3` definition (the same 220 × 220 bed) with overrides, and
Orca got a flat config. The start G-code is a minimal placeholder: **the output is not safe to
print and was not printed.**

A second, heavier case (a 100 × 100 × 30 mm closed torus, 99,856 triangles) compares speed.

## Results

### 20 mm cube

| | Kiri:Moto 4.7.0 | Cura WASM 1.5.2 | OrcaWasm (OrcaSlicer 2.4.2) |
|---|---|---|---|
| Ran in | headless Chromium, main thread + Kiri's workers | Node (threads.js worker) | Node **and** headless Chromium (worker) |
| Wall time | 625 ms (slice 419, prepare 121, export 81) | 332 ms | Node 731 ms (load 205, slice 521); browser 1,008 ms (load 224, slice 776) |
| G-code | 371 KB, 11,968 lines | 216 KB | 201 KB |
| **Spoolroom analyzer** | | | |
| Slicer recognised | no ("unknown") | Cura ("master") | OrcaSlicer 2.4.2 |
| Filament length | 1,452.1 mm (from extrusion) | 1,434.6 mm (from extrusion; includes the Ender-3 purge line) | 1,340.0 mm (slicer metadata) |
| Mass estimate (PLA 1.24) | 4.33 g, medium confidence | 4.28 g, medium | 4.00 g, high (the slicer's own figure) |
| Print time | not read: "`; --- print time: 1811s ---`" isn't a recognised format | none: the header holds placeholders (see below) | 1,791 s |
| Layers | 100, inferred from Z (no layer comments) | 100 | 100 |
| Size | 25.2 × 25.2 × 20 mm: includes Kiri's two default first-layer outline loops | 19.6 × 19.6 × 20 mm | 19.55 × 19.55 × 20 mm |
| Nozzle / bed temperature | 210 / 60 | 210 / 60 | 210 / 60 (on the second attempt, see notes) |
| Infill reported | — | — | 20 % |
| Malformed lines | 0 | 1 | 0 |
| **Studio viewer** | | | |
| Opens and renders | yes: 9,902 extrusion + 1,319 travel segments | yes: 3,092 + 3,703 | yes: 4,430 + 579 |
| Feature colours | none ("Unlabelled extrusion"; no `;TYPE:` comments) | yes (Cura `;TYPE:`) | yes (walls, infill, adhesion) |
| Database writes | none: 0 jobs, 0 ledger rows (checked by the PoC spec) | none | none |
| Responds to settings | 20 % → 50 % infill: 1,452 → 2,334 mm | **only via derived keys** (see notes) | yes |

All three files parsed without errors and rendered in the existing Studio viewer
(`scripts/poc/slicer/view.spec.ts`), and the household's accounting stayed untouched.

### 100 k-triangle torus (99,856 triangles, 100 × 100 × 30 mm)

| | Kiri:Moto | Cura WASM | OrcaWasm |
|---|---|---|---|
| Wall time | 10.7 s (browser: slice 8.4, prepare 2.0, export 0.3) | 9.2 s (Node) | 14.8 s (Node: load 0.2, slice 14.6) |
| G-code | 13.9 MB, 414,222 lines | 11.7 MB | 6.2 MB |
| Filament (Spoolroom analyzer) | 21,673 mm (extrusion) | 21,555 mm (extrusion) | 19,530 mm (metadata) |
| Layers | 150 (inferred) | 149 (top at 29.8 mm) | 150 |
| Size (toolpath) | 99.6 × 99.6 × 30 | 99.6 × 99.6 × 29.8 | 99.5 × 99.5 × 30 |
| Spoolroom analysis + geometry pass | 743 ms | 678 ms | 303 ms |

Speeds are within a factor of 1.6 of each other and none is a blocker. Orca writes the most
compact G-code (arcs and coalesced moves), which also makes it the cheapest file to analyse
and view.

### Footprint

| | Kiri:Moto | Cura WASM | OrcaWasm |
|---|---|---|---|
| Download | engine + worker bundles ~1.6 MB gzipped each (dev build, unminified: 6.6–6.8 MB); small WASM helpers (260 KB) | 4.2 MB JS with the engine embedded | `slicer-mt.wasm` 29.0 MB (8.2 MB gzipped) + 150 KB JS |
| Memory | not measured separately | not measured | 256 MB WASM heap after the cube slice (browser) |
| Cross-origin isolation (COOP/COEP) | **not needed**: identical output with and without | n/a (Node only) | **required**: without it the browser run never finished (no error surfaced within 200 s) |
| Threads | Kiri's own worker pool | threads.js worker | Emscripten pthreads (SharedArrayBuffer) |

## Findings per engine

### OrcaWasm: OrcaSlicer 2.4.2, AGPL-3.0

- **What it is.** A standalone Emscripten build of OrcaSlicer (github.com/Hiosdra/OrcaWasm).
  - Prebuilt `slicer-mt.js` / `.wasm` are published as GitHub release assets; the evaluation
    used `wasm-v2.4.2-patch29-multithreaded`. Downloading them worked; building from source
    needs Emscripten 3.1.74 and was not attempted.
  - It implements the versioned **one-slicer-api 0.7.0**. That API covers sessions, a JSON
    capability document, profile application, a project manifest (meshes, objects, instances
    with 4×4 matrices, plates, modifier volumes), prepare/arrange, multi-plate slicing,
    G-code assets with statistics, progress, cancellation, 3MF export and OBJ/STEP/3MF → STL
    conversion.
  - The last commit was on 8 Oct 2026, with frequent patch releases.
- **Output quality for Spoolroom is the best of the three.**
  - The header carries the real print time, filament length, mass and settings.
  - Feature comments drive Studio's colours and "material by feature".
  - The analyzer recognises it at high confidence.
- **Placement is the caller's job.** Each instance takes a matrix. At (0, 0) the cube sliced
  with its skirt at X/Y −2.2 mm, outside the bed, and no error was raised. The adapter must
  validate bounds before slicing; the contract's `validateSliceRequest` does.
- **Config keys need care.**
  - The plain `bed_temperature` key had no effect: the first run printed 200 °C / 35 °C.
  - Orca reads bed temperatures per plate type, so the run needed `curr_bed_type` plus
    `textured_plate_temp*`, and also `nozzle_temperature_initial_layer`.
  - The answer is to use OrcaSlicer's own printer/filament/process profiles; its library
    includes Sovol profiles. Do not hand-write flat configs.
- **Browser.** The engine ran in a classic Web Worker on a COOP/COEP page.
  - Its output was byte-identical to the Node run, apart from the timestamp line.
  - It needs SharedArrayBuffer, so the slicing page (or an isolated iframe) must send
    `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.
    Every subresource on that page must then be CORS- or CORP-enabled.
- **Licence: AGPL-3.0.** Shipping the engine to browsers is distribution. Spoolroom would
  have to offer the exact corresponding source of the engine build it serves. The engine must
  stay a separately loaded artifact, never bundled into Spoolroom's own code. Spoolroom has no
  licence file of its own yet. This needs a deliberate decision before adoption; it is not a
  legal opinion.

### Kiri:Moto: grid-apps 4.7.0, MIT

- **What it is.** GridSpace's long-running browser slicer: FDM, CAM, SLA and laser, in
  JavaScript with small WASM helpers. The last commit was on 26 Jul 2026.
  - There is a documented Engine API (`src/kiri/run/engine.js`): `parse`, `setDevice`,
    `setProcess`, `setMode`, `move`/`scale`/`rotate`, `slice`, `prepare`, `export`.
  - The repository's own Node CLI (`src/kiri/run/cli.js`) is stale: it loads files that no
    longer exist. The PoC therefore runs the ES-module engine in headless Chromium.
- **Strengths.**
  - Permissive licence and small download.
  - No cross-origin isolation needed.
  - Fast.
  - Settings work as documented.
- **Weaknesses for Spoolroom.**
  - The G-code has no layer or feature comments, so Studio shows "Unlabelled extrusion" and
    infers layers from Z.
  - Its header (`; Generated by Kiri:Moto 4.7.0`, `; --- filament used: … mm ---`,
    `; --- print time: …s ---`) isn't recognised by Spoolroom's analyzer yet. That is a small
    adapter to add if Kiri is ever used.
  - The Engine API holds a **single widget**, so multiple objects would have to be merged
    into one mesh.
  - Its profile model (device/process JSON) is its own; OrcaSlicer profiles don't map onto it.
  - The default device emits two first-layer outline loops at 2 mm.

### Cura WASM: cura-wasm 1.5.2 with CuraEngine 4.6.1, wrapper MIT, engine AGPL-3.0

- **Unmaintained.** The last commit was on 21 Jan 2021, and npm marks the package deprecated
  ("All Cloud CNC projects have been deprecated!"). The engine is CuraEngine 4.6.1 from 2020.
- **Settings silently ignored.**
  - CuraEngine on its own does not evaluate Cura's setting formulas; the Cura front end
    normally does. Changing `infill_sparse_density` from 20 to 50 produced **byte-identical**
    G-code. Only setting `infill_line_distance` directly changed the infill.
  - The same applied to temperatures, which needed `material_print_temperature_layer_0` and
    related keys.
  - An adapter would have to reimplement Cura's setting-inheritance evaluator. That is a
    silent-failure risk Spoolroom shouldn't take.
- **Placeholder header.** The engine leaves placeholders in its header: `;TIME:6666`,
  `;Filament used: 0m` and `;MINX:2.14748e+06 … ;MAXX:-2.14748e+06`. The Cura front end
  normally rewrites these.
  - Spoolroom's analyzer took them at face value: 6,666 s, and dimensions of −4,294,960 mm.
  - **Fixed in this phase.** The analyzer now ignores CuraEngine's placeholder header and
    rejects inverted or absurd metadata bounds, falling back to the toolpath. Two regression
    tests cover this (`src/lib/gcode/gcode.test.ts`).
  - Stored analyses were already protected: submission drops dimensions outside 0–2000 mm.
- **Placement.** The engine positions the mesh's local origin at the bed centre and does not
  re-centre the bounding box: the cube, at local 0–20 mm, landed around X/Y 120. Explicit
  `mesh_position_*` would be needed.
- **Browser.** Only Node was tried. The package has a browser build, but given the above it
  wasn't pursued.

## Recommendation

1. **Primary: OrcaWasm.**
   - It produces the most complete, most analysable G-code: real metadata, feature comments,
     arcs.
   - It has a versioned, capability-reporting API that already matches Spoolroom's model:
     objects plus 4×4 instances, plates, modifiers, cancellation, progress.
   - It ran unmodified in a browser worker, and it is the engine behind profiles users
     already know.
   - Adoption conditions:
     - a licensing decision on AGPL-3.0 and a source offer for the served build;
     - an isolated COOP/COEP route or iframe for slicing;
     - hosting the 29 MB WASM as a cached static asset, fetched only when the user slices;
     - real OrcaSlicer Sovol profiles, reviewed;
     - memory checks on phones;
     - validation prints on real hardware before any output is labelled printable.
2. **Fallback: Kiri:Moto.** It is MIT-licensed, light, and needs no isolation, which makes it
   the option if AGPL or COOP/COEP turn out to be unacceptable, or for low-memory devices.
   - It needs a small analyzer adapter for its header.
   - It needs mesh merging for multiple objects.
   - It needs its own profile mapping.
   - It loses Studio's feature colouring.
3. **Not recommended: Cura WASM.** It is deprecated, uses a 2020 engine, and silently ignores
   settings without Cura's formula evaluator.

The app-side contract is engine-neutral either way: [`src/lib/slicing/contract.ts`](../src/lib/slicing/contract.ts).
- Each engine declares `SlicerCapabilities`.
- `validateSliceRequest` refuses unsupported features, out-of-bed placement, a missing
  isolation requirement, and any mesh that isn't the full-resolution import. A decimated
  display copy can never be sliced.
- `settingsHash` identifies settings without geometry.
- `slicingProviders` is empty: no engine ships in Phase 2A.

## What was not done

- **No physical print.** The G-code is experimental; the start G-code is a placeholder.
- **Builds from source.** OrcaWasm needs Emscripten 3.1.74, and the prebuilt release was used
  instead. Cura WASM's Docker build was not attempted.
- **Browser coverage.** Cura WASM was not run in a browser. Kiri was not run in Node; its CLI
  is broken upstream.
- **Hardware.** No real phone or hardware GPU; memory on phones is untested.
- **Untested capabilities.** Supports, multi-object plates and cancellation were not
  exercised; the capability claims for them come from the engines' documentation and APIs.
