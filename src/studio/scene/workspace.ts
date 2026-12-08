import type { ColorChange } from "@/lib/slicing/multi-material";
/**
 * Studio's workspace model: modes, entities on the plate, selection and an undoable command
 * history. Pure data + logic, no Three.js and no React, so it is unit-tested and driven from
 * the UI, the engine and (later) a slicer alike.
 *
 * Mesh entities reference an immutable, shared geometry asset by id (held in memory by
 * src/studio/prepare/store.ts) and carry only their own transform, so moving, duplicating or
 * undoing never copies vertex buffers. Nothing here is uploaded or persisted.
 */

export type WorkspaceMode = "prepare" | "preview" | "print";

export const WORKSPACE_MODES: { id: WorkspaceMode; label: string; available: boolean; note: string }[] = [
  { id: "prepare", label: "Prepare", available: true, note: "Import and arrange 3D models (STL, OBJ, 3MF) on the plate" },
  { id: "preview", label: "Preview", available: true, note: "Inspect G-code toolpaths" },
  { id: "print", label: "Print", available: false, note: "Printer control arrives with direct connectivity (Phase 3)" },
];

export type Vec3 = [number, number, number];

/** Millimetres / degrees / unit scale; applied scale → rotate (XYZ) → translate, in printer coordinates. */
export interface Transform {
  position: Vec3;
  rotationDeg: Vec3;
  scale: Vec3;
}

export const IDENTITY: Transform = { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] };

interface EntityBase {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
}

/** A G-code toolpath (what Preview shows today). Not transformable: G-code is already placed. */
export interface ToolpathEntity extends EntityBase {
  kind: "toolpath";
  sha256: string | null;
}

/** A model on the plate: an instance of a shared mesh asset with its own transform. */
export interface MeshEntity extends EntityBase {
  kind: "mesh";
  format: "stl" | "3mf" | "obj" | "generated";
  /** Shared, immutable geometry (several entities may point at the same asset). */
  assetId: string;
  transform: Transform;
  /** Axis-aligned size before transform (mm), known once the mesh is parsed locally. */
  sizeMm: Vec3 | null;
  /** The build plate it is on (v2.0); absent means the first plate. */
  plateId?: string;
  /**
   * v2.1: a support enforcer or blocker volume instead of printable geometry. It belongs to the
   * object `parentId`, follows it when it moves, and is never printed or exported.
   */
  role?: VolumeRole;
  parentId?: string;
  /**
   * v2.6 (engine model contract 1). Settings that differ for this object (object scope) or this
   * part / modifier (region scope), as Spoolroom settings (src/lib/slicing/scopes.ts).
   */
  overrides?: Record<string, unknown>;
  /** Objects: settings by height (object Z, mm, 0 = its bottom); never overlapping. */
  ranges?: HeightRange[];
  /** Objects: a manual layer-height profile (z, height pairs from 0 to the object's top). */
  layerProfile?: number[];
  /**
   * Objects and parts: painting, one value per triangle of the asset's full-resolution geometry
   * (0 none, 1 enforce / prefer, 2 block / avoid). Kept through moving, turning, scaling and
   * mirroring (triangles keep their index); cleared when the geometry changes (cut, split,
   * repair), never moved onto other triangles.
   */
  paint?: { support?: Uint8Array; seam?: Uint8Array; material?: Uint8Array };
  /**
   * v2.7.2: objects and parts on a multi-material plate: the material slot (1-based) they print
   * with; absent = slot 1 (a part: its object's). Material painting (paint.material) holds 0 =
   * this slot, 1…N = a slot, per triangle.
   */
  slot?: number;
  /**
   * v2.11: how the geometry was made by a Studio tool (cut with connectors, boolean, text,
   * simplification), kept with the project so derived geometry stays distinguishable.
   */
  provenance?: GeometryProvenance;
  /** v2.11: the editable text definition of a text object (or the text embossed / engraved). */
  text?: TextDefinition;
}

export interface GeometryProvenance {
  op: "cut" | "connectors" | "boolean" | "text" | "simplify" | "cleanup";
  /** Names of the source objects. */
  from: string[];
  /** A short description ("Difference", "2 × round pin 5 mm", "Simplified to 6,000 triangles"). */
  detail?: string;
  /** Connector configuration on cut pieces. */
  connectors?: ConnectorSpec[];
}

