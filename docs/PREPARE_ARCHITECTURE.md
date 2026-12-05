# Prepare mode: architecture (Phase 2A)

Prepare is Studio's model workspace (`/studio?mode=prepare`). It lets a user import
STL/OBJ/3MF models, place them on their printer's plate, transform, duplicate, arrange,
measure and check them, and export the result as STL. It reuses the Studio engine
([VIEWER_ARCHITECTURE.md](VIEWER_ARCHITECTURE.md)): the same scene, camera, build volume,
printer profiles and lifecycle.

**Everything is local.** Model files, geometry and transformed meshes never leave the
browser. They are not uploaded and not written to PostgreSQL, Supabase Storage, IndexedDB or
localStorage. Prepare makes no database writes and needed no migration.

## Layers

```
File (local) ──► mesh worker (src/workers/mesh.worker.ts)
                  parse → SHA-256 → weld/analyse → re-centre → display copy if over budget
                  ── transfers ArrayBuffers ──►
PrepareStore (src/studio/prepare/store.ts)                  pure TS, no React, no Three.js
  assets: Map<assetId, MeshAsset>   (immutable, shared by every copy)
  Workspace state + History (src/studio/scene/workspace.ts) (commands, undo/redo, 200 steps)
  plate validation (src/lib/mesh/validate.ts), arrange provider (src/lib/mesh/arrange.ts)
        │ snapshot (useSyncExternalStore)
        ▼
usePrepare (src/studio/prepare/use-prepare.tsx)             React: toolbar, inspector, gizmo
        │ instances + handlers
        ▼
StudioEngine (src/studio/engine/engine.ts) + ModelRenderer (model-renderer.ts)   Three.js
```

### Mesh library: `src/lib/mesh/`

DOM-free and unit-tested; runs in the worker and in Node.

| File | Responsibility |
|---|---|
| `stl.ts` | Binary and ASCII STL. Binary is detected by size (`84 + 50n`), not by the misleading "solid" header. Also the binary writer used for export. |
| `obj.ts` | `v`/`f` lines, polygons fan-triangulated, negative indices. Materials, textures and normals are ignored, with a warning. |
| `zip.ts`, `threemf.ts` | 3MF via a minimal ZIP reader with hard limits: 2000 entries; 512 MB per entry and 1 GiB total; compression ratio ≤ 250; safe paths only. Each entry is inflated into a buffer of the declared size and its CRC32 checked. XML is scanned with bounded regular expressions, not DOM-parsed, and external references are never fetched. Units, build items, components (depth ≤ 8) and 3MF's row-vector matrices are honoured. **Geometry only**: colours, materials, modifiers and slicer settings are ignored, and the UI says so. |
| `analysis.ts` | Weld (open addressing over float bit patterns); open, non-manifold and flipped edges; degenerate and invalid triangles; components (union-find); signed volume (meaningful only when closed); inverted detection; re-centring; display decimation by vertex clustering. |
| `import.ts` | Orchestrates the steps above with the device budget. A model over `maxTriangles` is **refused**, never silently reduced. The display budget is shared across a file's parts. |
| `transform.ts` | Placement in printer coordinates (X right, Y back, Z up), scale → rotate (XYZ Euler) → translate about the mesh's bounding-box centre. Exact transformed bounds come from the distinct-vertex hull. Also: drop to plate, place on face, and baking a transform for export (flipping winding when the determinant is negative). |
| `arrange.ts` | `ArrangeProvider` interface plus a deterministic shelf packer, which reports anything that doesn't fit instead of overlapping it. |
| `validate.ts` | Plate checks: outside XY, too tall, below plate, floating, **bounding-box** overlap ("may overlap"), hidden objects. |
| `repair.ts` | Local repair (v1.8): tolerance weld (≤ 0.01 mm), degenerate and duplicate faces, consistent outward normals, ear-clipped fill of simple holes (≤ 64 edges, near-planar). Returns a new soup and a report of what changed and what wasn't repaired. |
| `overhang.ts` | Orientation metrics (v1.8): overhang area past a threshold (from vertical), support-volume estimate, bed contact, height, centre of mass over the contact hull. |
| `orient.ts` | Auto orient (v1.8): 26 cube directions + 24 largest face-normal clusters + the current orientation, each turned about Z to the smallest footprint that fits; scored per objective. |
| `health.ts` | Mesh health (v1.8): duplicate faces, self-intersections (uniform grid + Möller triangle test, up to 400 000 triangles; coplanar overlaps not counted), zero volume, sampled wall thickness (inward rays). |
| `printability.ts` | Observations from geometry, placement and the selected printer's nozzle and build area, each labelled Geometry (measured) or Estimate (risk), with a linked fix. No score. |

