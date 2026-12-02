# Spoolroom Studio — viewer architecture

Studio (`/studio`) is a local-first 3D workspace. In Phase 1.5 it does one thing: **Preview**
— inspect a G-code file's toolpaths on the household's printer. Prepare (models, slicing) and
Print (printer control) are shown as unavailable modes and arrive in Phases 2 and 3. There is
no Slice button.

Measured numbers live in [VIEWER_BENCHMARKS.md](VIEWER_BENCHMARKS.md); this document is the
design.

## 1. Principles

* **Metadata-only, unchanged.** The G-code is read from the user's disk in the browser. It is
  never uploaded, never written to `localStorage`/IndexedDB/Cache Storage, and geometry only
  lives in memory (JS heap, worker, GPU) while Studio is open. Registering a print sends the
  same metadata the Analyze page always sent. E2E tests assert this with a sentinel string in
  the file and a check of every request body and every storage area.
* **G-code is untrusted text.** It is tokenised and interpreted numerically; nothing in it is
  executed, evaluated, rendered as HTML or used as a URL. Unknown commands are ignored.
* **One parse.** The accounting analysis and the geometry come from the same pass of the same
  parser, so the filament figure Studio shows is the one Analyze shows (deep-equal test).
* **No fake capability.** No placeholder slicing, no invented timings: estimates are labelled
  as estimates and the authoritative mass is the slicer's / analyzer's.
* **Free infrastructure only.** No server rendering, no new buckets, no AI services, no new
  paid dependency. One new database column + RPC (printer profiles); nothing else server-side.

## 2. Pipeline

```
File (local) ──► toolpath.worker ──────────────────────────────► main thread
                 │ stream 1 MiB slices                           │
                 │  ├─ SHA-256 (streaming)                       │ useToolpath (jobId, cancel,
                 │  ├─ GCodeAnalyzer ── accounting (unchanged)   │   watchdog, retry)
                 │  │     └─ MoveObserver ─► ToolpathBuilder     │
                 │  │                         ├─ segments → 64k chunks (transferred) ──► StudioEngine.addChunk
                 │  │                         ├─ layers (batched) ──────────────────────► setLayers
                 │  │                         └─ summary, bounds, warnings
                 │  └─ progress every 80 ms, partial flush every 250 ms
                 └─ done {analysis, summary, sha256, thumbnail}  ─► Inspector, Register
```

* **`src/lib/gcode/extrusion.ts`** — `ExtrusionEngine` gained an optional `MoveObserver`
  called with positional arguments (no per-move allocation) after each move's E delta is
  known: start/end XYZ, E (mm and volumetric-converted), feed rate, rapid flag, arc kind
  (G2/G3/G5), I/J/R, plane (G17–19), tool. G90/G91, M82/M83, G92 and M200 volumetric are
  handled by the engine that already did the accounting, so geometry can't disagree with it.
* **`src/lib/gcode/analyzer.ts`** — forwards full-line comments to the observer (not
  thumbnail payloads) and re-attaches it when the Klipper adapter swaps engines.
* **`src/lib/toolpath/builder.ts`** — `ToolpathBuilder`:
  * **Segments** — extrusions and travels; arcs are tessellated (`arc.ts`, chord error
    bounded); collinear consecutive moves with the same feature/speed/flow are merged.
  * **Features** — `;TYPE:` / `;FEATURE:` labels from PrusaSlicer, OrcaSlicer/Bambu and Cura
    map to 20 feature ids (`features.ts`); unknown labels stay "Unknown", not guessed.
  * **Layers** — slicer layer markers when present (`;LAYER_CHANGE`/`;Z:`, `;LAYER:`); else
    inferred from extrusion Z: Z-hops are ignored (no extrusion at the raised Z), steps
    under 0.03 mm are creep, a drop of > 0.5 mm starts a new object (sequential printing),
    and spiral/vase mode is detected and banded by height so a continuously rising wall does
    not become thousands of layers. Variable layer heights are preserved per layer.
  * **Start-up** — purge lines and priming before the first layer are reclassified as
    start-up, so they don't count as layer 1 and don't inflate model bounds. Bounds are
    tracked separately for model, start-up and travel; the printer check (`checkBounds`)
    reports each separately, so a purge line at X=0 isn't a "model outside the bed" error.
  * **Budgets** — see §5.
  * Output: `SegmentChunk`s of typed arrays per segment:
    `pos` Float32×6, `feature` Uint8, `speed` Uint16 (0.1 mm/s), `flow` Uint16 (E per mm ×1e5),
    `layer`/`seq`/`t0`/`t1` Float32 — **45 bytes per segment**.