import type { HeightRange } from "@/lib/slicing/scopes";
import type { ConnectorSpec } from "@/lib/solid/connectors";
import type { TextDefinition } from "@/lib/solid/text";
import type { MaterialSlot, PurgeSettings } from "@/lib/slicing/multi-material";
import type { CalibrationKind, CalibrationParams, CalibrationPrinter } from "@/lib/calibration/calibration";

export type VolumeRole = "support-enforcer" | "support-blocker" | "part" | "negative-volume" | "modifier";
export const VOLUME_LABELS: Record<VolumeRole, string> = {
  "part": "Part", "negative-volume": "Negative volume", "modifier": "Modifier", "support-enforcer": "Support enforcer", "support-blocker": "Support blocker",
};
/** Volumes that print (parts) versus ones that only shape or tune the print. */
export const isPrintedRole = (r: VolumeRole | undefined) => !r || r === "part";
export const isVolume = (e: Entity) => e.kind === "mesh" && !!e.role;

/** A build plate of the workspace (v2.0): its objects are sliced together into one G-code. */
export interface Plate {
  id: string;
  name: string;
  /** A calibration plate (v2.3): how its test was made, to rebuild steps and read the result. */
  calibration?: PlateCalibration;
  /**
   * v2.7.1: filament (colour) changes by height on a printer that pauses for a manual swap
   * (src/lib/slicing/multi-material.ts). Absent = one filament.
   */
  colors?: PlateColors;
  /**
   * v2.7.2: automatic multi-material on a qualified printer: the loaded materials (one per tool
   * or changer lane) and purge / prime tower settings. Absent = one material.
   */
  materials?: PlateMaterials;
}

export interface PlateMaterials {
  slots: MaterialSlot[];
  purge: PurgeSettings;
}

export interface PlateColors {
  /** The first filament's colour (#RRGGBB) and optional name. */
  start: string;
  startLabel?: string;
  changes: ColorChange[];
}

export interface PlateCalibration {
  kind: CalibrationKind;
  params: CalibrationParams;
  printer: CalibrationPrinter;
  /** The flow ratio when the test was made (a flow result scales it). */
  baseFlow: number;
  /** The test model (the plate is a calibration plate while it is on it). */
  objectId: string;
}

export type Entity = ToolpathEntity | MeshEntity;

export interface WorkspaceState {
  mode: WorkspaceMode;
  entities: Entity[];
  selection: string[];
  /** Build plates, in order (at least one). */
  plates: Plate[];
  /** The plate on screen: Prepare shows, checks and slices only its objects. */
  activePlate: string;
}

export const FIRST_PLATE: Plate = { id: "plate-1", name: "Plate 1" };
export const emptyWorkspace = (): WorkspaceState => ({ mode: "preview", entities: [], selection: [], plates: [FIRST_PLATE], activePlate: FIRST_PLATE.id });

/** The plate an entity is on. */
export const plateOf = (s: Pick<WorkspaceState, "plates">, e: Entity) => (e.kind === "mesh" && e.plateId) || s.plates[0]?.id || FIRST_PLATE.id;
export const onActivePlate = (s: WorkspaceState, e: Entity) => plateOf(s, e) === s.activePlate;

/** Every change is a reversible command, so undo/redo is uniform across tools. */
export interface Command {
  label: string;
  apply(s: WorkspaceState): WorkspaceState;
  revert(s: WorkspaceState): WorkspaceState;
  /** Geometry assets this command can bring back (kept alive while it is in the history). */
  assets?: string[];
}

export class History {
  private done: Command[] = [];
  private undone: Command[] = [];
  constructor(private limit = 100) {}

  run(state: WorkspaceState, cmd: Command): WorkspaceState {
    this.done.push(cmd);
    if (this.done.length > this.limit) this.done.shift();
    this.undone = [];
    return cmd.apply(state);
  }
  undo(state: WorkspaceState): WorkspaceState {
    const c = this.done.pop();
    if (!c) return state;
    this.undone.push(c);
    return c.revert(state);
  }
  redo(state: WorkspaceState): WorkspaceState {
    const c = this.undone.pop();
    if (!c) return state;
    this.done.push(c);
    return c.apply(state);
  }
  get canUndo() { return this.done.length > 0; }
  get canRedo() { return this.undone.length > 0; }
  get nextUndo() { return this.done.at(-1)?.label ?? null; }
  get nextRedo() { return this.undone.at(-1)?.label ?? null; }
  /** Asset ids any command in the history could restore. */
  referencedAssets(): Set<string> {
    const out = new Set<string>();
    for (const c of [...this.done, ...this.undone]) for (const a of c.assets ?? []) out.add(a);
    return out;
  }
  clear() {
    this.done = [];
    this.undone = [];
  }
}

