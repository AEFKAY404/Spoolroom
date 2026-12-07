# Slicing benchmarks (Phase 2C)

Measured on 2 Dec 2026 in the development container: 4 vCPUs, 15 GB RAM, Node 22.23.5, and
Playwright Chromium (headless, SwiftShader).
- **Engine:** OrcaSlicer 2.4.2 via OrcaWasm `wasm-v2.4.2-patch29-multithreaded`.
- **Profile:** SV06 Standard, PLA, unless noted.
- **Not measured:** real phones, Safari, Firefox, and a hardware-GPU desktop (see "Not
  measured" below).

## A. Engine in Node (CPU and memory)

```bash
node --import tsx scripts/bench/slice.ts      # one process per case
```

The benchmark runs `OrcaHost`, the same code the browser worker runs. Each case starts a fresh
process, initialises the engine, slices once, analyses the G-code with Spoolroom's analyzer and
runs the G-code validator.

| Case | Triangles | Engine start | **Slice** | G-code | Layers | Filament (Spoolroom = engine) | Print time | RSS after start → peak |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 20 mm cube, Standard | 12 | 0.70 s | **0.70 s** | 0.3 MB | 100 | 1.46 m | 26 min | 404 → 650 MB |
| 20 mm cube, Fine (0.12 mm) | 12 | 0.69 s | **0.85 s** | 0.4 MB | 166 | 1.46 m | 40 min | 387 → 656 MB |
| Overhang tee, normal supports | 24 | 0.60 s | **0.85 s** | 0.4 MB | 209 | 1.90 m | 35 min | 386 → 673 MB |
| Overhang tee, tree supports | 24 | 0.70 s | **1.75 s** | 1.6 MB | 130 | 1.57 m | 38 min | 427 → 874 MB |
| Plate: cube + cylinder + tee + plate | 432 | 0.66 s | **4.63 s** | 2.8 MB | 200 | 8.62 m | 2 h 30 min | 396 → 826 MB |
| Torus 100k (100 × 100 × 30 mm) | 99,856 | 0.64 s | **16.4 s** | 8.4 MB | 150 | 18.73 m | 4 h 53 min | 417 → 1,038 MB |
| Torus 500k (same shape) | 500,556 | 0.64 s | **20.1 s** | 8.4 MB | 150 | 18.73 m | 4 h 53 min | 467 → 997 MB |

- **Every case passed** all G-code validation checks. Spoolroom's analysis matched the
  engine's own filament figure in every case.
- **Analysing the generated G-code** took 24–176 ms.
- **Mesh density barely matters to slice time:** 500k triangles took 20.1 s against 16.4 s
  at 100k, with identical output. The time is dominated by the toolpaths (perimeters and
  infill of a 100 mm part), not by the mesh.
- **Memory.** RSS includes:
  - Node itself (~100 MB);
  - the engine's initial 256 MB WebAssembly heap and its thread pool (≈ +290 MB at start);
  - the heap's growth during the slice.

  Peak RSS reached about **0.65–1.04 GB**. An Emscripten heap never shrinks, so later slices
  reuse it.
- **Rough tree-support figure.** Tree supports take about 2× the time of normal supports on
  the same model.

## B. In the browser (through Studio's UI)

Measured with headless Chromium on the development server (`npm run dev`), from clicking
**Slice plate** to the result panel. This covers:
- the engine download, its SHA-256 check and start-up, the first time only;
- the slice;
- the transfer back;
- validation;
- Spoolroom's analysis and the Preview load.

| Step | 20 mm cube |
|---|---|
| **Production build** (`next start`), first slice in a Studio session, including the 29.2 MB engine download over localhost, SHA-256 check and start | **3.6 s** to the result panel with Spoolroom's analysis |
| Production build, second and third slices (engine already running) | **1.2 s, 0.9 s** |
| Development server, first slice (its file serving is slow) | ≈ 33 s |
| Slice itself (engine-reported) | ≈ 1.0 s |
| Cancel during a slice (E2E: 3 objects, Fine, supports) | progress overlay gone and result cleared within the test's 15 s limit; the next slice works |

- **Localhost hides the download time.** Over localhost the 29 MB download is negligible. On
  a real connection the first slice also waits for the download: about 8.2 MB gzipped if the
  host compresses it, cached afterwards. That needs measuring on real hosting (release
  blocker 3 in ROADMAP.md).
- **The engine starts only on demand.** Users who don't slice never download it: Studio,
  Preview and Analyze don't fetch any engine file, as checked by the E2E request log.

## C. Memory budget and phones

| Item | Size |
|---|---|
| Engine download | 29.2 MB (8.2 MB gzipped), cached by the browser |
| WASM heap at start | 256 MB (OrcaWasm `-sINITIAL_MEMORY`), max 4 GB |
| Engine threads | `hardwareConcurrency + 4`, started with the engine |
| Peak engine process memory, examples above | 0.65–1.04 GB (Node RSS) |
| Geometry sent per slice | 36 B/triangle (structured clone) + 50 B/triangle STL inside the worker |
| Generated G-code | 0.3–8.4 MB in these cases; only the latest is kept |

These figures are why **slicing is disabled on phones and on devices reporting less than 4 GB**.
Model preparation, G-code viewing, analysis and registration keep working there.

`performance.memory` only measures the page's JS heap, not worker or WASM memory. In the
browser, the honest figure is the Node RSS above plus the browser's own overhead.

## D. Lifecycle

`tests/e2e/studio-lifecycle.spec.ts`, slicing case:
- **Repeated slices.** Three in one session reuse **one** engine worker; no worker is started
  per slice.
- **Leaving Studio.** The worker is terminated; `Worker` and `File` objects return to 0 in a
  heap snapshot; rAF loops, observers and listeners return to the baseline.

## Not measured

- **Devices and browsers.** Real phones, Safari, Firefox and a hardware-GPU desktop:
  Playwright's WebKit and Firefox downloads are blocked here, and there's no device lab.
  docs/VIEWER_COMPATIBILITY.md has the manual checklist; add slicing to it when testing.
- **Production download time.** Engine download from a real host with compression and a CDN.
- **Very large plates.** Slices longer than a few minutes; the watchdog allows 3 min without
  progress.

## v2.6 engine against the previous engine

`scripts/slicer/engine-bench.ts`, Node 22, 4 cores, one process per engine; slice time is the
median of 3, memory the process RSS afterwards (WebAssembly memory only grows).

| | v2.5 engine | v2.6 engine |
|---|---|---|
| Download (JS + wasm) | 27.82 MB | 27.84 MB (+23 KB) |
| Start-up | 724 ms | 709 ms |
| Cube 20 mm | 0.41 s · 1,071 MB | 0.36 s · 1,076 MB |
| Overhang + supports | 0.54 s · 918 MB | 0.53 s · 933 MB |
| 12 objects | 2.45 s · 987 MB | 2.34 s · 976 MB |
| Sphere, 260k triangles | 14.01 s · 1,235 MB | 12.97 s · 1,256 MB |
| Same, every triangle painted (support + seam) | — | 15.74 s · 1,329 MB |

No change for ordinary models (differences are within run-to-run noise). Painting costs what
OrcaSlicer's facet handling costs: about +20% time and +6% memory with the whole model painted.
In Studio, painting state lives only on the main thread for the painted object; its overlay's
GPU buffers exist only while painting.

## v2.7.0 engine (`+spoolroom.2`) against v2.6.2 (`+spoolroom.1`)

`scripts/slicer/engine-bench.ts`, Node, 4 cores, one process per engine, same machine and session.

| Case | v2.6.2 | v2.7.0 |
|---|---|---|
| Download (js + wasm) | 27.84 MB | 27.87 MB |
| Start-up | 675 ms | 727 ms |
| Cube 20 mm | 0.36 s | 0.41 s |
| Overhang + supports | 0.53 s | 0.47 s |
| 12 objects | 2.38 s | 2.32 s |
| Sphere, 260k triangles | 12.90 s | 13.61 s |
| Sphere, 260k, painted | 15.81 s | 16.17 s |

Within run-to-run variation; resident memory after each case 0.93–1.26 GB for both. The prime
tower placement runs only when a plate has a tower (it re-runs the skirt/brim and G-code steps).