* **`src/lib/toolpath/job.ts`** — the streaming pass itself (hash + analyzer + builder over
  1 MiB slices, progress every 80 ms, partial flushes backing off 250 ms → 2 s so early
  geometry appears without fragmenting a long load into hundreds of small draws). Shared by
  the worker and the Node CPU benchmark, so the benchmark measures exactly this code.
* **`src/workers/toolpath.worker.ts`** — one worker per opened file; chunk buffers are
  transferred, not copied. Every message carries a job id; anything from a superseded job is
  ignored. Cancel terminates the worker (memory returns immediately).
* **`src/studio/use-toolpath.ts`** — owns the worker: 30 s start watchdog (a worker that never
  starts becomes a retryable error), cancel, retry, error states, time-to-first-geometry.
* **Analyze ↔ Studio** — `src/studio/session.ts` holds `{file, result, spoolId}` in memory
  for a same-tab hand-off; each side *takes* it on mount, so nothing keeps the File alive
  once both pages are closed (heap-snapshot E2E test). Leaving Studio for Analyze — by the
  Back link or the browser's Back button — hands it back; leaving anywhere else drops it: Analyze → "Open in Studio" reuses the File and shows Analyze's
  result immediately while the worker builds geometry (that pass re-reads the file locally,
  because Analyze keeps no geometry; its accounting result is identical), and Studio →
  "Register print" hands its analysis back to Analyze, which adopts it without re-parsing.
  Nothing is reserved until the user confirms on Analyze. The session is cleared on submit
  and is never persisted.

## 3. Rendering

**Vanilla Three.js (0.187), not React Three Fiber.** Evaluated R3F; chose a small imperative
engine because:

* the hot paths are uniform writes and buffer appends (scrub, playback, toggles, chunk
  arrival) that should not go through React reconciliation or the React Compiler's rules;
* lifecycle needs exact control — demand rendering, context loss/restore, deterministic
  disposal on route change, Strict-Mode double mount (each engine owns its own canvas);
* the engine is reusable outside React (benchmarks, future slicer worker previews) and
  testable through a tiny debug handle;