const meshAssets = (es: Entity[]) => es.flatMap((e) => (e.kind === "mesh" ? [e.assetId] : []));

/** Adds several entities at once (an import, a duplicate) — one undo step. */
export const addEntities = (es: Entity[], label = es.length === 1 ? `Add ${es[0].name}` : `Add ${es.length} objects`): Command => {
  const ids = new Set(es.map((e) => e.id));
  return {
    label,
    assets: meshAssets(es),
    apply: (s) => ({ ...s, entities: [...s.entities, ...es], selection: es.map((e) => e.id) }),
    revert: (s) => ({ ...s, entities: s.entities.filter((x) => !ids.has(x.id)), selection: s.selection.filter((id) => !ids.has(id)) }),
  };
};

/** Removes several entities — one undo step; undo restores them at their original positions in the list. */
export const removeEntities = (s0: WorkspaceState, idList: string[]): Command => {
  const ids = new Set(idList);
  const removed = s0.entities.map((e, i) => ({ e, i })).filter(({ e }) => ids.has(e.id));
  return {
    label: removed.length === 1 ? `Delete ${removed[0].e.name}` : `Delete ${removed.length} objects`,
    assets: meshAssets(removed.map((r) => r.e)),
    apply: (s) => ({ ...s, entities: s.entities.filter((x) => !ids.has(x.id)), selection: s.selection.filter((x) => !ids.has(x)) }),
    revert: (s) => {
      const out = [...s.entities];
      for (const { e, i } of removed) out.splice(Math.min(i, out.length), 0, e);
      return { ...s, entities: out };
    },
  };
};

/**
 * Sets transforms of several meshes at once (a gesture, a numeric edit, arrange, drop to
 * plate) — one undo step however many objects or intermediate drag positions were involved.
 */
export const setTransforms = (s0: WorkspaceState, next: Map<string, Transform>, label = "Move / rotate / scale"): Command => {
  const prev = new Map<string, Transform>();
  for (const e of s0.entities) if (e.kind === "mesh" && next.has(e.id) && !e.locked) prev.set(e.id, e.transform);
  const put = (m: Map<string, Transform>) => (s: WorkspaceState): WorkspaceState => ({
    ...s,
    entities: s.entities.map((x) => (x.kind === "mesh" && m.has(x.id) && !x.locked ? { ...x, transform: m.get(x.id)! } : x)),
  });
  return { label, apply: put(next), revert: put(prev) };
};

export const patchEntity = (s0: WorkspaceState, id: string, patch: Partial<Pick<EntityBase, "name" | "visible" | "locked">>, label: string): Command => {
  const e = s0.entities.find((x) => x.id === id);
  const before: Partial<EntityBase> = {};
  if (e) for (const k of Object.keys(patch) as (keyof typeof patch)[]) (before as Record<string, unknown>)[k] = e[k];
  const put = (p: Partial<EntityBase>) => (s: WorkspaceState): WorkspaceState => ({
    ...s,
    entities: s.entities.map((x) => (x.id === id ? ({ ...x, ...p } as Entity) : x)),
    selection: p.visible === false ? s.selection.filter((x) => x !== id) : s.selection,
  });
  return { label, apply: put(patch), revert: put(before) };
};

export const addEntity = (e: Entity): Command => ({
  label: `Add ${e.name}`,
  apply: (s) => ({ ...s, entities: [...s.entities, e] }),
  revert: (s) => ({ ...s, entities: s.entities.filter((x) => x.id !== e.id), selection: s.selection.filter((id) => id !== e.id) }),
});

export const removeEntity = (s0: WorkspaceState, id: string): Command => {
  const index = s0.entities.findIndex((e) => e.id === id);
  const e = s0.entities[index];
  return {
    label: `Remove ${e?.name ?? id}`,
    apply: (s) => ({ ...s, entities: s.entities.filter((x) => x.id !== id), selection: s.selection.filter((x) => x !== id) }),
    revert: (s) => (e ? { ...s, entities: [...s.entities.slice(0, index), e, ...s.entities.slice(index)] } : s),
  };
};

