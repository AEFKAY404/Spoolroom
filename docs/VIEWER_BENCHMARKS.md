# Studio benchmarks

Measured on 2 Dec 2026 for the `v1.1.0-rc.1` release candidate. **Read the environment
first:** a 4-vCPU Linux container with **no GPU**. Chromium's WebGL runs on **SwiftShader**
(software rendering). Categories A and C-without-drawing are representative CPU numbers;
every frame time in category B is a software-rendering number and **says nothing about the
frame rate on a Mac, PC or phone GPU**. Those still have to be measured — see
"Benchmarking on a Mac" at the end.

Files:
* **Genuine** — the 10 PrusaSlicer 2.7.2 exports in `tests/fixtures/gcode/real/prusaslicer/`
  (Sovol SV06 vendor profile; sliced by the PrusaSlicer CLI in this container, not on your
  desktop). Includes calibration cubes, gyroid infill, supports/raft, vase mode, multi-object.
* **Synthetic** — `scripts/bench/synth.mjs`: PrusaSlicer-style comments, two islands per layer
  (perimeter + zigzag infill, retracted travel between them), ~44,000 segments per MB.
  **Not slicer output**; somewhat denser than the genuine exports (~44,000 vs ~35,000
  segments per MB), so it errs towards more geometry per MB.

Commands: `node --expose-gc --import tsx scripts/bench/parse.ts` (A),
`node scripts/bench/browser.mjs parse|render|ux` (A in the browser, B, C) against
`npm run build && npx next start`.

## A. CPU: parsing and geometry generation (no rendering)

### Node 22 — the same job code the worker runs (`src/lib/toolpath/job.ts`)

Desktop budget = 4 M extrusion segments (Chrome, ≥ 8 GB reported); phone budget = 1 M.
"Analysis only" = the accounting parser alone (no geometry, no hash), for comparison.
Memory: peak growth of the JS heap and of ArrayBuffers during the pass (geometry chunks are
counted and dropped as they are when the worker transfers them), and peak process RSS.

