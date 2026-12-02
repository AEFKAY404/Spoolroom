/**
 * Extrusion feature taxonomy shared by the geometry pipeline, the renderer and the UI.
 * Features come only from slicer `;TYPE:` comments (and Cura's negative raft layers).
 * Anything a slicer doesn't label stays `unknown` — it's never guessed.
 */
export type FeatureGroup = "walls" | "infill" | "support" | "adhesion" | "purge" | "other";

export interface FeatureDef {
  id: number;
  key: string;
  label: string;
  /** Feature-view colour (sRGB hex). Chosen for contrast on light and dark canvases. */
  color: string;
  group: FeatureGroup;
}

export const FEATURES: readonly FeatureDef[] = [
  { id: 0, key: "unknown", label: "Unlabelled", color: "#9c9a93", group: "other" },
  { id: 1, key: "outer_wall", label: "Outer wall", color: "#ff8a1f", group: "walls" },
  { id: 2, key: "inner_wall", label: "Inner wall", color: "#ffd23f", group: "walls" },
  { id: 3, key: "overhang_wall", label: "Overhang wall", color: "#3b82f6", group: "walls" },
  { id: 4, key: "gap_fill", label: "Gap fill", color: "#f5f0e1", group: "walls" },
  { id: 5, key: "sparse_infill", label: "Sparse infill", color: "#c2185b", group: "infill" },
  { id: 6, key: "solid_infill", label: "Solid infill", color: "#9b5de5", group: "infill" },
  { id: 7, key: "top_surface", label: "Top surface", color: "#ef4444", group: "infill" },
  { id: 8, key: "bottom_surface", label: "Bottom surface", color: "#10b981", group: "infill" },
  { id: 9, key: "skin", label: "Top/bottom skin", color: "#e76f51", group: "infill" },
  { id: 10, key: "bridge", label: "Bridge", color: "#38bdf8", group: "infill" },
  { id: 11, key: "ironing", label: "Ironing", color: "#fde68a", group: "infill" },
  { id: 12, key: "support", label: "Support", color: "#4ade80", group: "support" },
  { id: 13, key: "support_interface", label: "Support interface", color: "#15803d", group: "support" },
  { id: 14, key: "skirt", label: "Skirt", color: "#14b8a6", group: "adhesion" },
  { id: 15, key: "brim", label: "Brim", color: "#0ea5e9", group: "adhesion" },
  { id: 16, key: "skirt_brim", label: "Skirt / brim", color: "#06b6d4", group: "adhesion" },
  { id: 17, key: "raft", label: "Raft", color: "#64748b", group: "adhesion" },
  { id: 18, key: "purge", label: "Purge / custom G-code", color: "#f43f5e", group: "purge" },
  { id: 19, key: "wipe_tower", label: "Prime / wipe tower", color: "#d946ef", group: "purge" },
] as const;

export const FEATURE = Object.fromEntries(FEATURES.map((f) => [f.key, f.id])) as Record<string, number>;
export const FEATURE_COUNT = FEATURES.length;

export const GROUP_LABEL: Record<FeatureGroup, string> = {
  walls: "Walls",
  infill: "Infill & surfaces",
  support: "Supports",
  adhesion: "Adhesion (skirt, brim, raft)",
  purge: "Purge & priming",
  other: "Unlabelled extrusion",
};

/**
 * Maps a slicer `;TYPE:` label to a feature id. Exact-label table first (case matters for
 * Cura's upper-case `SKIRT`, which covers both skirt and brim), then conservative patterns.
 */
export function classifyFeature(label: string): number {
  const raw = label.trim();
  if (raw === "SKIRT") return FEATURE.skirt_brim; // Cura uses SKIRT for skirt and brim
  const t = raw.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  switch (t) {
    case "external perimeter":
    case "outer wall":
    case "wall outer":
      return FEATURE.outer_wall;
    case "perimeter":
    case "inner wall":
    case "wall inner":
      return FEATURE.inner_wall;
    case "overhang perimeter":
    case "overhang wall":
      return FEATURE.overhang_wall;
    case "gap fill":
    case "gap infill":
      return FEATURE.gap_fill;
    case "internal infill":
    case "sparse infill":
    case "fill":
      return FEATURE.sparse_infill;
    case "solid infill":
    case "internal solid infill":
      return FEATURE.solid_infill;
    case "top solid infill":
    case "top surface":
      return FEATURE.top_surface;
    case "bottom surface":
      return FEATURE.bottom_surface;
    case "skin":
      return FEATURE.skin;
    case "bridge infill":
    case "bridge":
    case "internal bridge":
    case "overhang area":
      return FEATURE.bridge;
    case "ironing":
      return FEATURE.ironing;
    case "support material":
    case "support":
    case "support infill":
      return FEATURE.support;
    case "support material interface":
    case "support interface":
    case "support transition":
      return FEATURE.support_interface;
    case "skirt":
      return FEATURE.skirt;
    case "brim":
      return FEATURE.brim;
    case "skirt/brim":
      return FEATURE.skirt_brim;
    case "raft":
      return FEATURE.raft;
    case "custom":
    case "purge":
    case "prime":
      return FEATURE.purge;
    case "wipe tower":
    case "prime tower":
    case "wipe":
      return FEATURE.wipe_tower;
  }
  if (/\braft\b/.test(t)) return FEATURE.raft;
  if (/support.*interface|interface.*support/.test(t)) return FEATURE.support_interface;
  return FEATURE.unknown;
}

/** Bitmask helpers for the renderer's feature-visibility uniform (one bit per feature). */
export const ALL_FEATURES_MASK = (1 << FEATURE_COUNT) - 1;
export function maskWith(mask: number, id: number, on: boolean) {
  return on ? mask | (1 << id) : mask & ~(1 << id);
}
