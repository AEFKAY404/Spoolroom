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
    objects.push(sliceObjectFrom(asset, m.transform, m.id, m.name));
  }
  // Support volumes of visible objects (v2.1): sent as modifiers, never printed.
  const shown = new Set(objects.map((o) => o.id));
  for (const v of volumes) {
    const asset = assets.get(v.assetId);
    if (!v.visible || !v.role || !v.parentId || !shown.has(v.parentId) || !asset) continue;
    objects.push({ ...sliceObjectFrom(asset, v.transform, v.id, v.name), role: v.role, parentId: v.parentId });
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
    .map((m) => ({ id: m.id, sha: assets.get(m.assetId)?.sha256 ?? m.assetId, asset: m.assetId, t: m.transform, ...(m.role ? { role: m.role, parent: m.parentId } : {}) }));
  return new Sha256().update(new TextEncoder().encode(canonical({ objects, settings, printerId }))).digestHex();
}
