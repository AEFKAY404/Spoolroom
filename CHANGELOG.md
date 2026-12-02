# Changelog

All notable changes to Spoolroom. Versions follow [Semantic Versioning](https://semver.org/).

## 1.2.2

**Fix: Studio couldn't import models or preview G-code in browsers that had used Studio before
1.2.0.**
- **Cause:** Studio runs its file processing in background workers that all start from one
  small bootstrap script. That script is identical in every build, so its URL never changes,
  and it is cached for a year. Version 1.1.0 served it without the cross-origin isolation
  header. Since 1.2.0, Studio is cross-origin isolated, and the browser refuses to start a
  worker from that old cached copy. Every model import and G-code preview then failed with a
  misleading "couldn't be read" message. Fresh browsers, including every automated test, were
  never affected.
- **Repair:** the first time Studio loads in a browser, Spoolroom clears this site's HTTP cache
  once (`Clear-Site-Data: "cache"`). Sign-in, settings and your files are untouched. A
  "Repair and reload Studio" action does the same on demand. No security header was relaxed.
- **Clearer errors:** file errors now name their category: unsupported format, invalid or
  truncated file, too large, the file processor couldn't start, parsing failed, not enough
  memory, or an unexpected error. A copyable diagnostic report holds the app version, browser
  capabilities, file type and size, processing stage and a sanitised technical detail, and
  never the file, its name or account data.
- **STL detection:** binary or ASCII is now decided by file structure. ASCII files with a byte
  order mark or in upper case are read correctly. Text that isn't an STL is refused instead of
  being read as garbage geometry.
- **Tests:**
  - an upgrade test that keeps one browser profile across versions;
  - a real-file corpus: Blender and OpenSCAD exports, binary and ASCII, including a model that
    needs repair;
  - real PrusaSlicer 2.7.2 and OrcaSlicer 2.4.2 G-code;
  - import and preview tests that assert geometry, layers and metadata.

## 1.2.1

**Local slicing activated (experimental, desktop Chromium).**
- The slicing engine (OrcaSlicer 2.4.2 via OrcaWasm `wasm-v2.4.2-patch29-multithreaded`) is
  served with the app. It's verified by SHA-256 in the browser and downloaded only when you
  slice.
- Its complete corresponding source is published as the release
  `engine-orcawasm-2.4.2-patch29-source`, and the licence texts of every component are served
  at `/licenses/engine/`.
- No new features. Physical validation is still pending: printer-ready download stays locked
  except for the two reviewed validation prints.
- Desktop Safari and Firefox are untested and may slice if they pass the runtime checks.
  Phones and tablets can't slice.

## 1.2.0

Model preparation and the print-settings workspace, with local slicing built in but switched
off in deployments until the engine's corresponding source is published: a build without the
engine shows "Local slicing is coming soon." and serves no engine files. Engine activation is
planned for 1.2.1.

**Model preparation (Studio → Prepare)**
- STL (binary/ASCII), OBJ and 3MF (geometry) import in a Web Worker, with hard size,
  triangle and archive limits, SHA-256 and mesh analysis (holes, flipped and non-manifold
  edges, components, volume).
- Move, rotate and scale numerically or with a gizmo; place on face, drop to plate,
  duplicate with shared geometry, arrange, measure; undo/redo; STL export.
- Plate checks: outside the volume, too tall, floating, bounding-box overlaps.

**Local slicing (experimental)**
- OrcaSlicer 2.4.2 compiled to WebAssembly (OrcaWasm `wasm-v2.4.2-patch29-multithreaded`):
  - pinned by SHA-256 and verified in the browser;
  - downloaded only when you slice;
  - runs in a Web Worker on a cross-origin-isolated page.
- An engine-neutral settings schema with Basic/Advanced views and PLA/PLA+/PETG/TPU/ABS/ASA
  and Fine/Standard/Draft presets. Settings are validated against the printer and the engine.
- Generated G-code is checked (homing, heating, bounds, forbidden firmware commands, layers,
  temperatures) and opens in Studio's preview. Slices can be compared.
- Registering a sliced print stores its settings (never the model or G-code), and History
  can restore them in Studio.
- **Physical-validation gate:**
  - printer-ready download stays locked until supervised test prints pass;
  - two reviewed validation prints (first-layer patch, 20 mm cube) can be downloaded after
    reading an inspection sheet.
- **Browser gating:**
  - desktop Chromium is supported;
  - other desktop browsers may slice if they pass the runtime checks, and are told it's
    untested;
  - phones and tablets can't slice and never contact the engine.

**Open source**
- Licensed AGPL-3.0-or-later.
- `/open-source` shows the version, the source link, the engine build and its corresponding
  source.
- The engine's complete corresponding source is a release of this repository. GMP and MPFR
  are signature-verified.
- The licence texts of every engine component are served at `/licenses/engine/`.
- A release check ties engine distribution to the published source.

**Database**
- `20261204000100_slice_config`: `submit_print` accepts optional, validated print settings
  for Spoolroom-generated G-code. No table or data changes.

## 1.1.0

- **Studio:** an interactive 3D G-code viewer.
  - Colour by material, feature, speed, layer or extrusion.
  - Layer ranges, Fast/Detailed rendering, picking, playback, bounds warnings.
  - Progressive loading with cancellation.
- Printer profiles with bed origin and validated build volume
  (`20261203000100_printer_profiles`).

## 1.0.0

- Households, invitations and roles; a double-entry filament ledger with equal, gram and
  percentage allocations.
- Membership-aware redistribution, transfers, requests, reservations, reconciliation by
  weighing, and purchase splitting.
- Local G-code analysis (Cura, PrusaSlicer, SuperSlicer, OrcaSlicer, Bambu Studio,
  Simplify3D, generic Marlin/Klipper). Only metadata and a SHA-256 are stored.
- Print queue and history, with source links and repeat printing.
