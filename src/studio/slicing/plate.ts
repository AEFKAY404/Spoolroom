import { canonical, sliceObjectFrom, SLICING_CONTRACT_VERSION, type SliceRequest } from "@/lib/slicing/contract";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import { Sha256 } from "@/lib/hash/sha256";
import type { MeshAsset } from "@/lib/mesh/types";
import type { MeshEntity } from "../scene/workspace";

/**
 * Builds a slice request from the prepared plate: every visible object, with its full-resolution
 * asset geometry (never the display preview) and its placement exactly as shown. Hidden objects
 * are left out and reported.
 */
export function buildSliceRequest(meshes: MeshEntity[], assets: ReadonlyMap<string, MeshAsset>, settings: PrintSettings, printer: SlicingPrinterProfile, volumes: MeshEntity[] = []): { request: SliceRequest; hidden: string[]; missing: string[] } {
  const hidden: string[] = [];
  const missing: string[] = [];
  const objects: SliceRequest["objects"] = [];
  for (const m of meshes) {
    if (!m.visible) {
      hidden.push(m.name);
      continue;
    }
    const asset = assets.get(m.assetId);
    if (!asset) {
      missing.push(m.name);
      continue;
    }
    objects.push({ ...sliceObjectFrom(asset, m.transform, m.id, m.name), ...modelFields(m, asset) });
  }
  // Volumes of visible objects: support volumes (v2.1); parts, negative volumes and modifiers (v2.6).
  const shown = new Set(objects.map((o) => o.id));
  for (const v of volumes) {
    const asset = assets.get(v.assetId);
    if (!v.visible || !v.role || !v.parentId || !shown.has(v.parentId) || !asset) continue;
    objects.push({ ...sliceObjectFrom(asset, v.transform, v.id, v.name), role: v.role, parentId: v.parentId, ...modelFields(v, asset) });
  }
  return { request: { contractVersion: SLICING_CONTRACT_VERSION, printer, settings, objects }, hidden, missing };
}

/**
 * Identity of "what would be sliced": visible objects, their geometry and placement, the
 * printer and every setting. A result is current only while this is unchanged.
 */
export function plateSignature(meshes: MeshEntity[], assets: ReadonlyMap<string, MeshAsset>, settings: PrintSettings, printerId: string, volumes: MeshEntity[] = []): string {
  const objects = [...meshes, ...volumes]
    .filter((m) => m.visible)
    .map((m) => ({ id: m.id, sha: assets.get(m.assetId)?.sha256 ?? m.assetId, asset: m.assetId, t: m.transform, ...(m.role ? { role: m.role, parent: m.parentId } : {}),
      ...(m.overrides && Object.keys(m.overrides).length ? { o: m.overrides } : {}), ...(m.ranges?.length ? { r: m.ranges } : {}), ...(m.layerProfile?.length ? { lp: m.layerProfile } : {}),
      ...(m.paint?.support ? { ps: digest(m.paint.support) } : {}), ...(m.paint?.seam ? { pm: digest(m.paint.seam) } : {}),
      ...(m.slot ? { sl: m.slot } : {}), ...(m.paint?.material ? { pmt: digest(m.paint.material) } : {}) }));
  return new Sha256().update(new TextEncoder().encode(canonical({ objects, settings, printerId }))).digestHex();
}

/** v2.6 model fields that reach the engine (paint only while it still matches the geometry). */
function modelFields(m: MeshEntity, asset: MeshAsset): Partial<SliceRequest["objects"][number]> {
  const out: Partial<SliceRequest["objects"][number]> = {};
  if (m.overrides && Object.keys(m.overrides).length) out.overrides = m.overrides;
  if (!m.role && m.ranges?.length) out.ranges = m.ranges;
  if (!m.role && m.layerProfile?.length) out.layerProfile = m.layerProfile;
  const tris = asset.positions.length / 9;
  const paint: NonNullable<SliceRequest["objects"][number]["paint"]> = {};
  if (m.paint?.support?.length === tris && m.paint.support.some((x) => x)) paint.support = m.paint.support;
  if (m.paint?.seam?.length === tris && m.paint.seam.some((x) => x)) paint.seam = m.paint.seam;
  if (m.paint?.material?.length === tris && m.paint.material.some((x) => x)) paint.material = m.paint.material;
  if ((!m.role || m.role === "part") && (paint.support || paint.seam || paint.material)) out.paint = paint;
  if ((!m.role || m.role === "part") && m.slot && m.slot > 1) out.slot = m.slot;
  return out;
}

const digest = (v: Uint8Array) => new Sha256().update(v).digestHex();
