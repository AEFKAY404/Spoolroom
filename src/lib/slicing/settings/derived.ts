/**
 * Values the print settings imply but don't set directly: wall thickness and the real number of
 * top and bottom shell layers. They follow OrcaSlicer v2.4.2 (the engine Spoolroom ships, pinned
 * in src/lib/slicing/engines/orcawasm/manifest.ts) so what the settings panel shows is what the
 * engine does:
 *
 * - Flow::rounded_rectangle_extrusion_spacing: neighbouring lines of width w at layer height h
 *   are spaced w − h·(1 − π/4) apart (the rounded sides overlap).
 * - PerimeterGenerator: the outer wall's centre line sits w_outer/2 inside the model; the first
 *   inner wall is ½(outer spacing + inner spacing) further in, the rest one inner spacing apart.
 * - PrintObject::discover_vertical_shells: with a non-zero layer count, layers are added until
 *   the minimum shell thickness is reached (top: print_z difference; bottom: bottom_z
 *   difference, so a bottom on the plate includes the thicker first layer). A count of 0 turns
 *   that shell off, whatever the minimum thickness says.
 *
 * Values are rounded for display by the caller; they describe the nominal geometry, not a
 * measurement (precise-outer-wall and arachne wall generation can shift them by a few hundredths).
 */
import type { PrintSettings, SettingId } from "./schema";

const EPS = 1e-6;
const spacing = (width: number, height: number) => width - height * (1 - Math.PI / 4);

/** Thickness of the wall loops, outer edge to the inner edge of the innermost loop (mm). */
export function wallThicknessMm(s: Pick<PrintSettings, "wallLoops" | "outerWallWidth" | "innerWallWidth" | "layerHeight">): number {
  const n = Math.max(0, Math.round(s.wallLoops));
  if (n === 0) return 0;
  if (n === 1) return s.outerWallWidth;
  const outerSp = spacing(s.outerWallWidth, s.layerHeight);
  const innerSp = spacing(s.innerWallWidth, s.layerHeight);
  return s.outerWallWidth / 2 + (outerSp + innerSp) / 2 + (n - 2) * innerSp + s.innerWallWidth / 2;
}

export interface Shell {
  /** Layers the engine makes solid (≥ the count set, raised by the minimum thickness). */
  layers: number;
  /** Nominal thickness of those layers (mm). */
  mm: number;
  /** The minimum thickness added layers beyond the count set. */
  raised: boolean;
}

/** Top shell above a top surface: layers of `layerHeight`. */
export function topShell(s: Pick<PrintSettings, "topLayers" | "topThickness" | "layerHeight">): Shell {
  const n = Math.max(0, Math.round(s.topLayers));
  if (n === 0) return { layers: 0, mm: 0, raised: false };
  const byThickness = s.topThickness > 0 ? Math.ceil(s.topThickness / s.layerHeight - EPS) : 0;
  const layers = Math.max(n, byThickness);
  return { layers, mm: layers * s.layerHeight, raised: layers > n };
}

/** Bottom shell on the build plate: the first layer plus layers of `layerHeight`. */
export function bottomShell(s: Pick<PrintSettings, "bottomLayers" | "bottomThickness" | "layerHeight" | "firstLayerHeight">): Shell {
  const n = Math.max(0, Math.round(s.bottomLayers));
  if (n === 0) return { layers: 0, mm: 0, raised: false };
  const byThickness = s.bottomThickness > s.firstLayerHeight ? 1 + Math.ceil((s.bottomThickness - s.firstLayerHeight) / s.layerHeight - EPS) : 1;
  const layers = Math.max(n, byThickness);
  return { layers, mm: s.firstLayerHeight + (layers - 1) * s.layerHeight, raised: layers > n };
}

/**
 * Plain words for an infill density (the approved design's wording). The panel pairs them with a
 * note that walls and shells matter as much: density alone doesn't make a part strong.
 */
export function infillWords(density: number): string {
  if (density <= 0) return "Hollow — walls and shells only";
  if (density <= 10) return "Light — display pieces";
  if (density <= 25) return "Standard — most prints";
  if (density <= 50) return "Strong — functional parts";
  if (density < 100) return "Very strong — heavy load";
  return "Solid";
}

/**
 * The fields behind each summary item and Recommended section. A summary item or section is
 * "modified" when any of its fields differs from the preset.
 */
export const GROUP_FIELDS = {
  quality: ["layerHeight", "firstLayerHeight", "topLayers", "bottomLayers", "wallLoops"],
  strength: ["infillDensity", "infillPattern", "wallLoops", "topLayers", "bottomLayers"],
  infill: ["infillDensity", "infillPattern"],
  supports: ["supportEnabled", "supportType", "supportBuildPlateOnly", "supportThreshold", "supportPattern", "supportSpacing", "supportInterfaceLayers", "supportZDistance", "supportXYDistance",
    "supportPlacement", "normalSupportStyle", "treeSupportStyle", "supportInterfacePattern", "supportInterfaceSpacing", "supportBottomInterfaceLayers", "supportBottomZDistance",
    "supportExpansion", "treeBranchAngle", "treeBranchDistance", "treeBranchDiameter", "treeDiameterGrowth", "treeBrimWidth"],
  adhesion: ["adhesion", "skirtLoops", "skirtDistance", "brimWidth", "raftLayers", "brimType", "brimObjectGap", "skirtHeight", "raftContactDistance", "raftExpansion"],
} as const satisfies Record<string, readonly SettingId[]>;

/** What a quality preset (or a catalog process) replaces when it is chosen. */
export const QUALITY_FIELDS: readonly SettingId[] = GROUP_FIELDS.quality;
/** What a material replaces: its temperatures, flow and cooling. */
export const MATERIAL_FIELDS: readonly SettingId[] = ["nozzleTemp", "nozzleTempFirstLayer", "bedTemp", "bedTempFirstLayer", "flowRatio", "maxVolumetricSpeed", "fanMin", "fanMax", "noCoolingFirstLayers", "overhangFan"];
/** Line widths belong to a nozzle: a different nozzle replaces them. */
export const WIDTH_FIELDS: readonly SettingId[] = ["lineWidth", "outerWallWidth", "innerWallWidth", "infillWidth", "topSurfaceWidth", "supportWidth"];