* dependency surface: R3F (and usually drei) adds packages and a React-version coupling for
  little gain at this scope (not measured; the decision didn't hinge on bytes).

R3F remains a reasonable option for Phase 2 UI-heavy scene editing; the workspace model in
§7 is renderer-agnostic so that choice stays open.

**`src/studio/engine/`**

| Module | Role |
|---|---|
| `engine.ts` | `StudioEngine`: renderer, scene, render loop, picking, stats, context loss, dispose |
| `toolpath-renderer.ts` | Instanced toolpath geometry for both quality modes |
| `shaders.ts` | One GLSL program family: colour modes, visibility, playback, dimming |
| `build-volume.ts` | Plate, 10/50 mm grid, volume outline, axes + labels, origin, theme |
| `camera.ts` | Perspective/orthographic, OrbitControls (damped, zoom-to-cursor), presets, framing |
| `view-cube.ts` | Orientation cube rendered in a corner viewport; clickable faces |

* **Coordinates** — printer (X right, Y back, Z up) → world (X, Z, −Y). Bed origin
  (front-left or centre) comes from the printer profile.
* **Instancing** — every segment is one instance with its attributes from the chunk
  (interleaved start/end). *Fast* draws a 2-vertex line per instance; *Detailed* draws a
  12-triangle prism sized from extrusion width (volume conservation, clamped to 0.6–2× nozzle)
  and layer height, lit in the fragment shader. Both share the same instance buffers, so
  switching quality swaps one base geometry — no re-upload.
* **Chunk culling** — each chunk records its layer and sequence/time ranges; chunks the
  shader would discard entirely (outside the layer range, after the playhead) are not drawn
  at all. A single layer of a 2 M-segment file is 1–2 draws instead of ~34; inside visible
  chunks the shader still filters per segment, so the image is identical (unit-tested).
* **Everything interactive is a uniform** — colour mode (material / feature / speed / layer /
  extrusion intensity), feature visibility bitmask, layer range, dim-below, travel on/off,
  playback position (by sequence or estimated time, with partial last segment). The layer
  slider, feature toggles and playback never rebuild geometry.
* **Material colour** uses the spool's colour, raised to a minimum contrast against the
  canvas (`src/lib/color.ts`) so black filament on the dark theme is still visible; the UI
  says when this happened.
* **Demand rendering** — a frame is drawn only when something changed (camera damping,
  uniform change, new chunk, resize); idle Studio uses no GPU. Progressive redraws while
  loading are throttled to 4/s.
* **Adaptive resolution** — pixel ratio is capped by the device budget (2 desktop, 1.5
  phone), lowered in 0.25 steps (down to 0.75) while frames during interaction or playback
  average over 28 ms, and restored for one sharp frame when interaction stops.
* **Picking** — CPU-side nearest-segment search on the visible set (layer range, features)
  shows feature, layer, Z, speed, flow and sequence for the clicked point.
* **Failure modes** — no WebGL: Studio says so and still shows analysis, warnings and
  Register print. Context lost: overlay + automatic restore (re-uploads geometry). Worker
  failure: retryable error. All covered by E2E tests.

## 4. Interaction

* **Desktop** — toolbar (back, file, printer, open, colour mode, reset camera, fullscreen,
  register), left tool rail (orbit/pan/zoom, fit, top/front/side/iso, ortho, grid, volume,
  travel), viewport, collapsible inspector (print, material by feature, legend + feature
  toggles, layer detail, warnings, pick card, performance), bottom timeline (layer modes all
  / up-to / single / range; playback with speed and scrub).
* **Mobile** — one layout rendered at a time (`matchMedia`), full-screen canvas, touch orbit /
  pinch / two-finger pan, floating camera row, bottom sheet for details and layers (open, it
  scrolls as one and takes ≤ 60 % of the screen so the model stays visible), safe-area
  insets, no horizontal overflow (E2E-checked), lower budgets and pixel ratio.
* **Screen wake lock** while a file loads or a print plays back (best effort, released
  otherwise); **reduced motion** turns off camera inertia.
* **Keyboard** — controls are real buttons/radios/sliders with labels; the canvas is not the
  only way to reach any information (the inspector lists everything the 3D view encodes).

## 5. Memory and budgets

Analysis and visualisation have **separate** limits:

* Analysis streams in constant memory; the file limit stays 1 GiB.
* Geometry is held in memory: ~45 B/segment in the worker while building (transferred, so not
  duplicated), ~45 B/segment on the GPU, plus the CPU copy kept for picking and playback.
  `src/studio/budget.ts` picks a segment budget from the signals the browser exposes:

| Device (from UA / UA-CH, pointer, hover, screen — `src/studio/budget.ts`) | Extrusion segments | Detailed (prisms) |
|---|---|---|
| Desktop, ≥ 8 GB reported | 4,000,000 | 1,500,000 |
| Desktop, 4–8 GB | 2,500,000 | 800,000 |
| Desktop, < 4 GB | 1,200,000 | 300,000 |
| Desktop, memory not reported (Safari, Firefox) | 3,000,000 | 1,000,000 |
| Tablet (iPad incl. iPadOS desktop mode, Android tablet): not reported / ≥ 6 GB / 4–6 / < 4 | 1.5 M / 2 M / 1.5 M / 0.9 M | 350 k (500 k at ≥ 6 GB) |
| Phone (iPhone, Android "Mobile", touch-only small screen): not reported / ≥ 6 GB / 4–6 / < 4 | 750 k / 1.5 M / 1 M / 600 k | 200 k (300 k at ≥ 6 GB) |
| Any device with a software WebGL renderer | ≤ 1,000,000 | ≤ 150,000 |

A touchscreen alone doesn't make a device mobile (touch laptops also have a fine pointer);
memory is used only where the browser reports it. **Preview detail** (inspector →
Performance) halves (*Lower*) or doubles (*Higher*, capped at 4 M) the budget and reloads the
file. Detailed falls back to Fast automatically, with a notice, when frames stay above
50 ms at the lowest resolution.

* Over budget the builder **samples whole layers** (every n-th layer). n starts from a size
  estimate and is **raised at layer boundaries** when the measured segment rate,
  extrapolated over the bytes still to come, would overflow — so the full height stays
  represented (lower layers may be denser; the warning says from which layer). Only if that
  still overflows does it **truncate** at a layer boundary. The viewport shows a
  "Simplified preview" notice and the inspector the exact reason; accounting, statistics
  and Register print always cover the whole file. (Before 1.5E the stride was fixed up
  front and dense files lost their top layers — found by the 100/200 MB CPU benchmark.)
* Travel beyond its budget (half the extrusion budget) is dropped with a warning
  (`travel_limited`); extrusion isn't affected.
* Detailed mode beyond its budget falls back to Fast with a note.
* `?budget=` lowers the budget (tests use it to exercise sampling on small files).
* Leaving Studio disposes geometries, materials, render targets and the WebGL context, and
  terminates the worker. Replacing a file clears the previous toolpath first. E2E tests open
  a file nine times and navigate away/back/forward and check engine, worker and heap.
* No permanent caches: nothing is written to browser storage; back navigation shows an empty
  Studio.

## 5b. Diagnostics

`/studio?diag=1` or **Alt+Shift+D** (Option+Shift+D on a Mac) opens a developer panel:
WebGL renderer string and a software-rendering check (SwiftShader, llvmpipe, …), frames
drawn in the last second (0 when idle — rendering is on demand), CPU time per frame, draw
calls, segments drawn and in the visible layer range, geometry bytes, upload frames, shader
programs, quality, canvas size, the load timeline (first chunk, first frame, ready, worker
time, MB/s), sampling, and memory **only where the browser exposes it** (Chromium's JS heap
and `deviceMemory`; Safari and Firefox show "not exposed"). "Measure 120 frames" times
frames with `gl.finish()`; "Export JSON" downloads a report to the device — no file names,
paths or content, nothing transmitted. `&render=off` (with `diag=1`) parses and uploads
without drawing, for CPU benchmarks.

## 6. Printer profiles

`printers.build_volume_mm`, `nozzle_diameter_mm` and the new `bed_origin`
(`front_left | center`) come from the database; Sovol SV06 (220 × 220 × 250, 0.4 mm,
front-left) is the default, not a hard-coded assumption. Admins edit them in Settings through
`update_printer_profile` (admin-only, validated, logged). Migration
`20261203000100_printer_profiles.sql` was validated against a v1.0.1-schema database with seed
and edge-case printers (`scripts/validate-migration.sh`), and v1.0.1 runs on the migrated
schema. Constraints also reject arrays with NULL elements.

## 7. Phase 2 extension points

* **`src/studio/scene/workspace.ts`** — renderer-independent workspace model: workspace
  modes (Prepare/Preview/Print; only Preview available — the toolbar renders from this
  list), entities (`toolpath` today; `mesh` with a `Transform` for Phase 2), selection
  (additive, respects locked/hidden), and a bounded command `History` (undo/redo) with
  add/remove/transform commands. Unit-tested.
* **`src/lib/providers/slicer.ts`** — the slicing contract (placed objects, immutable
  profiles, metadata-only output). Unimplemented.
* **What Phase 2 adds** — a local STL/3MF/OBJ parser in a worker (mesh entities only reference
  an in-memory `File`), a mesh renderer beside `ToolpathRenderer` in the same scene and
  coordinate mapping, transform gizmos driving `setTransform` commands, plate arrangement,
  then a WASM slicer whose G-code output is fed straight into the existing toolpath worker.
  The camera, build volume, view cube, budgets, disposal and inspector shell are already
  shared infrastructure.

## 8. Known limitations

* Time-based playback uses feed rates only (no acceleration/jerk), so it is an estimate.
* Multi-tool files: tool changes are parsed, but toolpaths are not coloured per tool yet.
* Picking is CPU-side and linear in visible segments (fine at current budgets).
* Extrusion width in Detailed mode is derived, not measured.
* Headless benchmarks here use SwiftShader (software); GPU frame rates are not measured in
  this environment — see VIEWER_BENCHMARKS.md.
* Sampling is by whole layers, so a sampled preview shows fewer layers rather than thinner
  ones, and lower layers can be denser than upper ones when the stride was raised mid-file.
* Rendering runs on the main thread; on a very slow GPU a large file's frame can stall the
  page briefly (measured only in software rendering). A redraw backoff was tried and didn't
  help there, so it wasn't kept.