| File | MB | Budget | First chunk | Total | MB/s | Analysis only | SHA-256 | Layer/feature comments | Segments drawn | Layer stride | Layers | Chunks | Geometry | Heap Δ | ArrayBuffers Δ | RSS |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| cube20 0.12 mm 40 % *(genuine)* | 3.0 | desktop | 138 ms | 200 ms | 14.9 | 129 ms | 24 ms | 3 ms | 103,691 | 1 | 166 | 3 | 4.5 MB | 6.8 MB | 23.8 MB | 94 MB |
| cube20 0.20 mm 15 % *(genuine)* | 0.6 | desktop | 70 | 71 | 8.1 | 37 | 7 | 1 | 18,067 | 1 | 100 | 2 | 0.8 | 4.0 | 15.2 | 73 |
| cube20 0.30 mm draft *(genuine)* | 0.1 | desktop | 39 | 40 | 3.1 | 12 | 6 | 1 | 2,240 | 1 | 67 | 2 | 0.1 | 4.1 | 13.6 | 74 |
| cylinder PETG brim *(genuine)* | 3.6 | desktop | 140 | 238 | 15.1 | 126 | 33 | 3 | 123,699 | 1 | 200 | 3 | 5.5 | 8.2 | 17.6 | 93 |
| cylinder gyroid 20 % *(genuine)* | 3.5 | desktop | 152 | 242 | 14.6 | 97 | 36 | 5 | 122,919 | 1 | 200 | 3 | 5.4 | 8.2 | 25.7 | 98 |
| cylinder vase *(genuine)* | 0.8 | desktop | 86 | 87 | 8.8 | 38 | 11 | 1 | 20,437 | 1 | 200 | 2 | 0.9 | 3.5 | 15.7 | 80 |
| multi-object plate *(genuine)* | 3.8 | desktop | 132 | 235 | 16.2 | 128 | 31 | 3 | 134,402 | 1 | 200 | 4 | 5.9 | 6.6 | 23.7 | 96 |
| plate TPU *(genuine)* | 0.3 | desktop | 87 | 88 | 3.4 | 24 | 48 | 1 | 9,737 | 1 | 15 | 2 | 0.4 | 4.3 | 14.3 | 80 |
| tee PETG raft + supports *(genuine)* | 0.6 | desktop | 81 | 82 | 7.2 | 41 | 7 | 2 | 15,394 | 1 | 213 | 2 | 0.7 | 4.4 | 15.2 | 78 |
| tee PLA supports *(genuine)* | 0.5 | desktop | 71 | 72 | 7.1 | 23 | 7 | 2 | 13,147 | 1 | 208 | 2 | 0.6 | 2.9 | 14.9 | 77 |
| synthetic | 5 | desktop | 158 | 369 | 13.6 | 144 | 43 | 4 | 218,880 | 1 | 360 | 6 | 9.4 | 9.2 | 24.8 | 100 |
| synthetic | 25 | desktop | 134 | 1,552 | 16.1 | 738 | 185 | 11 | 1,093,792 | 1 | 1,799 | 21 | 47.1 | 19.5 | 39.5 | 141 |
| synthetic | 50 | desktop | 139 | 2,853 | 17.5 | 1,366 | 363 | 18 | 2,187,584 | 1 | 3,598 | 40 | 94.2 | 17.0 | 63.6 | 170 |
| synthetic | 50 | phone | 227 | 2,271 | 22.0 | 1,378 | 334 | 14 | 736,896 | 3 | 3,598 | 18 | 31.7 | 20.4 | 35.5 | 131 |
| synthetic | 100 | desktop | 134 | 5,207 | 19.2 | 2,793 | 694 | 31 | 2,231,360 | 2 | 7,196 | 42 | 96.1 | 20.3 | 28.7 | 132 |
| synthetic | 100 | phone | 265 | 4,535 | 22.1 | 2,729 | 714 | 31 | 879,776 | 5 | 7,196 | 21 | 37.9 | 20.2 | 54.7 | 152 |
| synthetic | 200 | desktop | 188 | 10,269 | 19.5 | 5,408 | 1,395 | 78 | 2,945,760 | 3 | 14,390 | 58 | 126.8 | 22.0 | 52.7 | 161 |
| synthetic | 200 | phone | 267 | 9,577 | 20.9 | 5,807 | 1,384 | 73 | 882,816 | 10 | 14,390 | 23 | 38.0 | 23.1 | 42.3 | 147 |

* **Throughput** 14–20 MB/s on large files (small files are dominated by start-up). About
  half the time is the accounting parse the app already did before Studio, ~13 % SHA-256.
* **First geometry** in 0.04–0.27 s regardless of file size (partial flushes).
* **Layer indexing + feature classification** (`;LAYER_CHANGE`/`;TYPE:` handling in the
  builder) costs 1–78 ms — under 1 % of the pass. Classifying all `;TYPE:` labels in
  isolation: 0.1–30 ms.
* **Working memory is bounded**: the pass itself adds ≤ 23 MB of heap and ≤ 64 MB of
  ArrayBuffers at any size; what grows with the file is the geometry handed to the page
  (≈ 43 bytes per segment), which the budget caps (≤ 127 MB desktop, ≤ 38 MB phone).
* **Sampling** keeps whole layers; the stride adapts while reading so the **top of the print
  is always drawn** (layers 14,390 / 14,390 at 200 MB). No case was truncated.
* **Cancellation** (flag set at 30 %, until the job returns): 0.6–1.0 ms.

### Chromium — Studio with drawing off (`/studio?diag=1&render=off`)

