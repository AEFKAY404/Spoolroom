import { findFreeSpot, shelfPacker, type ArrangeProvider, type Rect } from "@/lib/mesh/arrange";
import { type ProcessingFailure, workerStartFailure } from "@/lib/diagnostics/processing";
import type { ImportResult, MeshBudget } from "@/lib/mesh/import";
import { type Transform, dropToPlate, matrixOf, placeOnFace, transformedBounds } from "@/lib/mesh/transform";
import type { Bounds, MeshAnalysis, MeshAsset, Vec3 } from "@/lib/mesh/types";
import { type PlateIssue, validatePlate } from "@/lib/mesh/validate";
import { printableArea, type PrinterProfile } from "@/lib/printers/profile";
import {
  type Command, History, type MeshEntity, type WorkspaceState, addEntities, emptyWorkspace, patchEntity, removeEntities, select, selectAll, setTransforms,
} from "../scene/workspace";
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
  meshes: MeshEntity[];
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
    const meshes = this.state.entities.filter((e): e is MeshEntity => e.kind === "mesh");
    const bounds = new Map<string, Bounds>();
    for (const m of meshes) bounds.set(m.id, this.boundsOf(m));
    const issues = validatePlate(meshes.map((m) => ({ id: m.id, name: m.name, bounds: bounds.get(m.id)!, visible: m.visible })), this.printer);
    this.snap = {
      version: this.version, state: this.state, meshes,
      selected: meshes.filter((m) => this.state.selection.includes(m.id)),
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
  private plateRect(): Rect {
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
      entities.push({ id: uid("obj"), kind: "mesh", name: this.uniqueName(part.name, entities), format: part.format, assetId: asset.id, visible: true, locked: false, transform: t, sizeMm: size });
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
    this.run(setTransforms(this.state, next, label));
  }

  /** Live edits during a drag: updates the state without history; `endGesture` records one step. */
  beginGesture(ids: string[]) {
    this.gesture = new Map(ids.flatMap((id) => {
      const e = this.entity(id);
      return e ? [[id, e.transform] as const] : [];
    }));
  }
  updateGesture(next: Map<string, Transform>) {
    if (!this.gesture) return;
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
    const swap = (from: string, to: string) => (st: WorkspaceState): WorkspaceState => ({ ...st, entities: st.entities.map((e) => (e.kind === "mesh" && e.assetId === from ? { ...e, assetId: to } : e)) });
    this.run({ label, assets: [oldId, asset.id], apply: swap(oldId, asset.id), revert: swap(asset.id, oldId) });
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
  deleteSelected = () => {
    if (this.state.selection.length) this.run(removeEntities(this.state, this.state.selection));
  };
  deleteIds = (ids: string[]) => {
    if (ids.length) this.run(removeEntities(this.state, ids));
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
      }
    }
    this.notice = unplaced.length ? { tone: "warn", text: `No free space for ${unplaced.length} cop${unplaced.length === 1 ? "y" : "ies"}; they were offset and overlap. Arrange or remove them.` } : null;
    this.run(addEntities(out, out.length === 1 ? `Duplicate ${sel[0].name}` : `Duplicate ×${out.length}`));
  };

  /** Arranges visible objects (or the selection) with the configured provider. */
  arrange = (spacing = 6, onlySelection = false) => {
    const snap = this.getSnapshot();
    const targets = (onlySelection && snap.selected.length ? snap.selected : snap.meshes).filter((m) => m.visible);
    const items = targets.map((m) => {
      const b = this.boundsOf(m);
      return { id: m.id, w: b.max[0] - b.min[0], d: b.max[1] - b.min[1] };
    });
    const res = this.arranger.arrange(items, this.plateRect(), spacing);
    const next = new Map<string, Transform>();
    for (const m of targets) {
      const p = res.placed.get(m.id);
      if (!p) continue;
      const b = this.boundsOf(m);
      const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
      next.set(m.id, { ...m.transform, position: [m.transform.position[0] + p[0] - cx, m.transform.position[1] + p[1] - cy, m.transform.position[2]] });
    }
    this.notice = res.unplaced.length
      ? { tone: "warn", text: `${res.unplaced.length} object(s) couldn't be placed and were left where they were: ${res.unplaced.map((u) => `${this.entity(u.id)?.name} — ${u.reason}`).join(" ")}` }
      : { tone: "info", text: `Arranged ${res.placed.size} object(s) (${this.arranger.name}, ${spacing} mm apart).` };
    if (next.size) this.run(setTransforms(this.state, next, "Arrange"));
    else this.emit();
  };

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
