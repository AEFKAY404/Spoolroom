# Slicer engine proof of concept (Phase 2A.5)

Isolated harnesses behind [docs/SLICER_ENGINE_EVALUATION.md](../../../docs/SLICER_ENGINE_EVALUATION.md).
**Nothing here is part of the app**: no engine is installed in this repository, bundled, or
imported by `src/`. Engines are cloned/downloaded into a scratch directory outside the repo.

> The G-code these produce is **experimental and unvalidated. Do not print it.** The start
> G-code is a minimal placeholder, not a reviewed SV06 profile.

Common settings (the "SV06-like" case): 220 × 220 × 250 mm bed, origin front-left, 0.4 mm
nozzle, 1.75 mm filament, 0.2 mm layers (first layer 0.2), 2 walls, 4 top/bottom layers,
20 % grid infill, PLA 210 °C / 60 °C, no supports. Model: `tests/fixtures/models/cube20-binary.stl`.

Set `W=/some/scratch/dir` (outside the repo) and `R=<this repo>`.

## Kiri:Moto (grid-apps, MIT) — headless Chromium

```bash
git clone --depth 1 https://github.com/GridSpace/grid-apps $W/grid-apps
cd $W/grid-apps && npm install --ignore-scripts && npm run webpack-ext && node bin/esbuild.config.mjs
mkdir -p $W/kiri && cp $R/scripts/poc/slicer/serve.mjs $R/scripts/poc/slicer/kiri/* $W/kiri/ && ln -s $R/node_modules $W/kiri/node_modules
cd $W/kiri && (node serve.mjs $W/grid-apps 8787 &) && node run.mjs $R/tests/fixtures/models/cube20-binary.stl kiri.gcode
```

`serve.mjs` maps `/` → `web`, `/lib` → `src`, `/poc` → the working directory, with COOP/COEP
(`NO_ISOLATION=1` turns them off). The page imports `src/kiri/run/engine.js` (ES modules) and
runs the engine API: `parse → setDevice → setProcess → setMode("FDM") → slice → prepare → export`.
The repository's own `src/kiri/run/cli.js` is stale (it loads files that no longer exist).

## Cura WASM (cura-wasm 1.5.2, CuraEngine 4.6.1) — Node

```bash
mkdir -p $W/cura && cd $W/cura && npm init -y && npm install cura-wasm@1.5.2 cura-wasm-definitions
cp $R/scripts/poc/slicer/cura/run.cjs . && node run.cjs $R/tests/fixtures/models/cube20-binary.stl cura.gcode
```

Uses the `creality_ender3` definition (220 × 220) with overrides. CuraEngine run on its own
does **not** evaluate Cura's setting formulas: `infill_sparse_density` alone has no effect, so
`infill_line_distance` (and the per-layer temperatures) are set explicitly.

## OrcaWasm (OrcaSlicer 2.4.2, AGPL-3.0) — Node and headless Chromium

```bash
git clone --depth 1 https://github.com/Hiosdra/OrcaWasm $W/OrcaWasm
mkdir -p $W/orca/dist && cd $W/orca/dist
T=wasm-v2.4.2-patch29-multithreaded   # release used in the evaluation
for f in slicer-mt.js slicer-mt.wasm; do curl -LO https://github.com/Hiosdra/OrcaWasm/releases/download/$T/$f; done
cd $W/orca && cp $R/scripts/poc/slicer/orca/* . && ln -s $R/node_modules node_modules
ORCA_REPO=$W/OrcaWasm node run.mjs $R/tests/fixtures/models/cube20-binary.stl orca.gcode 100 100
(node $R/scripts/poc/slicer/serve.mjs $W/grid-apps 8788 &) && node run-browser.mjs $R/tests/fixtures/models/cube20-binary.stl orca-browser.gcode
```

The Node run reuses OrcaWasm's own test harness (`scripts/lib/engine-harness.mjs`). The
browser run loads the engine in a classic worker on a cross-origin-isolated page
(`worker.js`); without COOP/COEP it never finished.

## Analysis and viewing

```bash
node --import tsx scripts/poc/slicer/analyze.ts <file.gcode>          # Spoolroom analyzer + toolpath job
POC_GCODE_DIR=<dir with kiri.gcode cura.gcode orca.gcode> \
  npx playwright test -c scripts/poc/slicer/playwright.config.ts      # opens each in Studio, checks no DB writes
```