Worker in the real page, geometry transferred to the engine and uploaded, but not drawn.
Main-thread heap from Chrome DevTools (JS heap only; geometry ArrayBuffers aren't in it).
Cancel: click **Cancel** at 30 % → Studio idle ("UI") → Chromium reports the worker thread
gone ("thread").

| File | First chunk | Complete | MB/s | Segments | Geometry | Sampling | Main heap before → peak → after leaving | Cancel UI / thread |
|---|---|---|---|---|---|---|---|---|
| synthetic 5 MB | 162 ms | 0.39 s | 14.4 | 218,880 | 9.4 MB | — | 3.3 → 8.0 → 3.5 MB | 90 ms / 153 ms |
| synthetic 25 MB | 144 ms | 1.69 s | 15.0 | 1,093,792 | 47.1 MB | — | 3.4 → 8.0 → 3.8 MB | 193 ms / 900 ms |
| synthetic 50 MB | 213 ms | 3.00 s | 17.0 | 2,187,584 | 94.2 MB | — | 3.4 → 10.1 → 3.8 MB | 68 ms / 1.5 s |
| synthetic 100 MB | 117 ms | 3.82 s | 26.4 | 2,231,360 | 96.1 MB | every 2nd layer | 3.5 → 11.0 → 3.6 MB | 75 ms / 2.1 s |
| synthetic 200 MB | 166 ms | 7.69 s | 26.1 | 2,945,760 | 126.8 MB | every 3rd layer | 3.5 → 14.4 → 3.6 MB | 91 ms / 2.1 s |

(Sampled files parse faster because skipped layers build no geometry.) The UI is back in
≤ 0.2 s; the worker is terminated immediately, and Chromium reports its thread gone within
2.2 s (a read in flight finishes first). No worker survived any run.

## B. Rendering — SOFTWARE (SwiftShader), not GPU performance

Canvas 1080 × 755 CSS px at 1×, Fast quality unless noted. Each frame waits for completion
(`gl.finish()`). Draw calls include the plate, grid, volume, axes and view cube (~12).

| File | Segments | Geometry | Draw calls | Static frame | Orbit frame | Layer scrub (½ height) | Single layer (segments visible) | Playback (½) | Detailed frame |
|---|---|---|---|---|---|---|---|---|---|
| cube20 0.30 mm draft *(genuine)* | 2,240 | 0.1 MB | 13 | 100 ms | 60 ms | 63 ms | 88 ms (21) | 69 ms | 134 ms |
| cube20 0.12 mm 40 % *(genuine)* | 103,691 | 4.5 MB | 14 | 3,019 ms | 2,138 ms | 2,367 ms | 2,484 ms (726) | 1,227 ms | 2,461 ms |
| cylinder gyroid 20 % *(genuine)* | 122,919 | 5.4 MB | 14 | 4,098 ms | 2,661 ms | 2,342 ms | 2,304 ms (684) | 1,037 ms | 3,010 ms |
| multi-object plate *(genuine)* | 134,402 | 5.9 MB | 16 | 4,252 ms | 2,892 ms | 2,829 ms | 4,473 ms (600) | 1,068 ms | 3,007 ms |
| synthetic 25 MB | 1,093,792 | 47.1 MB | 39 | 39,766 ms | 19,139 ms | 19,052 ms | 18,188 ms (608) | 959 ms | 32,355 ms |

**What this shows** (and doesn't): in SwiftShader frame cost scales with the number of
instances processed — ~30 µs per segment — so the 1 M-segment file takes tens of seconds
per frame. On a GPU this work is parallel hardware; nothing here predicts its frame rate.
Two things are hardware-independent and were fixed because of these runs:

* **Chunk culling** (1.5E): chunks entirely outside the visible layers or after the playhead
  are no longer drawn. Measured before → after on the same files (SwiftShader):
  playback at ½ — cube 0.12 mm 2,247 → 1,227 ms, gyroid 2,855 → 1,037 ms, multi-object
  2,684 → 1,068 ms; single layer — cube 3,379 → 2,484 ms, gyroid 4,094 → 2,304 ms.
  25 MB synthetic: playback at ½ 23,580 → 959 ms, single layer 35,120 → 18,188 ms. Checked
  in the browser on the 5 MB file: a single layer submits one chunk — 65,599 lines instead
  of 218,943 (the remaining frame time in SwiftShader is not proportional to lines drawn).
  Draw calls for a single layer fall to the chunks that hold it (unit-tested).
* **Draw-call counter** was wrong before 1.5E (it counted only the view cube's pass).

Upload: geometry is uploaded on the first frame after it arrives (three.js uploads lazily);
in SwiftShader that cost can't be separated from the frame itself, so no upload time is
claimed. Uploaded bytes = the geometry column.

## C. End-to-end, as a person uses it (Chromium, drawing ON, software)

Select file → first chunk at the page → first frame submitted with geometry → layer
controls visible → complete; then open the cube instead (another file) and leave Studio via
the Back link (until the app's page is shown). "Main-thread stall" is the longest gap a
16 ms timer saw while loading.

| File | First chunk | First frame | Controls | Complete | Longest main-thread stall | Open another file | Leave Studio |
|---|---|---|---|---|---|---|---|
| cube20 0.12 mm *(genuine)* | 143 ms | 165 ms | 42 ms | 1.50 s | 1.35 s | 0.47 s | 0.45 s |
| cube20 0.20 mm *(genuine)* | 90 | 101 | 47 | 0.09 | 0.52 | 0.10 | 0.53 |
| cube20 draft *(genuine)* | 57 | 66 | 55 | 0.06 | 0.15 | 0.09 | 0.69 |
| cylinder brim *(genuine)* | 140 | 151 | 61 | 1.79 | 1.64 | 2.58 | 0.78 |
| cylinder gyroid *(genuine)* | 108 | 118 | 32 | 1.58 | 2.36 | 0.09 | 0.50 |
| cylinder vase *(genuine)* | 77 | 88 | 59 | 0.08 | 0.41 | 0.08 | 0.74 |
| multi-object *(genuine)* | 120 | 130 | 43 | 1.42 | 1.30 | 3.35 | 0.46 |
| plate TPU *(genuine)* | 55 | 63 | 45 | 0.06 | 0.23 | 0.39 | 0.09 |
| tee PETG raft *(genuine)* | 70 | 79 | 57 | 0.07 | 0.32 | 0.44 | 0.41 |
| tee PLA supports *(genuine)* | 61 | 69 | 65 | 0.06 | 0.31 | 0.46 | 0.48 |
| synthetic 5 MB | 114 | 123 | 48 | 1.27 | 1.14 | 4.75 | 0.49 |
| synthetic 25 MB | 128 | 140 | 55 | 1.36 | 1.22 | 0.48 | 0.41 |

* Geometry is on screen within ~0.2 s for every file; controls appear before it.
* The stalls are **software frames**: with SwiftShader one frame of a 100 k-segment file
  blocks the page for 1–3 s (a 1 M-segment frame for tens of seconds after "complete"). For
  the same reason **cancel latency with drawing on can't be measured here** — the progress
  bar can't update during such a frame; with drawing off it's 68–193 ms (table above).
  A latency-based backoff of progressive redraws was tried and **reverted**: it didn't
  reduce the stall (one software frame is the stall), so it was an unproven change.
* "Open another file" includes the remaining frames of the previous file in SwiftShader.

## Memory and lifecycle

`tests/e2e/studio-lifecycle.spec.ts` counts, across the tab, live workers, pending animation
frames, window/document/media-query listeners, Resize/Mutation observers and live WebGL
contexts, and requires each to return to the dashboard's baseline after: the same file three
times; different files; small → 20 MB → small; leaving during parsing; leaving during
playback; back/forward; ten open/close cycles — **all pass** (production build).

Ten open/close cycles of the genuine gyroid file, main-thread JS heap after forced GC:
4.4 (before Studio) → 7.1 → 7.7 → 7.9 → 7.9 → 8.1 → 8.2 → 8.3 → 8.3 → 8.6 → 8.6 MB.
The first opening loads Studio's code (+2.7 MB, once). After that the heap grows ~0.1 MB
per cycle; a heap-snapshot diff between cycle 3 and cycle 13 (files and clicks driven from
inside the page, see below) attributes it:

| Growth, cycle 3 → 13 | Bytes | What it is |
|---|---|---|
| Compiled code (`code`) | 730 kB | V8 optimising hot functions — warm-up, bounded |
| Performance timeline entries (long tasks, resource/script timing, layout shifts) | ~30 kB | the browser's own bounded buffers |
| `NavigationHistoryEntry` × 20 | 4 kB | the 20 navigations of the test |
| Studio DOM, canvases, WebGL contexts, workers, Files, observers | **0** | — |

A heap snapshot after leaving holds **0** File, Blob, Worker, WebGL2RenderingContext,
HTMLCanvasElement and ResizeObserver instances (counting only objects reachable from GC
roots, not Blink's per-type prototype/template objects).

**Test-harness artifact, found and excluded:** Playwright's `setInputFiles` keeps a DevTools
handle on the file `<input>`; that handle kept every closed Studio's detached DOM (and the
last File) alive, which first looked like a 0.2 MB/cycle leak and a retained File. Retainer
paths ended at "(Global handles) / DevTools console"; with files set from inside the page
the growth and the File disappear. Real users have no such handle.

Temporary vs retained: the geometry (up to ~127 MB) lives in ArrayBuffers and GPU buffers
while Studio is open and is released on leaving — the main-thread heap returns to
3.5–3.8 MB after each large file in category A, and no WebGL context or worker survives.

## Benchmarking on a Mac

You need Docker Desktop (for the local database) and Node 22.

```bash
git clone https://github.com/AEFKAY404/Spoolroom.git && cd Spoolroom
```

```bash
npm ci
```

```bash
npx supabase start
```

```bash
npx supabase db reset
```

Copy the API URL and publishable key from `npx supabase status` into `.env.local` (see
`.env.example`), then build and start the production server:

```bash
npm run build && npx next start
```

**Chrome (scripted, real GPU)** — a visible Chrome window, so the GPU is used:

```bash
npx playwright install chromium
```

```bash
BENCH_CHANNEL=chrome BENCH_HEADED=1 node scripts/bench/browser.mjs render > render-mac-chrome.jsonl
```

```bash
BENCH_CHANNEL=chrome BENCH_HEADED=1 node scripts/bench/browser.mjs ux > ux-mac-chrome.jsonl
```

```bash
node --expose-gc --import tsx scripts/bench/parse.ts > cpu-mac.jsonl
```

Each JSON line has a `gpu` field — it should name the Apple GPU, with `"software": false`.

**Chrome and Safari (by hand)** — Safari can't be scripted by these tools:
1. Open http://localhost:3000, sign in as `ada@spoolroom.test` / `spoolroom-dev`.
2. Open http://localhost:3000/studio?diag=1 (or press **Option+Shift+D** in Studio). In
   Safari, enable *Settings → Advanced → Show features for web developers* first if you want
   the Web Inspector too (not needed for the panel).
3. Check **Rendering: hardware**.
4. Open each file in turn: `tests/fixtures/gcode/real/prusaslicer/*.gcode.gz` (double-click
   to unzip first) and the synthetic files the scripts left in your temp folder
   (`$TMPDIR/spoolroom-bench-v2-25mb.gcode`, `…-100mb…`, `…-200mb…`; run the parse script
   once to create them).
5. For each: note *First geometry chunk*, *First geometry frame*, *Complete* and *Worker
   pass*; click **Measure 120 frames (orbit)** and **Static**; set Layers → *Only*, scrub,
   Measure again; switch to **Detailed**, Measure again; press Play, Measure again.
6. **Export JSON** after each file. The reports contain no file names or content and are
   only saved to the Mac.

Send me the JSON files and I'll add a "Hardware GPU" section here.