/** Transforms apply to unlocked mesh entities only. */
export const setTransform = (s0: WorkspaceState, id: string, next: Transform): Command => {
  const e = s0.entities.find((x) => x.id === id);
  const prev = e?.kind === "mesh" ? e.transform : null;
  const put = (t: Transform) => (s: WorkspaceState): WorkspaceState => ({
    ...s,
    entities: s.entities.map((x) => (x.id === id && x.kind === "mesh" && !x.locked ? { ...x, transform: t } : x)),
  });
  return { label: "Move / rotate / scale", apply: put(next), revert: prev ? put(prev) : (s) => s };
};

/** Selection is view state, not a document change, so it is not put on the undo history. */
export function select(s: WorkspaceState, id: string | null, additive = false): WorkspaceState {
  if (id === null) return additive ? s : { ...s, selection: [] };
  if (!s.entities.some((e) => e.id === id && e.visible && !e.locked && onActivePlate(s, e))) return s;
  if (!additive) return { ...s, selection: [id] };
  return { ...s, selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] };
}

export function selectAll(s: WorkspaceState): WorkspaceState {
  return { ...s, selection: s.entities.filter((e) => e.kind === "mesh" && e.visible && !e.locked && onActivePlate(s, e)).map((e) => e.id) };
}

// ---- v2.0: compound edits and plates ------------------------------------------------------

/** Several commands as one undo step (applied in order, reverted in reverse). */
export const compound = (label: string, cmds: Command[]): Command => ({
  label,
  assets: cmds.flatMap((c) => c.assets ?? []),
  apply: (s) => cmds.reduce((st, c) => c.apply(st), s),
  revert: (s) => [...cmds].reverse().reduce((st, c) => c.revert(st), s),
});

/** v2.6 model fields of an object or volume, changed together as one undo step. */
export type ModelPatch = Partial<Pick<MeshEntity, "overrides" | "ranges" | "layerProfile" | "paint" | "role" | "name" | "parentId" | "plateId" | "slot">>;
export const patchModel = (s0: WorkspaceState, id: string, patch: ModelPatch, label: string): Command => {
  const e = s0.entities.find((x) => x.id === id) as MeshEntity | undefined;
  const before: ModelPatch = {};
  if (e) for (const k of Object.keys(patch) as (keyof ModelPatch)[]) (before as Record<string, unknown>)[k] = e[k];
  const put = (p: ModelPatch) => (s: WorkspaceState): WorkspaceState => ({ ...s, entities: s.entities.map((x) => (x.id === id && x.kind === "mesh" ? ({ ...x, ...p } as MeshEntity) : x)) });
  return { label, apply: put(patch), revert: put(before) };
};

type GeometryChange = { assetId: string; transform: Transform; sizeMm: Vec3 | null } & Pick<ModelPatch, "paint" | "ranges" | "layerProfile">;
/** Points entities at different assets with new transforms (cut, mirror): one step, both kept for undo. */
export const replaceGeometry = (s0: WorkspaceState, next: Map<string, GeometryChange>, label: string): Command => {
  const prev = new Map<string, GeometryChange>();
  for (const e of s0.entities) if (e.kind === "mesh" && next.has(e.id)) {
    const n = next.get(e.id)!;
    prev.set(e.id, { assetId: e.assetId, transform: e.transform, sizeMm: e.sizeMm, ...("paint" in n ? { paint: e.paint } : {}), ...("ranges" in n ? { ranges: e.ranges } : {}), ...("layerProfile" in n ? { layerProfile: e.layerProfile } : {}) });
  }
  const put = (m: typeof next) => (s: WorkspaceState): WorkspaceState => ({
    ...s, entities: s.entities.map((x) => (x.kind === "mesh" && m.has(x.id) ? { ...x, ...m.get(x.id)! } : x)),
  });
  return { label, assets: [...prev.values(), ...next.values()].map((v) => v.assetId), apply: put(next), revert: put(prev) };
};