### Store and history

- **Assets.** An asset is the parsed model: full `positions`, optional `preview`, `hull` and
  analysis. Assets are immutable. Entities on the plate reference an asset by id, so a
  duplicate costs one transform, not a geometry copy, on the CPU and on the GPU.
- **Undoable commands.** Every change is a command with `do`/`undo` closures: add or remove
  entities, set transforms, patch (rename, visibility).
- **Gestures.** A gizmo drag is one gesture: `beginGesture` / `updateGesture` / `endGesture`
  coalesce it into a single undo step.
- **Asset lifetime.** Commands record the asset ids they keep alive. `gc()` frees an asset
  only when neither the current state nor any undo/redo step references it. Deleting a model
  therefore keeps its geometry until it falls off the history (200 steps). **Clear plate**
  clears history and frees everything.
- **Snapshots.** The store publishes immutable snapshots: state, selection, bounds, plate
  issues, import jobs, undo/redo labels and a dirty flag. React reads them with
  `useSyncExternalStore`; nothing in React holds geometry.

### Renderer

`ModelRenderer` keeps one `BufferGeometry` per asset (the preview if there is one, otherwise
the full mesh) and one `Mesh` per entity, carrying only its matrix.
- **Geometry.** Position-only buffers with flat shading derived in the fragment shader (no
  normal buffer). The group maps printer space to the scene once (`PRINTER_TO_WORLD`).
- **Appearance.** Modes are solid, wireframe, x-ray and normals. The selection tint and
  bounds box never modify the mesh.
- **Picking.** Raycasting runs on click; hover runs only for the face tool, throttled to one
  pick per frame. See [PREPARE_BENCHMARKS.md](PREPARE_BENCHMARKS.md) for costs.
- **Gizmo.** Three's `TransformControls` is attached to a proxy object, so the gizmo never
  moves the real mesh directly. Its output is mapped back to printer-space transforms, with
  snapping, in printer-axis colours. Orbiting is disabled while dragging.
  - Rotate and scale apply to a single object; a multi-selection gets translate only.

### UI

`studio-shell.tsx` switches between Prepare and Preview (Print is disabled). Prepare has its
own toolbar, header actions, overlays and inspector.
- **Inspector.** On mobile the inspector is a sheet. It holds the object list with
  visibility, select all, clear plate and arrange; numeric position, rotation and scale
  (percentage or millimetres, uniform or per-axis, fit to volume, unit conversion); mesh
  analysis; copies; plate checks; and display mode.
- **Keyboard.** `V M R S F U D A`, Delete, Esc, Cmd/Ctrl + Z / Shift+Z / Y / A / D.
- **Unsaved work.** Leaving with models on the plate asks first (a `beforeunload` handler
  and a confirm on the back link).

## Model preparation (v1.8)

- **Where:** Overhangs in the View menu (with a threshold slider in its legend); Auto orient
  (O) in the tool palette; Print readiness in the object inspector; counts under Details.
- **Workers:** `src/workers/geometry.worker.ts` via `geometry-client.ts`. Health, orientation
  search and repair each run in their own worker (progress, cancel = terminate); orientation
  metrics for the selected object use one persistent worker that keeps each asset's geometry.
  Health is cached per asset, metrics per transform and threshold.
- **Overhang view:** a patch of the standard material that tests each fragment's world-space
  normal against shared uniforms, so rotation and threshold changes recolour without rebuilding.
- **Undo:** Auto orient previews with a gesture and records one "Auto orient" step on Apply;
  repair swaps the asset (`replaceAsset`) as one step, keeping the original for Undo. Both change
  the plate signature, so an earlier slice becomes outdated.

## Model editing and plates (v2.0)

- **Cut** (tool palette, C): a plane placed with the gizmo (move/rotate), by direction presets or
  by position along its normal; one side can be hidden as a preview (clipping). `cutMesh`
  (`src/lib/mesh/edit.ts`) splits crossing faces with edge points computed in a canonical order
  (watertight), chains the cut segments into loops and closes them with caps (outer loops with
  their holes, earcut in the plane), oriented outward on both parts. The plane is moved by
  ≈ 10⁻⁵ of the model size off any vertex so every crossing face splits cleanly. Parts keep
  rotation and scale, are re-centred with their placement preserved, and can be laid on their
  cut faces. A part that isn't closed (an open model) is reported before it is applied.
