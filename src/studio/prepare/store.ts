import { findFreeSpot, shelfPacker, type ArrangeProvider, type Rect } from "@/lib/mesh/arrange";
import { type ProcessingFailure, workerStartFailure } from "@/lib/diagnostics/processing";
import type { ImportResult, MeshBudget } from "@/lib/mesh/import";
import { type Transform, dropToPlate, matrixOf, placeOnFace, transformedBounds } from "@/lib/mesh/transform";
import type { Bounds, MeshAnalysis, MeshAsset, Vec3 } from "@/lib/mesh/types";
import { type PlateIssue, validatePlate } from "@/lib/mesh/validate";
import { printableArea, type PrinterProfile } from "@/lib/printers/profile";
import {
  type Command, History, type MeshEntity, type Plate, type PlateCalibration, type WorkspaceState, addEntities, addPlate, compound, emptyWorkspace, moveToPlate, patchEntity, plateOf, removeEntities,
  removePlate, renamePlate, setPlateColors, type PlateColors, setPlateMaterials, type PlateMaterials, replaceGeometry, select, selectAll, setTransforms, type VolumeRole, patchModel, VOLUME_LABELS, type ModelPatch,
} from "../scene/workspace";
import type { GeometryProvenance } from "../scene/workspace";
import type { TextDefinition } from "@/lib/solid/text";
import { Euler, Quaternion, Vector3 } from "three";
import { analyzeMesh } from "@/lib/mesh/analysis";
import type { Piece } from "@/lib/mesh/edit";
import { apply3, linearOf } from "@/lib/mesh/overhang";
import { packFootprints } from "@/lib/mesh/pack";
import { shape, type ShapeKind } from "@/lib/mesh/primitives";
import type { MeshWorkerOut } from "./protocol";

/**
 * Prepare mode's in-memory workspace: shared geometry assets, the entities placed on the plate,
 * selection and undo history. React reads immutable snapshots; the engine is told about
 * changes through `subscribe`. Geometry never leaves this object (and the GPU); closing Studio
 * calls `dispose()`, which drops every reference.
 */
export interface ImportJob {
  id: number;
  fileName: string;
  bytes: number;
  phase: string;
  error: string | null;
  /** Why it failed (category, stage, sanitisable detail), for the diagnostic report. */
  failure?: ProcessingFailure | null;
}

export interface PrepareSnapshot {
  version: number;
  state: WorkspaceState;
  /** Objects on the active plate (what is shown, checked and sliced). */
  meshes: MeshEntity[];
  /** Objects on every plate. */
  allMeshes: MeshEntity[];
  /** v2.1: support enforcer/blocker volumes on the active plate, and on every plate (never printed). */
  volumes: MeshEntity[];
  allVolumes: MeshEntity[];
  selected: MeshEntity[];
  bounds: Map<string, Bounds>;
  issues: PlateIssue[];
  jobs: ImportJob[];
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  dirty: boolean;
  /** Last arrange/import message (e.g. objects that didn't fit). */
  notice: { tone: "info" | "warn"; text: string } | null;
}

export interface AssetEvents {
  added(asset: MeshAsset): void;
  removed(assetId: string): void;
}