export const addPlate = (plate: Plate, index?: number): Command => ({
  label: `Add ${plate.name}`,
  apply: (s) => {
    const plates = [...s.plates];
    plates.splice(index ?? plates.length, 0, plate);
    return { ...s, plates, activePlate: plate.id, selection: [] };
  },
  revert: (s) => {
    const plates = s.plates.filter((p) => p.id !== plate.id);
    return { ...s, plates, activePlate: s.activePlate === plate.id ? plates[0].id : s.activePlate, selection: [] };
  },
});

/** Removes a plate and its objects (undo brings both back). The last plate can't be removed. */
export const removePlate = (s0: WorkspaceState, plateId: string): Command => {
  const index = s0.plates.findIndex((p) => p.id === plateId);
  const plate = s0.plates[index];
  const objs = s0.entities.filter((e) => plateOf(s0, e) === plateId).map((e) => e.id);
  const rm = removeEntities(s0, objs);
  return {
    label: `Delete ${plate?.name ?? "plate"}`,
    assets: rm.assets,
    apply: (s) => {
      const st = rm.apply(s);
      const plates = st.plates.filter((p) => p.id !== plateId);
      return { ...st, plates, activePlate: st.activePlate === plateId ? plates[Math.max(0, index - 1)].id : st.activePlate, selection: [] };
    },
    revert: (s) => {
      const plates = [...s.plates];
      plates.splice(index, 0, plate);
      return { ...rm.revert({ ...s, plates }), activePlate: plateId, selection: [] };
    },
  };
};

export const renamePlate = (s0: WorkspaceState, plateId: string, name: string): Command => {
  const before = s0.plates.find((p) => p.id === plateId)?.name ?? name;
  const put = (n: string) => (s: WorkspaceState): WorkspaceState => ({ ...s, plates: s.plates.map((p) => (p.id === plateId ? { ...p, name: n } : p)) });
  return { label: "Rename plate", apply: put(name), revert: put(before) };
};

/** v2.7.1: sets (or clears, with undefined) a plate's colour changes. */
export const setPlateColors = (s0: WorkspaceState, plateId: string, colors: PlateColors | undefined, label: string): Command => {
  const before = s0.plates.find((p) => p.id === plateId)?.colors;
  const put = (c: PlateColors | undefined) => (s: WorkspaceState): WorkspaceState => ({
    ...s,
    plates: s.plates.map((p) => {
      if (p.id !== plateId) return p;
      const { colors: _drop, ...rest } = p;
      void _drop;
      return c && c.changes.length ? { ...rest, colors: c } : rest;
    }),
  });
  return { label, apply: put(colors), revert: put(before) };
};

/** v2.7.2: sets (or clears, with undefined) a plate's automatic materials. */
export const setPlateMaterials = (s0: WorkspaceState, plateId: string, materials: PlateMaterials | undefined, label: string): Command => {
  const before = s0.plates.find((p) => p.id === plateId)?.materials;
  const put = (m: PlateMaterials | undefined) => (s: WorkspaceState): WorkspaceState => ({
    ...s,
    plates: s.plates.map((p) => {
      if (p.id !== plateId) return p;
      const { materials: _drop, ...rest } = p;
      void _drop;
      return m ? { ...rest, materials: m } : rest;
    }),
  });
  return { label, apply: put(materials), revert: put(before) };
};

/** Moves objects to another plate (keeping their transforms). */
export const moveToPlate = (s0: WorkspaceState, ids: string[], plateId: string, transforms?: Map<string, Transform>): Command => {
  const prev = new Map<string, { plateId: string; transform: Transform }>();
  for (const e of s0.entities) if (e.kind === "mesh" && ids.includes(e.id)) prev.set(e.id, { plateId: plateOf(s0, e), transform: e.transform });
  const target = s0.plates.find((p) => p.id === plateId)?.name ?? "another plate";
  return {
    label: ids.length === 1 ? `Move to ${target}` : `Move ${ids.length} objects to ${target}`,
    apply: (s) => ({ ...s, entities: s.entities.map((x) => (x.kind === "mesh" && prev.has(x.id) ? { ...x, plateId, transform: transforms?.get(x.id) ?? x.transform } : x)), selection: s.selection.filter((id) => !prev.has(id)) }),
    revert: (s) => ({ ...s, entities: s.entities.map((x) => (x.kind === "mesh" && prev.has(x.id) ? { ...x, ...prev.get(x.id)! } : x)) }),
  };
};
