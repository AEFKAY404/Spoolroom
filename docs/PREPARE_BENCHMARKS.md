# Prepare benchmarks (Phase 2A)

Measured on 2 Dec 2026 in the development container: 4 vCPUs, 15 GB RAM, Node 22.23.5, and
Playwright Chromium with **SwiftShader** (software WebGL). CPU figures (import, analysis,
picking) are representative of a modest desktop. Frame times are software rendering only and
say nothing about a real GPU; see [VIEWER_COMPATIBILITY.md](VIEWER_COMPATIBILITY.md) for the
hardware checklist.

Every model is a synthetic **closed torus**, 100 mm across, written as binary STL with
bit-identical shared corners, the way real exporters write them. A closed mesh exercises the
full analysis (weld, edge classification, volume, components).

## A. Import and analysis: CPU, Node

```bash
node --expose-gc --no-deprecation --import tsx scripts/bench/mesh.ts
```

The benchmark runs `importModel` (`src/lib/mesh/import.ts`), the same code the mesh worker
runs, in a fresh process per case.

| Triangles | Budget | File | Parse | Analysis | **Total** | Throughput | Drawn | Retained (CPU) |
|---:|---|---:|---:|---:|---:|---:|---|---:|
| 99,856 | desktop | 4.8 MB | 43 ms | 79 ms | **122 ms** | 39 MB/s | full | 4 MB |
| 500,556 | desktop | 23.9 MB | 194 ms | 351 ms | **545 ms** | 44 MB/s | full | 20 MB |
| 1,000,000 | desktop | 47.7 MB | 375 ms | 742 ms | **1.1 s** | 43 MB/s | full | 40 MB |
| 1,999,396 | desktop | 95.3 MB | 738 ms | 1,405 ms | **2.1 s** | 45 MB/s | full | 80 MB |
| 4,999,696 | desktop | 238 MB | 1,950 ms | 5,557 ms | **7.5 s** | 32 MB/s | 1.71 M (simplified) | 259 MB |
| 1,000,000 | phone | 47.7 MB | 434 ms | 1,073 ms | **1.5 s** | 32 MB/s | 701 k (simplified) | 64 MB |
| 1,999,396 | phone | 95.3 MB | 771 ms | 1,996 ms | **2.8 s** | 34 MB/s | 448 k (simplified) | 96 MB |

- **Parse** includes SHA-256 hashing, which is most of it (for example 643 of 738 ms at 2 M
  triangles); decoding triangles takes about 100 ms per 2 M.
- **Analysis** covers welding, edge classification, volume and components, plus display
  decimation when the model exceeds the budget. The phone rows' extra time over desktop is
  decimation.
- **Retained** is what the result keeps: full-resolution positions (36 B per triangle), the
  simplified preview if any, and the distinct-vertex hull. The full mesh is always kept,
  because export, measuring and any future slicing must use it.
- All of this runs in the mesh worker, so the page stays responsive. Studio shows phases
  and a Cancel button while it runs.

## B. Click picking: CPU, Node

The same runs also measure raycasting. The benchmark fires 20 rays against what the renderer
draws (the simplified preview when there is one) with Three.js `Raycaster` and no
acceleration structure, as the app does today.

| Drawn triangles | Median | Worst |
|---:|---:|---:|
| 99,856 | 2.6 ms | 21 ms |
| 448 k (phone, simplified from 2 M) | 13.8 ms | 55 ms |
| 500,556 | 14.0 ms | 56 ms |
| 1,000,000 | 41 ms | 110 ms |
| 1,999,396 | 84 ms | 189 ms |

Picking runs **on click only**: object selection, measure points and place-on-face.
- **Hover.** Hover picking is enabled only while the place-on-face tool is active, at most
  once per animation frame. At 1–2 M drawn triangles that hover costs 40–85 ms, which shows as
  a laggy highlight.
- **Follow-up.** A BVH (for example three-mesh-bvh, built in the worker) would bring this to
  well under 1 ms. It is not done in Phase 2A.
- **Face normals on simplified models.** On a simplified model, place-on-face takes the face
  normal from the preview triangle that was clicked. For flat faces that is the same as the
  full mesh. On curved regions it is an approximation. The resulting transform is applied to
  the full mesh, and nothing is ever exported from the preview.

## C. End to end in the browser

```bash
node scripts/bench/prepare-browser.mjs        # dev server running, seeded user
```

The run uses the real UI path: file input → mesh worker → store → renderer, measured to "the
object is on the plate". Rendering is SwiftShader, so the device is classified with **software
rendering**, which caps the display budget at 600 k triangles.

| Triangles | File | **On the plate** | Drawn | GPU geometry | JS heap before → after | Orbit frame (software) |
|---:|---:|---:|---:|---:|---|---:|
| 100,000 | 4.8 MB | **0.6 s** | 99,856 (full) | 3.4 MB | 13.2 → 15.6 MB | 115 ms |
| 500,000 | 23.8 MB | **1.3 s** | 500,556 (full) | 17.2 MB | 12.5 → 15.1 MB | 316 ms |
| 1,000,000 | 47.7 MB | **2.6 s** | 340,900 (simplified) | 11.7 MB | 12.6 → 15.1 MB | 332 ms |
| 2,000,000 | 95.4 MB | **3.8 s** | 366,078 (simplified) | 12.6 MB | 12.7 → 15.1 MB | 316 ms |

- **Heap figures.** The JS heap barely moves, because geometry lives in transferred
  ArrayBuffers and GPU buffers, which `JSHeapUsedSize` doesn't count. The retained CPU
  figures in table A are the honest measure of memory per model.
- **Decimation undershoot.** Vertex clustering lands below its target (341–366 k for a 600 k
  budget), because each retry shrinks the grid by 30 %. Every simplified display is labelled
  "Simplified preview", and export always writes the full mesh. An E2E test checks the
  triangle count of the exported file.
- **Frame times.** Frame time on SwiftShader tracks drawn triangles and canvas size, not GPU
  capability. A hardware-GPU run belongs in the release checklist, as it did for v1.1.0.

## D. Lifecycle

From `tests/e2e/studio-lifecycle.spec.ts`, Prepare case:
- 10 cycles of open Studio in Prepare → import → transform → undo/redo → leave.
- Workers, rAF loops, listeners, observers and WebGL contexts return to baseline.
- The main-thread heap stayed flat at 15.3 → 15.7 MB on the dev server.

## Budgets in force

From `src/studio/prepare/budget.ts`:

| Device | Drawn before simplifying | Largest model accepted | Largest file |
|---|---:|---:|---:|
| Phone | 750 k triangles | 3 M | 200 MB |
| Tablet | 1.5 M | 6 M | 300 MB |
| Desktop | 3 M | 12 M | 600 MB |
| Software WebGL (any device) | ≤ 600 k | unchanged | unchanged |

A model above "largest accepted" is **refused** with a message; it is never silently reduced.
"Lower/higher detail" and the test-only `?budget=` override change only the drawn budget.
