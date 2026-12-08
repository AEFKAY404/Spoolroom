# Geometry tools (v2.11)

Studio can cut models with connectors, combine them with booleans, add text, simplify meshes and
remove debris without leaving for CAD software. Everything runs in the browser, in workers; no
geometry leaves the device.

## Architecture decision

One solid-geometry kernel serves every tool that must produce watertight output: connectors and
joints, booleans, text, simplification.

| Candidate | Booleans | Watertight output | Imperfect input | Size | Licence | Verdict |
|---|---|---|---|---|---|---|
| **Manifold 3.5.5** (`manifold-3d`, WebAssembly) | Exact, robust (symbolic perturbation) | Guaranteed for manifold input | Refuses non-manifold input with a status | 532 KB wasm (205 KB gzip) + 82 KB JS | Apache-2.0 | **Chosen** |
| three-bvh-csg | Fast, approximate | No (T-junctions, open seams) | Tolerates | small | MIT | Not watertight enough for slicing |
| OpenCascade.js | B-rep, exact | Yes | Poor on meshes | > 30 MB | LGPL-2.1 | Too large for a mesh workflow |
| CGAL (wasm builds) | Exact | Yes | Good | large | GPL-3.0 | Size and build maintenance |

Measured in Node (same wasm as the browser): a cube minus a cylinder matches the analytic
volume to within the cylinder's tessellation; a 170 000-triangle sphere union takes 0.7 s;
simplifying it to 6 400 triangles 0.17 s. Text outlines use **opentype.js 1.3.4** (MIT) —
2.0.0 failed to parse the bundled fonts' substitution tables.

- **Loading.** The kernel is fetched from this origin (`/geometry/manifold-3.5.5.wasm`) the first
  time a solid operation runs — never at Studio start, never for users who don't use the tools —
  and kept by the service worker for offline use, like the fonts (`/fonts/text-tool/`).
- **Worker.** `src/workers/solid.worker.ts` keeps the kernel and the last few objects' solids, so
  moving a connector only reruns the boolean. Cancelling terminates the worker. WebAssembly memory
  is freed explicitly after every operation.
- **Bridge.** Studio meshes are triangle soups. They are welded at 1 µm and handed to Manifold,
  which refuses anything that isn't a closed, consistently oriented solid. Spoolroom then says so
  and points to Repair — it never guesses.
- **Engine.** OrcaWasm is unchanged; these are mesh edits before slicing.

## What each tool does

- **Cut with connectors** (Cut → Connectors): round pins, square pins, separate dowels, and slide-in
  joints (dovetail, rectangular key) across horizontal or angled cuts. Size, length, socket depth
  (pins: length + 0.5 mm; dowels: half the length + 0.5 mm each side), clearance, position and
  rotation are adjustable; *Place automatically* spreads them inside the cut surface with 1.2 mm of
  material round each. The check runs on the real geometry before cutting:
  - a socket or pin root without enough surrounding material;
  - connectors overlapping;
  - a joint slot that would split a piece.
  The viewport shows the connectors where they will be. Pins go on the lower part and sockets
  into the upper. Dowels become separate objects. Pieces keep the object's settings.
- **Combine** (two or more objects): union, difference, intersection, with the primary object
  chosen. The result is previewed with its volume, triangles and part count before applying.
  Objects that don't overlap are refused with the reason (a difference that would remove nothing).
  Unlike negative volumes, which only affect slicing, this changes the mesh.
- **Text**: standalone objects, embossed or engraved on the top of an object or on a picked flat
  spot. Three bundled fonts, size, height/depth, letter spacing, alignment, rotation. Warnings
  for strokes thinner than the line width and heights or depths under two layers. The text
  definition is kept with the object.
- **Simplify**: a maximum deviation in mm; shows triangles before → after, reduction and volume
  change, warns when the size or volume changes noticeably, previews the result.
- **Remove small parts**: drops disconnected parts below a share of the largest one's volume.
- **Measure** (existing): exact point-to-point distance with axis deltas, plus an approximate
  wall thickness at the last point (one ray along the inward normal, labelled as an estimate).

Every apply is one undo step. Geometry changes mark the plate's slices as outdated, as before.
Painting, height ranges and layer profiles belong to the old triangles: tools that change the
triangles say so before applying and don't carry them over (Undo restores them).

## Projects

Schema 5 stores each derived object's provenance (operation, sources, connector configuration)
and editable text definitions; the modified geometry itself is stored like any mesh. Schema 1–4
files open unchanged.

## Deferred, and why

- **Hollowing.** Manifold can erode a solid (Minkowski difference), but on real meshes it takes
  minutes and a lot of memory. A reliable result also needs drain holes and wall checks. Deferred
  rather than shipped unreliable.
- **Curved-surface text.** Text is placed on flat spots only. Projecting outlines onto curved
  surfaces needs mesh-following placement and distortion handling; investigated separately.
- **Snap-fits** need mechanical assumptions (material stiffness, deflection) Spoolroom can't
  check.
- **Surface smoothing, intersection analysis, duplicate-geometry removal and improved hole
  repair** are not part of this release.
  - Duplicate vertices are welded whenever a mesh goes through the kernel.
  - Hole repair is v1.8's Repair.
- **Hole diameters and surface-to-surface distances** in Measure: not yet reliable on meshes.
- **Text** covers the Latin characters in the bundled font subsets.

Nothing here implies strength or a physical fit: clearance depends on the printer, the material
and its calibration. Print a small test first.