let seq = 0;
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export class PrepareStore {
  readonly assets = new Map<string, MeshAsset>();
  private state: WorkspaceState = { ...emptyWorkspace(), mode: "prepare" };
  private readonly history = new History(200);
  private listeners = new Set<() => void>();
  private snap: PrepareSnapshot | null = null;
  private version = 0;
  private jobs: ImportJob[] = [];
  private workers = new Map<number, Worker>();
  private jobSeq = 0;
  private dirty = false;
  private notice: PrepareSnapshot["notice"] = null;
  private gesture: Map<string, Transform> | null = null;
  private boundsCache = new Map<string, { t: Transform; a: string; b: Bounds }>();
  private disposed = false;
  /** Room kept free along the bed edges when arranging: the skirt/brim footprint (print settings). */
  private edgeMargin = 0;
  setEdgeMargin(mm: number) {
    this.edgeMargin = Number.isFinite(mm) && mm > 0 ? Math.min(mm, 30) : 0;
  }

  constructor(
    private printer: PrinterProfile,
    private readonly events: AssetEvents,
    private readonly makeWorker: () => Worker = () => new Worker(new URL("../../workers/mesh.worker.ts", import.meta.url), { type: "module" }),
    public arranger: ArrangeProvider = shelfPacker,
  ) {}

  // ---- subscription ---------------------------------------------------------------------
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): PrepareSnapshot => {
    if (this.snap) return this.snap;
    const everything = this.state.entities.filter((e): e is MeshEntity => e.kind === "mesh");
    const allMeshes = everything.filter((m) => !m.role);
    const allVolumes = everything.filter((m) => !!m.role);
    const meshes = allMeshes.filter((m) => plateOf(this.state, m) === this.state.activePlate);
    const volumes = allVolumes.filter((m) => plateOf(this.state, m) === this.state.activePlate);
    const bounds = new Map<string, Bounds>();
    for (const m of [...meshes, ...volumes]) bounds.set(m.id, this.boundsOf(m));
    const issues = validatePlate(meshes.map((m) => ({ id: m.id, name: m.name, bounds: bounds.get(m.id)!, visible: m.visible })), this.printer);
    this.snap = {
      version: this.version, state: this.state, meshes, allMeshes, volumes, allVolumes,
      selected: [...meshes, ...volumes].filter((m) => this.state.selection.includes(m.id)),
      bounds, issues, jobs: this.jobs,
      canUndo: this.history.canUndo, canRedo: this.history.canRedo,
      undoLabel: this.history.nextUndo, redoLabel: this.history.nextRedo,
      dirty: this.dirty, notice: this.notice,
    };
    return this.snap;
  };
  private emit() {
    this.version++;
    this.snap = null;
    for (const l of this.listeners) l();
  }

  setPrinter(p: PrinterProfile) {
    this.printer = p;
    this.emit();
  }

  // ---- geometry helpers -------------------------------------------------------------------
  boundsOf(m: MeshEntity): Bounds {
    const c = this.boundsCache.get(m.id);
    if (c && c.t === m.transform && c.a === m.assetId) return c.b;
    const asset = this.assets.get(m.assetId);
    const b = asset ? transformedBounds(asset.hull, m.transform) : { min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3 };
    this.boundsCache.set(m.id, { t: m.transform, a: m.assetId, b });
    return b;
  }
  entity(id: string) {
    const e = this.state.entities.find((x) => x.id === id);
    return e?.kind === "mesh" ? e : null;
  }
  matrixOf(id: string) {
    const e = this.entity(id);
    return e ? matrixOf(e.transform) : null;
  }
  plateRect(): Rect {
    const a = printableArea(this.printer);
    return { x0: a.minX, y0: a.minY, x1: a.maxX, y1: a.maxY };
  }

  // ---- history ----------------------------------------------------------------------------
  private run(cmd: Command) {
    this.state = this.history.run(this.state, cmd);
    this.dirty = true;
    this.gc();
    this.emit();
  }
  undo = () => {
    if (this.gesture) return;
    this.state = this.history.undo(this.state);
    this.state = { ...this.state, selection: this.state.selection.filter((id) => this.entity(id)) };
    this.gc();
    this.emit();
  };
  redo = () => {
    if (this.gesture) return;
    this.state = this.history.redo(this.state);
    this.gc();
    this.emit();
  };

  /** Frees geometry no entity and no history step can bring back. */
  private gc() {
    const keep = this.history.referencedAssets();
    for (const e of this.state.entities) if (e.kind === "mesh") keep.add(e.assetId);
    for (const id of [...this.assets.keys()]) {
      if (!keep.has(id)) {
        this.assets.delete(id);
        this.events.removed(id);
      }
    }
    for (const id of [...this.boundsCache.keys()]) if (!this.entity(id)) this.boundsCache.delete(id);
  }

  // ---- selection --------------------------------------------------------------------------
  select = (id: string | null, additive = false) => {
    this.state = select(this.state, id, additive);
    this.emit();
  };
  selectAll = () => {
    this.state = selectAll(this.state);
    this.emit();
  };

  // ---- import -----------------------------------------------------------------------------
  import(files: File[], budget: MeshBudget) {
    for (const file of files) {
      const id = ++this.jobSeq;
      this.jobs = [...this.jobs, { id, fileName: file.name, bytes: file.size, phase: "queued", error: null }];
      const w = this.makeWorker();
      this.workers.set(id, w);
      let heard = false;
      const update = (patch: Partial<ImportJob>) => {
        this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
        this.emit();
      };
      w.onmessage = (e: MessageEvent<MeshWorkerOut>) => {
        const m = e.data;
        if (m.jobId !== id || this.disposed) return;
        heard = true;
        if (m.type === "phase") update({ phase: m.phase });
        else if (m.type === "error") {
          this.finishJob(id);
          update({ phase: "error", error: m.message, failure: { category: m.category, message: m.message, stage: m.stage, detail: m.detail } });
        } else {
          this.finishJob(id);
          this.jobs = this.jobs.filter((j) => j.id !== id);
          this.adopt(m.result);
        }
      };
      // An error before the worker's first message means its script never ran (blocked or
      // failed to load): that's not the file's fault and must not be reported as if it were.
      w.onerror = (ev: ErrorEvent | Event) => {
        if (this.disposed) return;
        this.finishJob(id);
        const detail = "message" in ev && ev.message ? `ErrorEvent: ${ev.message}` : `${ev.type} event without message (script blocked or failed to load)`;
        const failure: ProcessingFailure = heard
          ? { category: "internal", stage: "processing", detail, message: "Spoolroom's model importer stopped unexpectedly. The technical details below can help us find out why." }
          : workerStartFailure("worker-start", detail);
        update({ phase: "error", error: failure.message, failure });
      };
      w.onmessageerror = () => {
        if (this.disposed) return;
        this.finishJob(id);
        const failure: ProcessingFailure = { category: "internal", stage: "transferring", detail: "messageerror: the result couldn't be transferred from the worker", message: "The model was read but couldn't be handed to the 3D view. The technical details below can help us find out why." };
        update({ phase: "error", error: failure.message, failure });
      };
      w.postMessage({ jobId: id, file, budget });
    }
    this.emit();
  }
  cancelImport = (id: number) => {
    this.finishJob(id);
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.emit();
  };
  dismissJob = (id: number) => {
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.emit();
  };
  private finishJob(id: number) {
    this.workers.get(id)?.terminate();
    this.workers.delete(id);
  }

  /** Turns a worker result into assets + entities: dropped to the plate, put in free space. */
  adopt(r: ImportResult) {
    const occupied: Rect[] = this.getSnapshot().meshes.filter((m) => m.visible).map((m) => {
      const b = this.boundsOf(m);
      return { x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] };
    });
    const plate = this.plateRect();
    const entities: MeshEntity[] = [];
    const unplaced: string[] = [];
    for (const part of r.parts) {
      const asset: MeshAsset = {
        id: uid("asset"), name: part.name, format: part.format, fileName: r.fileName, sha256: r.sha256, unit: part.unit,
        positions: part.positions, preview: part.preview, hull: part.hull, sourceOffset: part.sourceOffset, analysis: part.analysis,
        warnings: [...r.warnings, ...part.warnings],
      };
      this.assets.set(asset.id, asset);
      this.events.added(asset);
      let t: Transform = dropToPlate(asset.hull, { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] });
      const size = part.analysis.size;
      const spot = findFreeSpot({ w: size[0], d: size[1] }, plate, occupied, 5) ?? null;
      const cx = (plate.x0 + plate.x1) / 2, cy = (plate.y0 + plate.y1) / 2;
      t = { ...t, position: [spot ? spot[0] : cx, spot ? spot[1] : cy, t.position[2]] };
      if (!spot) unplaced.push(asset.name);
      occupied.push({ x0: t.position[0] - size[0] / 2, y0: t.position[1] - size[1] / 2, x1: t.position[0] + size[0] / 2, y1: t.position[1] + size[1] / 2 });
      entities.push({ id: uid("obj"), kind: "mesh", name: this.uniqueName(part.name, entities), format: part.format, assetId: asset.id, visible: true, locked: false, transform: t, sizeMm: size, plateId: this.state.activePlate });
    }
    this.notice = unplaced.length
      ? { tone: "warn", text: `${unplaced.join(", ")} didn't fit next to the other objects and was placed in the middle of the plate. Move or arrange it.` }
      : null;
    this.run(addEntities(entities, `Import ${r.fileName}`));
  }

  private uniqueName(base: string, pending: MeshEntity[] = []) {
    const names = new Set([...this.state.entities.map((e) => e.name), ...pending.map((e) => e.name)]);
    if (!names.has(base)) return base;
    for (let i = 2; ; i++) if (!names.has(`${base} (${i})`)) return `${base} (${i})`;
  }

  // ---- transforms -------------------------------------------------------------------------
  /** Applies new transforms as one undo step. */
  setTransforms(next: Map<string, Transform>, label?: string) {
    if (!next.size) return;
    this.run(setTransforms(this.state, this.withChildren(next), label));
  }

  /** Volumes attached to these objects (v2.1). */
  childrenOf(ids: Iterable<string>): MeshEntity[] {
    const set = new Set(ids);
    return this.state.entities.filter((e): e is MeshEntity => e.kind === "mesh" && !!e.parentId && set.has(e.parentId));
  }
  /**
   * Adds each moved object's volumes, carried along rigidly: child' = M(parent') · M(parent)⁻¹ · M(child).
   */
  private withChildren(next: Map<string, Transform>): Map<string, Transform> {
    const out = new Map(next);
    for (const c of this.childrenOf(next.keys())) {
      if (out.has(c.id)) continue;
      const parent = this.entity(c.parentId!);
      if (!parent) continue;
      const m = matrixOf(next.get(parent.id)!).multiply(matrixOf(parent.transform).invert()).multiply(matrixOf(c.transform));
      const pos = new Vector3(), q = new Quaternion(), sc = new Vector3();
      m.decompose(pos, q, sc);
      const e = new Euler().setFromQuaternion(q, "XYZ");
      out.set(c.id, { position: pos.toArray() as Vec3, rotationDeg: [e.x, e.y, e.z].map((v) => Math.round(((v * 180) / Math.PI) * 1e6) / 1e6) as Vec3, scale: sc.toArray().map((v) => Math.abs(v)) as Vec3 });
    }
    return out;
  }

  /** Live edits during a drag: updates the state without history; `endGesture` records one step. */
  beginGesture(ids: string[]) {
    ids = [...ids, ...this.childrenOf(ids).map((c) => c.id).filter((c) => !ids.includes(c))];
    this.gesture = new Map(ids.flatMap((id) => {
      const e = this.entity(id);
      return e ? [[id, e.transform] as const] : [];
    }));
  }
  updateGesture(next: Map<string, Transform>) {
    if (!this.gesture) return;
    next = this.withChildren(next);
    this.state = { ...this.state, entities: this.state.entities.map((e) => (e.kind === "mesh" && next.has(e.id) && this.gesture!.has(e.id) ? { ...e, transform: next.get(e.id)! } : e)) };
    this.emit();
  }
  endGesture(label = "Move / rotate / scale") {
    const before = this.gesture;
    this.gesture = null;
    if (!before) return;
    const after = new Map<string, Transform>();
    let changed = false;
    for (const [id, t0] of before) {
      const e = this.entity(id);
      if (!e) continue;
      after.set(id, e.transform);
      if (JSON.stringify(e.transform) !== JSON.stringify(t0)) changed = true;
    }
    // Put the state back to "before", then run the command so history has the whole gesture.
    this.state = { ...this.state, entities: this.state.entities.map((e) => (e.kind === "mesh" && before.has(e.id) ? { ...e, transform: before.get(e.id)! } : e)) };
    if (changed) this.run(setTransforms(this.state, after, label));
    else this.emit();
  }

  /** Ends a live preview without recording anything (Auto orient's Cancel). */
  cancelGesture() {
    const before = this.gesture;
    this.gesture = null;
    if (!before) return;
    this.state = { ...this.state, entities: this.state.entities.map((e) => (e.kind === "mesh" && before.has(e.id) ? { ...e, transform: before.get(e.id)! } : e)) };
    this.emit();
  }
  get inGesture() {
    return this.gesture !== null;
  }

  /**
   * Swaps an asset's geometry for every object that uses it (mesh repair) as one undo step. The
   * original asset stays in memory while undo can bring it back. Placement is unchanged: the
   * new geometry is in the same mesh coordinates.
   */
  replaceAsset(oldId: string, next: Omit<MeshAsset, "id">, label: string) {
    const asset: MeshAsset = { ...next, id: uid("asset") };
    this.assets.set(asset.id, asset);
    this.events.added(asset);
    // Repair renumbers triangles: painting on these objects can't follow and is cleared (Undo restores it).
    const painted = new Map(this.state.entities.filter((e): e is MeshEntity => e.kind === "mesh" && e.assetId === oldId && !!e.paint).map((e) => [e.id, e.paint]));
    const swap = (from: string, to: string, paint: boolean) => (st: WorkspaceState): WorkspaceState => ({ ...st, entities: st.entities.map((e) => (e.kind === "mesh" && e.assetId === from ? { ...e, assetId: to, paint: paint ? painted.get(e.id) : undefined } : e)) });
    this.run({ label, assets: [oldId, asset.id], apply: swap(oldId, asset.id, false), revert: swap(asset.id, oldId, true) });
    if (painted.size) this.notify("info", "Painting was cleared: repair changes the model's triangles. Undo brings it back.");
    return asset.id;
  }

  private selectedMeshes() {
    return this.getSnapshot().selected;
  }

  dropToPlate = (ids = this.state.selection) => {
    const next = new Map<string, Transform>();
    for (const id of ids) {
      const e = this.entity(id);
      const a = e && this.assets.get(e.assetId);
      if (e && a) next.set(id, dropToPlate(a.hull, e.transform));
    }
    this.setTransforms(next, "Drop to plate");
  };

  placeOnFace = (id: string, localNormal: Vec3) => {
    const e = this.entity(id);
    const a = e && this.assets.get(e.assetId);
    if (!e || !a) return;
    this.setTransforms(new Map([[id, placeOnFace(a.hull, e.transform, localNormal)]]), "Place on face");
  };

  rotateBy = (axis: 0 | 1 | 2, deg: number, ground = true) => {
    const next = new Map<string, Transform>();
    for (const e of this.selectedMeshes()) {
      const a = this.assets.get(e.assetId);
      if (!a) continue;
      const rot: Vec3 = [...e.transform.rotationDeg];
      rot[axis] = norm(rot[axis] + deg);
      const t: Transform = { ...e.transform, rotationDeg: rot };
      next.set(e.id, ground ? dropToPlate(a.hull, t) : t);
    }
    this.setTransforms(next, `Rotate ${deg > 0 ? "+" : ""}${deg}° ${"XYZ"[axis]}`);
  };

  centreOnPlate = () => {
    const p = this.plateRect();
    const next = new Map<string, Transform>();
    const sel = this.selectedMeshes();
    if (!sel.length) return;
    // Keep relative positions of a multi-selection: centre the group's bounds.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const e of sel) {
      const b = this.boundsOf(e);
      minX = Math.min(minX, b.min[0]); maxX = Math.max(maxX, b.max[0]);
      minY = Math.min(minY, b.min[1]); maxY = Math.max(maxY, b.max[1]);
    }
    const dx = (p.x0 + p.x1) / 2 - (minX + maxX) / 2, dy = (p.y0 + p.y1) / 2 - (minY + maxY) / 2;
    for (const e of sel) next.set(e.id, { ...e.transform, position: [e.transform.position[0] + dx, e.transform.position[1] + dy, e.transform.position[2]] });
    this.setTransforms(next, "Centre on plate");
  };

  resetTransform = (part: "position" | "rotation" | "scale" | "all") => {
    const next = new Map<string, Transform>();
    for (const e of this.selectedMeshes()) {
      const a = this.assets.get(e.assetId);
      if (!a) continue;
      let t = { ...e.transform };
      if (part === "rotation" || part === "all") t.rotationDeg = [0, 0, 0];
      if (part === "scale" || part === "all") t.scale = [1, 1, 1];
      t = dropToPlate(a.hull, t);
      if (part === "position" || part === "all") {
        const p = this.plateRect();
        t = { ...t, position: [(p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, t.position[2]] };
      }
      next.set(e.id, t);
    }
    this.setTransforms(next, part === "all" ? "Reset transform" : `Reset ${part}`);
  };

  /** Uniformly scales so the selection fits the build volume (never enlarges). */
  fitToVolume = () => {
    const next = new Map<string, Transform>();
    const area = this.plateRect();
    for (const e of this.selectedMeshes()) {
      const a = this.assets.get(e.assetId);
      if (!a) continue;
      const b = this.boundsOf(e);
      const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
      const k = Math.min(1, (area.x1 - area.x0 - 2) / size[0], (area.y1 - area.y0 - 2) / size[1], (this.printer.maxZ - 1) / size[2]);
      if (k >= 1) continue;
      next.set(e.id, dropToPlate(a.hull, { ...e.transform, scale: e.transform.scale.map((s) => s * k) as Vec3 }));
    }
    this.setTransforms(next, "Fit to build volume");
  };

  /** Converts units (STL/OBJ carry none): multiplies the scale, keeps the object on the plate. */
  convertUnits = (factor: number) => {
    const next = new Map<string, Transform>();
    for (const e of this.selectedMeshes()) {
      const a = this.assets.get(e.assetId);
      if (a) next.set(e.id, dropToPlate(a.hull, { ...e.transform, scale: e.transform.scale.map((s) => s * factor) as Vec3 }));
    }
    this.setTransforms(next, factor > 1 ? `Units ×${factor}` : `Units ÷${Math.round(1 / factor)}`);
  };

  // ---- objects ----------------------------------------------------------------------------
  deleteSelected = () => this.deleteIds(this.state.selection);
  /** Deleting an object deletes its support volumes too (one undo step). */
  deleteIds = (ids: string[]) => {
    if (!ids.length) return;
    const all = [...new Set([...ids, ...this.childrenOf(ids).map((c) => c.id)])];
    this.run(removeEntities(this.state, all));
  };
  rename = (id: string, name: string) => {
    const n = name.trim().slice(0, 80);
    if (n && this.entity(id)?.name !== n) this.run(patchEntity(this.state, id, { name: n }, "Rename"));
  };
  setVisible = (id: string, visible: boolean) => this.run(patchEntity(this.state, id, { visible }, visible ? "Show" : "Hide"));

  /** Duplicates the selection `copies` times; copies share the original's geometry. */
  duplicate = (copies = 1) => {
    const sel = this.selectedMeshes();
    if (!sel.length || copies < 1) return;
    const plate = this.plateRect();
    const occupied: Rect[] = this.getSnapshot().meshes.filter((m) => m.visible).map((m) => {
      const b = this.boundsOf(m);
      return { x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] };
    });
    const out: MeshEntity[] = [];
    const unplaced: string[] = [];
    for (let c = 0; c < Math.min(copies, 100); c++) {
      for (const e of sel) {
        const b = this.boundsOf(e);
        const w = b.max[0] - b.min[0], d = b.max[1] - b.min[1];
        const spot = findFreeSpot({ w, d }, plate, occupied, 5);
        const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
        const [x, y] = spot ?? [cx + 10 * (c + 1), cy + 10 * (c + 1)];
        if (!spot) unplaced.push(e.name);
        occupied.push({ x0: x - w / 2, y0: y - d / 2, x1: x + w / 2, y1: y + d / 2 });
        const copy: MeshEntity = {
          ...e, id: uid("obj"), name: this.uniqueName(e.name.replace(/ \(\d+\)$/, ""), out),
          transform: { ...e.transform, position: [e.transform.position[0] + (x - cx), e.transform.position[1] + (y - cy), e.transform.position[2]] },
        };
        out.push(copy);
        // Its support volumes come along, offset the same way.
        for (const c of this.childrenOf([e.id])) out.push({ ...c, id: uid("vol"), parentId: copy.id, transform: { ...c.transform, position: [c.transform.position[0] + (x - cx), c.transform.position[1] + (y - cy), c.transform.position[2]] } });
      }
    }
    this.notice = unplaced.length ? { tone: "warn", text: `No free space for ${unplaced.length} cop${unplaced.length === 1 ? "y" : "ies"}; they were offset and overlap. Arrange or remove them.` } : null;
    this.run(addEntities(out, out.length === 1 ? `Duplicate ${sel[0].name}` : `Duplicate ×${out.length}`));
  };

  /**
   * Arranges the active plate by real footprints (src/lib/mesh/pack.ts): visible objects, or the
   * selection; locked objects stay put. With `overflow`, what doesn't fit moves to new plates
   * (one undo step); otherwise it stays where it was and is named.
   */
  arrange = (spacing = 6, onlySelection = false, opts: { allowRotation?: boolean; overflow?: boolean } = {}) => {
    const snap = this.getSnapshot();
    const vis = snap.meshes.filter((m) => m.visible);
    const targets = new Set((onlySelection && snap.selected.length ? snap.selected : vis).map((m) => m.id));
    const area = printableArea(this.printer);
    const run = (list: MeshEntity[]) => packFootprints(list.map((m) => {
      const a = this.assets.get(m.assetId)!;
      return { id: m.id, positions: a.preview ?? a.positions, lin: linearOf(m.transform.rotationDeg, m.transform.scale), locked: m.locked || !targets.has(m.id), at: [m.transform.position[0], m.transform.position[1]] as [number, number] };
    }), { area: { x0: area.minX + this.edgeMargin, y0: area.minY + this.edgeMargin, x1: area.maxX - this.edgeMargin, y1: area.maxY - this.edgeMargin }, excluded: this.printer.excluded ?? [], spacing, allowRotation: !!opts.allowRotation });
    const placedTransform = (m: MeshEntity, pl: { x: number; y: number; rotZ: number }) => {
      let t = m.transform;
      if (pl.rotZ) {
        const q = new Quaternion().setFromEuler(new Euler(...(t.rotationDeg.map((d) => (d * Math.PI) / 180) as Vec3), "XYZ"));
        q.premultiply(new Quaternion().setFromAxisAngle({ x: 0, y: 0, z: 1 } as never, (pl.rotZ * Math.PI) / 180));
        const e = new Euler().setFromQuaternion(q, "XYZ");
        t = { ...t, rotationDeg: [e.x, e.y, e.z].map((v) => Math.round(((v * 180) / Math.PI) * 1e4) / 1e4) as Vec3 };
      }
      return { ...t, position: [pl.x, pl.y, t.position[2]] as Vec3 };
    };
    const res = run(vis);
    const next = new Map<string, Transform>();
    for (const m of vis) {
      const pl = res.placed.get(m.id);
      if (pl) next.set(m.id, placedTransform(m, pl));
    }
    const cmds: Command[] = [];
    if (next.size) cmds.push(setTransforms(this.state, this.withChildren(next), "Arrange"));
    let leftover = vis.filter((m) => res.unplaced.includes(m.id));
    let newPlates = 0;
    if (opts.overflow && leftover.length) {
      // Fill new plates in turn with what didn't fit.
      let state = cmds.reduce((st, c) => c.apply(st), this.state);
      for (let guard = 0; leftover.length && guard < 50; guard++) {
        const r = run(leftover.map((m) => ({ ...m, locked: false })));
        if (!r.placed.size) break;
        const plate = this.newPlate(state);
        const add = addPlate(plate);
        state = add.apply(state);
        const moved = leftover.filter((m) => r.placed.has(m.id));
        const mt = this.withChildren(new Map(moved.map((m) => [m.id, placedTransform(m, r.placed.get(m.id)!)])));
        const mv = moveToPlate(state, [...mt.keys()], plate.id, mt);
        state = mv.apply(state);
        cmds.push(add, mv);
        newPlates++;
        leftover = leftover.filter((m) => !r.placed.has(m.id));
      }
    }
    const names = leftover.map((m) => m.name);
    // Say why: an object larger than the printable area (in any orientation arrange may use)
    // never fits, whatever else is on the plate.
    const W = area.maxX - area.minX - 2 * this.edgeMargin, D = area.maxY - area.minY - 2 * this.edgeMargin;
    const tooLarge = leftover.map((m) => {
      const b = this.boundsOf(m);
      const w = b.max[0] - b.min[0], d = b.max[1] - b.min[1];
      const fits = (w <= W && d <= D) || (!!opts.allowRotation && d <= W && w <= D);
      return fits ? null : `${m.name}: Larger than the printable area (${w.toFixed(1)} × ${d.toFixed(1)} mm on a ${(area.maxX - area.minX).toFixed(0)} × ${(area.maxY - area.minY).toFixed(0)} mm plate). Scale it down or cut it.`;
    }).filter(Boolean);
    this.notice = names.length
      ? { tone: "warn", text: `${names.length} object(s) don't fit on the plate${opts.overflow ? " even on their own" : ""} and were left where they were: ${names.join(", ")}.${tooLarge.length ? ` ${tooLarge.join(" ")}` : ""}${opts.overflow ? "" : " Use “Arrange onto more plates”, cut them, or scale them down."}` }
      : { tone: "info", text: `Arranged ${vis.length - names.length} object(s) by footprint, ${spacing} mm apart${opts.allowRotation ? ", rotating where it helps" : ""}${newPlates ? `, onto ${newPlates} new plate${newPlates === 1 ? "" : "s"}` : ""}.` };
    if (cmds.length) {
      const keep = this.state.activePlate;
      this.run(compound(newPlates ? "Arrange onto plates" : "Arrange", cmds));
      // Stay on the plate being arranged.
      this.state = { ...this.state, activePlate: keep };
      this.emit();
    } else this.emit();
  };

  // ---- v2.0: plates ---------------------------------------------------------------------------
  private newPlate(st = this.state): Plate {
    let n = st.plates.length + 1;
    while (st.plates.some((p) => p.name === `Plate ${n}`)) n++;
    return { id: uid("plate"), name: `Plate ${n}` };
  }
  setActivePlate = (id: string) => {
    if (this.gesture || !this.state.plates.some((p) => p.id === id) || id === this.state.activePlate) return;
    this.state = { ...this.state, activePlate: id, selection: [] };
    this.emit();
  };
  addPlate = () => this.run(addPlate(this.newPlate()));
  renamePlate = (id: string, name: string) => {
    const n = name.trim().slice(0, 40);
    if (n && this.state.plates.find((p) => p.id === id)?.name !== n) this.run(renamePlate(this.state, id, n));
  };
  /** v2.7.1: a plate's colour changes (sorted by height; an empty list clears them). Undoable. */
  setPlateColors = (id: string, colors: PlateColors | undefined, label = "Colour changes") => {
    const sorted = colors ? { ...colors, changes: [...colors.changes].sort((a, b) => a.z - b.z) } : undefined;
    if (JSON.stringify(this.state.plates.find((p) => p.id === id)?.colors ?? null) === JSON.stringify(sorted?.changes.length ? sorted : null)) return;
    this.run(setPlateColors(this.state, id, sorted, label));
  };
  /** v2.7.2: a plate's automatic materials and purge settings (undefined clears them). Undoable. */
  setPlateMaterials = (id: string, materials: PlateMaterials | undefined, label = "Materials") => {
    if (JSON.stringify(this.state.plates.find((p) => p.id === id)?.materials ?? null) === JSON.stringify(materials ?? null)) return;
    this.run(setPlateMaterials(this.state, id, materials, label));
  };
  /** v2.7.2: assigns a material slot to objects and parts (slot 1 = the default) as one step. */
  assignSlot = (ids: string[], slot: number) => {
    const targets = this.state.entities.filter((e): e is MeshEntity => e.kind === "mesh" && ids.includes(e.id) && (!e.role || e.role === "part") && (e.slot ?? 1) !== slot);
    if (!targets.length) return;
    const cmds = targets.map((e) => patchModel(this.state, e.id, { slot: slot > 1 ? slot : undefined }, "Assign material"));
    this.run(compound(targets.length === 1 ? `Material ${slot}: ${targets[0].name}` : `Material ${slot}: ${targets.length} objects`, cmds));
  };
  deletePlate = (id: string) => {
    if (this.state.plates.length > 1) this.run(removePlate(this.state, id));
  };
  /** Copies a plate and its objects (sharing their geometry). */
  duplicatePlate = (id: string) => {
    const src = this.state.plates.find((p) => p.id === id);
    if (!src) return;
    const plate: Plate = { id: uid("plate"), name: this.uniquePlateName(`${src.name} copy`) };
    const copies: MeshEntity[] = this.getSnapshot().allMeshes.filter((m) => plateOf(this.state, m) === id).map((m) => ({ ...m, id: uid("obj"), plateId: plate.id }));
    const idx = this.state.plates.findIndex((p) => p.id === id) + 1;
    this.run(compound(`Duplicate ${src.name}`, [addPlate(plate, idx), addEntities(copies, "copies")]));
  };
  private uniquePlateName(base: string) {
    const names = new Set(this.state.plates.map((p) => p.name));
    if (!names.has(base)) return base;
    for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
  }
  /** Moves objects to another plate, into free space there where possible. */
  moveToPlate = (ids: string[], plateId: string) => {
    if (!ids.length || !this.state.plates.some((p) => p.id === plateId)) return;
    const plate = this.plateRect();
    const occupied: Rect[] = this.getSnapshot().allMeshes.filter((m) => plateOf(this.state, m) === plateId && m.visible).map((m) => {
      const b = this.boundsOf(m);
      return { x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] };
    });
    const ts = new Map<string, Transform>();
    for (const id of ids) {
      const e = this.entity(id);
      if (!e) continue;
      const b = this.boundsOf(e);
      const w = b.max[0] - b.min[0], d = b.max[1] - b.min[1];
      const spot = findFreeSpot({ w, d }, plate, occupied, 5);
      if (!spot) continue;
      const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
      ts.set(id, { ...e.transform, position: [e.transform.position[0] + spot[0] - cx, e.transform.position[1] + spot[1] - cy, e.transform.position[2]] });
      occupied.push({ x0: spot[0] - w / 2, y0: spot[1] - d / 2, x1: spot[0] + w / 2, y1: spot[1] + d / 2 });
    }
    const kids = this.childrenOf(ids).map((c) => c.id);
    this.run(moveToPlate(this.state, [...ids, ...kids], plateId, this.withChildren(ts)));
  };

  // ---- v2.0: geometry edits ------------------------------------------------------------------
  /** A new asset from edited geometry, carrying the source's provenance. */
  private derivedAsset(src: MeshAsset, positions: Float32Array, hull: Float32Array, analysis: MeshAnalysis, name: string, edit: string): MeshAsset {
    const asset: MeshAsset = {
      id: uid("asset"), name, format: src.format, fileName: src.fileName, sha256: `${src.sha256}+${edit}`, unit: src.unit,
      positions, preview: null, hull, sourceOffset: src.sourceOffset, analysis,
      warnings: src.warnings.filter((w) => !/^Repaired/.test(w)),
    };
    this.assets.set(asset.id, asset);
    this.events.added(asset);
    return asset;
  }

  /**
   * Replaces an object with pieces of it (cut, split): each piece keeps the object's rotation
   * and scale, sits where it was in the object, and is dropped to the plate; `layFlat` turns a
   * piece so the given face (mesh coordinates) rests on the plate. Pieces that would overlap are
   * moved into free space. One undo step.
   */
  replaceWithPieces = (entityId: string, pieces: { piece: Piece; name: string; layFlat?: Vec3 }[], label: string, edit: string, opts: { keepPlacement?: boolean; provenance?: GeometryProvenance; loose?: { piece: Piece; name: string }[] } = {}) => {
    const e = this.entity(entityId);
    const src = e && this.assets.get(e.assetId);
    if (!e || !src || !pieces.length) return [];
    const lin = linearOf(e.transform.rotationDeg, e.transform.scale);
    const plate = this.plateRect();
    const occupied: Rect[] = this.getSnapshot().meshes.filter((m) => m.visible && m.id !== entityId).map((m) => {
      const b = this.boundsOf(m);
      return { x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] };
    });
    const out: MeshEntity[] = [];
    pieces.forEach(({ piece, name, layFlat }, i) => {
      const asset = this.derivedAsset(src, piece.positions, piece.hull, piece.analysis, name, `${edit}${i + 1}`);
      const off = apply3(lin, ...piece.offset);
      let t: Transform = { ...e.transform, position: [e.transform.position[0] + off[0], e.transform.position[1] + off[1], e.transform.position[2] + off[2]] };
      // Split keeps every piece exactly where it was (the model looks the same).
      if (!opts.keepPlacement) t = layFlat ? placeOnFace(asset.hull, t, layFlat) : dropToPlate(asset.hull, t);
      let b = transformedBounds(asset.hull, t);
      const overlaps = !opts.keepPlacement && occupied.some((r) => b.min[0] < r.x1 && b.max[0] > r.x0 && b.min[1] < r.y1 && b.max[1] > r.y0);
      if (overlaps) {
        const w = b.max[0] - b.min[0], d = b.max[1] - b.min[1];
        const spot = findFreeSpot({ w, d }, plate, occupied, 5);
        if (spot) {
          const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
          t = { ...t, position: [t.position[0] + spot[0] - cx, t.position[1] + spot[1] - cy, t.position[2]] };
          b = transformedBounds(asset.hull, t);
        }
      }
      occupied.push({ x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] });
      // Pieces keep the object's settings; painting, height ranges and a layer profile belonged to the whole object and are not carried over.
      out.push({ ...e, id: uid("obj"), name: this.uniqueName(name, out), assetId: asset.id, transform: t, sizeMm: piece.analysis.size, paint: undefined, ranges: undefined, layerProfile: undefined, text: undefined, ...(opts.provenance ? { provenance: opts.provenance } : {}) });
    });
    // v2.11: separate parts made with the pieces (dowels): millimetres, no rotation or scale.
    (opts.loose ?? []).forEach(({ piece, name }, i) => {
      const asset = this.derivedAsset(src, piece.positions, piece.hull, piece.analysis, name, `${edit}-part${i + 1}`);
      let t = dropToPlate(asset.hull, { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] });
      const size = piece.analysis.size;
      const spot = findFreeSpot({ w: size[0], d: size[1] }, plate, occupied, 4);
      if (spot) t = { ...t, position: [spot[0], spot[1], t.position[2]] };
      const b = transformedBounds(asset.hull, t);
      occupied.push({ x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] });
      out.push({ ...e, id: uid("obj"), name: this.uniqueName(name, out), assetId: asset.id, transform: t, sizeMm: size, paint: undefined, ranges: undefined, layerProfile: undefined, overrides: undefined, text: undefined, provenance: { op: "connectors", from: [e.name], detail: "Separate dowel" } });
    });
    if (e.paint || e.ranges?.length || e.layerProfile?.length) this.notify("info", "The pieces don't keep the object's painting, height ranges or layer profile (Undo brings them back).");
    // The object's volumes (supports, parts, modifiers) belonged to the old geometry: they go (Undo brings them back).
    this.run(compound(label, [removeEntities(this.state, [entityId, ...this.childrenOf([entityId]).map((c) => c.id)]), addEntities(out, label)]));
    return out.map((x) => x.id);
  };

  /**
   * v2.11: replaces objects with one new object made from them (boolean result, embossed or
   * engraved text). `piece` is in printer coordinates (its offset is where it goes). The first id
   * is the primary object: its settings, plate and material stay; painting, height ranges and a
   * layer profile belonged to the old geometry and go (the panel says so before applying). One
   * undo step; every slice of the plate becomes outdated like any geometry change.
   */
  replaceWithWorld = (ids: string[], piece: Piece, name: string, label: string, edit: string, extra: { provenance: GeometryProvenance; text?: TextDefinition }) => {
    const e = this.entity(ids[0]);
    const src = e && this.assets.get(e.assetId);
    if (!e || !src) return null;
    const asset = this.derivedAsset(src, piece.positions, piece.hull, piece.analysis, name, edit);
    let t: Transform = { position: [...piece.offset] as Vec3, rotationDeg: [0, 0, 0], scale: [1, 1, 1] };
    t = dropToPlate(asset.hull, t);
    const next: MeshEntity = { ...e, id: uid("obj"), name: ids.some((id) => this.entity(id)?.name === name) ? name : this.uniqueName(name), assetId: asset.id, transform: t, sizeMm: piece.analysis.size, paint: undefined, ranges: undefined, layerProfile: undefined, provenance: extra.provenance, text: extra.text };
    const remove = [...new Set(ids)].flatMap((id) => [id, ...this.childrenOf([id]).map((c) => c.id)]);
    this.run(compound(label, [removeEntities(this.state, remove), addEntities([next], label)]));
    return next.id;
  };

  /** v2.11: a new standalone object from generated geometry (text), placed in free space. */
  addMade = (name: string, piece: Piece, key: string, extra: { provenance: GeometryProvenance; text?: TextDefinition }) => {
    const asset: MeshAsset = { id: uid("asset"), name, format: "generated", fileName: `${name} (made in Studio)`, sha256: `made:${key}`.slice(0, 128), unit: "mm", positions: piece.positions, preview: null, hull: piece.hull, sourceOffset: [0, 0, 0], analysis: piece.analysis, warnings: [] };
    this.assets.set(asset.id, asset);
    this.events.added(asset);
    this.adoptAsset(asset, extra);
  };

  /**
   * v2.11: new geometry for one object with different triangles (simplification): it keeps its
   * place and settings; painting goes (it belonged to the old triangles).
   */
  replaceTopology = (entityId: string, positions: Float32Array, label: string, edit: string, provenance: GeometryProvenance) => {
    const e = this.entity(entityId);
    const src = e && this.assets.get(e.assetId);
    if (!e || !src) return;
    const { analysis, hull } = analyzeMesh(positions);
    const asset = this.derivedAsset(src, positions, hull, analysis, src.name, edit);
    this.run(replaceGeometry(this.state, new Map([[entityId, { assetId: asset.id, transform: dropToPlate(hull, e.transform), sizeMm: analysis.size, paint: undefined, provenance }]]), label));
  };

  /** Swaps one object's geometry (mirror) keeping its place; copies keep the original. */
  replaceGeometry = (entityId: string, positions: Float32Array, label: string, edit: string) => {
    const e = this.entity(entityId);
    const src = e && this.assets.get(e.assetId);
    if (!e || !src) return;
    const { analysis, hull } = analyzeMesh(positions, src.analysis.invalidTriangles);
    const asset = this.derivedAsset(src, positions, hull, analysis, src.name, edit);
    // Mirroring keeps every triangle's index, so painting stays on the same faces. Upside down
    // (Z), height ranges flip with the model and a manual layer profile no longer fits.
    const flip = edit === "mirrorz" && (e.ranges?.length || e.layerProfile?.length);
    const h = this.boundsOf(e).max[2] - this.boundsOf(e).min[2];
    const extra = flip ? { ranges: e.ranges?.map((r) => ({ ...r, min: Math.max(0, +(h - r.max).toFixed(3)), max: +(h - r.min).toFixed(3) })), layerProfile: undefined } : {};
    this.run(replaceGeometry(this.state, new Map([[entityId, { assetId: asset.id, transform: dropToPlate(hull, e.transform), sizeMm: analysis.size, ...extra }]]), label));
    if (flip && e.layerProfile?.length) this.notify("info", "The layer profile was reset: it doesn't fit the model upside down.");
  };

  /**
   * Adds a calibration test (v2.3) on a new plate of its own: the generated model in the middle,
   * the plate named after the test. One undo step removes both.
   */
  addCalibrationPlate = (name: string, positions: Float32Array, cal: Omit<PlateCalibration, "objectId">) => {
    const { analysis, hull } = analyzeMesh(positions);
    const asset: MeshAsset = { id: uid("asset"), name, format: "generated", fileName: `${name} (generated)`, sha256: `calibration:${cal.kind}:${JSON.stringify(cal.params)}`, unit: "mm", positions, preview: null, hull, sourceOffset: [0, 0, 0], analysis, warnings: [] };
    this.assets.set(asset.id, asset);
    this.events.added(asset);
    const objectId = uid("obj");
    const plate: Plate = { id: uid("plate"), name: this.uniquePlateName(name), calibration: { ...cal, objectId } };
    const r = this.plateRect();
    const t0 = dropToPlate(hull, { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] });
    const obj: MeshEntity = { id: objectId, kind: "mesh", name, format: "generated", assetId: asset.id, visible: true, locked: false, transform: { ...t0, position: [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, t0.position[2]] }, sizeMm: analysis.size, plateId: plate.id };
    this.run(compound(`Add ${name}`, [addPlate(plate), addEntities([obj], name)]));
    return plate.id;
  };

  /** Adds a primitive shape (generated locally) to the active plate. */
  addShape = (kind: ShapeKind, size = 20) => {
    const positions = shape(kind, size);
    const { analysis, hull } = analyzeMesh(positions);
    const name = kind[0].toUpperCase() + kind.slice(1);
    const asset: MeshAsset = { id: uid("asset"), name, format: "generated", fileName: `${name} (generated)`, sha256: `shape:${kind}:${size}`, unit: "mm", positions, preview: null, hull, sourceOffset: [0, 0, 0], analysis, warnings: [] };
    this.assets.set(asset.id, asset);
    this.events.added(asset);
    this.adoptAsset(asset);
  };
  /** A procedurally generated model (lesson practice models, Spoolroom Learn). */
  addGenerated = (name: string, positions: Float32Array, key: string) => {
    const { analysis, hull } = analyzeMesh(positions);
    const asset: MeshAsset = { id: uid("asset"), name, format: "generated", fileName: `${name} (practice model)`, sha256: `practice:${key}`, unit: "mm", positions, preview: null, hull, sourceOffset: [0, 0, 0], analysis, warnings: [] };
    this.assets.set(asset.id, asset);
    this.events.added(asset);
    this.adoptAsset(asset);
  };
  private adoptAsset(asset: MeshAsset, extra: Partial<Pick<MeshEntity, "provenance" | "text">> = {}) {
    const plate = this.plateRect();
    const occupied: Rect[] = this.getSnapshot().meshes.filter((m) => m.visible).map((m) => {
      const b = this.boundsOf(m);
      return { x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] };
    });
    const t0 = dropToPlate(asset.hull, { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] });
    const size = asset.analysis.size;
    const spot = findFreeSpot({ w: size[0], d: size[1] }, plate, occupied, 5) ?? [(plate.x0 + plate.x1) / 2, (plate.y0 + plate.y1) / 2];
    this.run(addEntities([{ id: uid("obj"), kind: "mesh", name: this.uniqueName(asset.name), format: asset.format, assetId: asset.id, visible: true, locked: false, transform: { ...t0, position: [spot[0], spot[1], t0.position[2]] }, sizeMm: size, plateId: this.state.activePlate, ...extra }], `Add ${asset.name}`));
  }

  /**
   * Adds a volume to an object: a support enforcer or blocker (v2.1), a part, negative volume or
   * modifier (v2.6). A box, cylinder or sphere centred on the object, half its size, on its plate.
   * It follows the object; only parts print, the others shape or tune the print.
   */
  addVolume = (parentId: string, role: VolumeRole, kind: "cube" | "cylinder" | "sphere") => {
    const parent = this.entity(parentId);
    if (!parent || parent.role) return null;
    const b = this.boundsOf(parent);
    const size: Vec3 = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
    const positions = shape(kind, 20);
    const { analysis, hull } = analyzeMesh(positions);
    const label = VOLUME_LABELS[role];
    const asset: MeshAsset = { id: uid("asset"), name: label, format: "generated", fileName: `${label} (${kind})`, sha256: `volume:${kind}`, unit: "mm", positions, preview: null, hull, sourceOffset: [0, 0, 0], analysis, warnings: [] };
    this.assets.set(asset.id, asset);
    this.events.added(asset);
    const s = size.map((v) => Math.max(2, v / 2) / 20) as Vec3;
    const vol: MeshEntity = {
      id: uid("vol"), kind: "mesh", name: `${label} · ${parent.name}`, format: "generated", assetId: asset.id, visible: true, locked: false,
      transform: { position: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2], rotationDeg: [0, 0, 0], scale: s },
      sizeMm: [20, 20, 20], plateId: plateOf(this.state, parent), role, parentId,
    };
    this.run(addEntities([vol], `Add ${label.toLowerCase()}`));
    return vol.id;
  };
  /** v2.1 name, kept for callers. */
  addSupportVolume = (parentId: string, role: VolumeRole, kind: "cube" | "cylinder") => this.addVolume(parentId, role, kind);

  /**
   * Makes another object a volume of `parentId` (an imported mesh as a part, modifier or
   * negative volume): it keeps its place and geometry; what only an object has (height ranges,
   * layer profile, and painting unless it becomes a part) is dropped. One undo step.
   */
  attachAs = (childId: string, parentId: string, role: VolumeRole) => {
    const child = this.entity(childId), parent = this.entity(parentId);
    if (!child || !parent || child.role || parent.role || childId === parentId || this.childrenOf([childId]).length) return false;
    const label = VOLUME_LABELS[role];
    this.run(patchModel(this.state, childId, {
      role, parentId, plateId: plateOf(this.state, parent), name: `${label} · ${child.name}`, ranges: undefined, layerProfile: undefined,
      ...(role === "part" ? {} : { paint: undefined }), ...(role === "part" || role === "modifier" ? {} : { overrides: undefined }),
    }, `Make ${child.name} a ${label.toLowerCase()}`));
    return true;
  };

  /** Makes a part an object of its own again (other volumes only exist inside an object). */
  detach = (id: string) => {
    const e = this.entity(id);
    if (!e || e.role !== "part") return;
    this.run(patchModel(this.state, id, { role: undefined, parentId: undefined, name: e.name.replace(/^Part · /, "") }, "Detach part"));
  };

  /** Changes what a volume does; settings and painting stay only where the new role takes them. */
  setVolumeRole = (id: string, role: VolumeRole) => {
    const e = this.entity(id);
    if (!e?.role || e.role === role) return;
    const label = VOLUME_LABELS[role];
    const parent = e.parentId ? this.entity(e.parentId) : null;
    this.run(patchModel(this.state, id, {
      role, name: `${label} · ${parent?.name ?? ""}`,
      ...(role === "part" ? {} : { paint: undefined }), ...(role === "part" || role === "modifier" ? {} : { overrides: undefined }),
    }, `Make ${label.toLowerCase()}`));
  };

  /** v2.6 model fields (settings, ranges, layer profile, painting) as one undo step. */
  setModel = (id: string, patch: ModelPatch, label: string) => {
    if (!this.entity(id)) return;
    this.run(patchModel(this.state, id, patch, label));
  };

  setLocked = (id: string, locked: boolean) => this.run(patchEntity(this.state, id, { locked }, locked ? "Lock" : "Unlock"));

  notify = (tone: "info" | "warn", text: string) => {
    this.notice = { tone, text };
    this.emit();
  };

  clearNotice = () => {
    this.notice = null;
    this.emit();
  };

  analysisOf(id: string): MeshAnalysis | null {
    const e = this.entity(id);
    return (e && this.assets.get(e.assetId)?.analysis) ?? null;
  }

  // ---- v2.5: projects ----------------------------------------------------------------------------
  /** The workspace and the geometry it uses (for saving a project). */
  exportWorkspace(): { plates: Plate[]; activePlate: string; objects: MeshEntity[]; assets: MeshAsset[] } {
    const objects = this.state.entities.filter((e): e is MeshEntity => e.kind === "mesh");
    const used = new Set(objects.map((o) => o.assetId));
    return { plates: this.state.plates, activePlate: this.state.activePlate, objects, assets: [...this.assets.values()].filter((a) => used.has(a.id)) };
  }
  /**
   * Replaces the workspace with a project's (after the person chose to open it). Each asset is
   * handed to the renderer once; history starts fresh (an opened project can't undo into the
   * previous one).
   */
  loadWorkspace(w: { plates: Plate[]; activePlate: string; objects: MeshEntity[]; assets: MeshAsset[] }) {
    for (const id of [...this.workers.keys()]) this.finishJob(id);
    this.jobs = [];
    this.history.clear();
    this.gesture = null;
    for (const id of [...this.assets.keys()]) { this.assets.delete(id); this.events.removed(id); }
    this.boundsCache.clear();
    for (const a of w.assets) { this.assets.set(a.id, a); this.events.added(a); }
    this.state = { mode: "prepare", entities: w.objects, selection: [], plates: w.plates.length ? w.plates : emptyWorkspace().plates, activePlate: w.activePlate };
    this.dirty = false;
    this.notice = null;
    this.emit();
  }
  /** After saving: nothing unsaved. */
  markSaved() {
    this.dirty = false;
    this.emit();
  }

  /** Clears the whole workspace (after the user confirmed). */
  clear() {
    for (const id of [...this.workers.keys()]) this.finishJob(id);
    this.jobs = [];
    this.state = { ...emptyWorkspace(), mode: "prepare" };
    this.history.clear();
    this.dirty = false;
    this.notice = null;
    this.gc();
    this.emit();
  }

  dispose() {
    this.disposed = true;
    for (const id of [...this.workers.keys()]) this.finishJob(id);
    for (const id of [...this.assets.keys()]) this.events.removed(id);
    this.assets.clear();
    this.boundsCache.clear();
    this.listeners.clear();
  }
}

const norm = (d: number) => {
  let x = ((d % 360) + 360) % 360;
  if (x > 180) x -= 360;
  return Math.round(x * 1e6) / 1e6;
};