- **Split into objects** (connected pieces), **mirror** across a plate axis (geometry baked
  through the object's own rotation and scale, winding reversed), **primitive shapes**.
- **Arrange** (`src/lib/mesh/pack.ts`): real projected footprints as row-interval rasters,
  dilated by the gap, packed front-left around the printable area's edges, excluded regions and
  locked objects; optional 45° rotation steps; overflow onto new plates. Never places anything
  outside the printable area.
- **Plates:** `WorkspaceState.plates` / `activePlate`; each object has a `plateId`. The snapshot's
  `meshes` are the active plate's (shown, checked, sliced); `allMeshes` are all of them. Every plate
  keeps its own slice result keyed by its own signature, so editing one plate never outdates
  another. "Slice all plates" slices each in turn after the plate checks; "Download all plates"
  packages each validated G-code unchanged in a stored (uncompressed) ZIP after the same
  experimental confirmation. Undo covers plate add/delete/duplicate/rename/move.
- Edited geometry is a new asset (`<source sha>+cut1`, …) so slices and validation stages never
  mistake it for the original file; the original stays for Undo.

## Guarantees and how they're tested

| Guarantee | Where |
|---|---|
| Model files and geometry never sent anywhere | `tests/e2e/prepare.spec.ts` "privacy and accounting": every request during import, transform and export is checked for a sentinel embedded in the model; localStorage, IndexedDB and Cache Storage are checked too |
| No accounting side effects | same test: the household's print jobs, reservations and ledger rows are unchanged |
| A simplified display copy is never exported | `prepare.spec.ts` large-file test: the exported STL has the full triangle count; unit tests in `mesh.test.ts` |
| Export bakes transforms exactly once and re-imports with identical dimensions | `prepare.spec.ts` export test |
| Untrusted 3MF can't exhaust memory or escape paths | `mesh.test.ts` (ratio, size, entry count, path, CRC cases) |
| No leaks across repeated use | `tests/e2e/studio-lifecycle.spec.ts`: workers, rAF loops, listeners, observers, WebGL contexts and heap over 10 cycles |
| Mobile works | `tests/e2e/mobile.spec.ts` Prepare case (Pixel 7 emulation) |

## Slicing (not in Phase 2A)

The engine-neutral contract that a future engine adapter implements is
`src/lib/slicing/contract.ts`. A request is built only from an asset's full `positions`
(`sliceObjectFrom`), and `validateSliceRequest` rejects anything else. The engine choice and
its evidence are in [SLICER_ENGINE_EVALUATION.md](SLICER_ENGINE_EVALUATION.md). No engine is
bundled, and `slicingProviders` is empty.

## Known limitations

- **3MF is opened as geometry only.** Colours, materials, per-object settings, modifiers and
  slicer project data are ignored; nothing claims compatibility with slicer project settings.
- **Gizmo scope.** Rotate and scale with the gizmo apply to one object at a time; a
  multi-selection can be moved together. Numeric fields act on the primary selection.
- **Per-axis sizes on rotated objects.** W/D/H on a rotated object scale its own axes, not the
  plate's.
- **Overlap checks.** Only bounding boxes are compared: "may overlap" can be a false alarm
  for interlocking shapes.
- **Arrange** is deterministic, not optimal: a greedy front-left placement on a raster
  (0.5–2 mm cells); excluded regions are taken as their bounding boxes.
- **Repair is conservative.** Non-manifold edges, self-intersections and large or irregular
  holes are reported, not fixed; there is no remeshing or boolean repair.
- **Overhang view and metrics are estimates.** They ignore shadowing (one surface over another),
  bridges and the slicer's own support rules; the supports actually generated appear in Preview.
- **Self-intersections** are not checked above 400 000 triangles, and coplanar overlaps aren't
  counted. Wall thickness is sampled (4 000 inward rays) and only on closed meshes.
- **Picking cost.** Picking has no acceleration structure: 40–85 ms per pick at 1–2 M drawn
  triangles. A worker-built BVH is the planned fix.
- **Memory held for undo.** Deleted models stay in memory while undo can still restore them;
  Clear plate frees them.
- **Volume is not filament.** Mesh volume describes the geometry. It is not filament use and
  is never used for accounting; filament comes only from G-code analysis.
