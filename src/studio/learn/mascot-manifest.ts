/**
 * The Spoolroom guide's artwork, resolved through a versioned manifest (public/mascot/<version>/
 * manifest.json). Lessons, hints and onboarding only ask for a semantic state — greeting,
 * explaining, warning, celebrating… — at a size and in an outfit; the manifest decides which file
 * shows it and what stands in where the artwork doesn't exist yet. A new artwork package (v2:
 * outfit-specific poses, frame animations) changes MASCOT.version and its manifest, not lessons.
 *
 * The manifest is fetched only when the guide first appears (never at Studio start, never in
 * Independent mode unless a lesson is opened), from Spoolroom's own origin.
 */
export type MascotOutfit = "premium" | "playful" | "maker";
/** Semantic states the learning layer asks for. */
export type MascotState =
  | "greeting" | "explaining" | "pointing" | "thinking" | "encouraging" | "celebrating" | "warning" | "idle"
  | "filament" | "presenting" | "tip" | "confused" | "proud";
/** Kept for lesson definitions: a pose is a state. */
export type MascotPose = MascotState;
export type MascotExpression = "neutral" | "happy" | "concerned" | "curious" | "focused";
export type MascotSize = "full" | "compact";

export interface MascotAsset {
  kind: "pose" | "expression" | "sticker" | "outfit";
  pose: string;
  expression: string;
  outfit?: MascotOutfit;
  path: string;
  width: number;
  height: number;
  /** Where the art meets its surroundings (0–1; feet at the bottom centre for full-body art). */
  anchor: { x: number; y: number };
  /** Intended display height in CSS pixels. */
  display: { height: number };
  /** Asset used if this one can't be shown. */
  fallback?: string;
  /** v2: a sprite sheet laid out horizontally (static art has none). */
  frames?: number;
  fps?: number;
}
export interface MascotManifest {
  schema: 1;
  version: string;
  assets: Record<string, MascotAsset>;
  states: Partial<Record<MascotState, { full: string; compact: string }>>;
  outfits: Partial<Record<MascotOutfit, Partial<Record<MascotState, string>>>>;
  default: { full: string; compact: string };
}

export const MASCOT = {
  version: "v1",
  /** Configurable until the name is final. */
  name: "Guide",
};
export const manifestUrl = (version = MASCOT.version) => `/mascot/${version}/manifest.json`;

/** Which outfit a context uses: playful for onboarding and celebrations, maker for technical lessons. */
export function outfitFor(context: "default" | "onboarding" | "celebration" | "technical"): MascotOutfit {
  return context === "onboarding" || context === "celebration" ? "playful" : context === "technical" ? "maker" : "premium";
}

/** Small expression overrides for compact art (busts), where v1 has them. */
const EXPRESSION_STATE: Partial<Record<MascotExpression, MascotState>> = { concerned: "confused", curious: "thinking" };

/**
 * The asset for a state: the outfit's own art where it exists (full size), else the guide's art for
 * the state, else the default; each step follows the asset's declared fallback if it is missing.
 */
export function resolveMascot(m: MascotManifest, state: MascotState, size: MascotSize, outfit: MascotOutfit = "premium", expression?: MascotExpression): MascotAsset | null {
  // An id the manifest doesn't have follows nothing; an asset is used as is (its own fallback is
  // for when its file fails to load — see the component).
  const pick = (id: string | undefined) => (id ? m.assets[id] ?? null : null);
  const exprState = size === "compact" && expression ? EXPRESSION_STATE[expression] : undefined;
  const ids = [
    size === "full" ? m.outfits[outfit]?.[state] : undefined,
    exprState && state !== "warning" && state !== "celebrating" ? m.states[exprState]?.compact : undefined,
    m.states[state]?.[size],
    m.default[size],
  ];
  for (const id of ids) {
    const a = pick(id);
    if (a) return a;
  }
  return null;
}

/** Basic shape check: a malformed manifest shows no art rather than breaking the page. */
export function cleanManifest(raw: unknown): MascotManifest | null {
  const r = raw as Partial<MascotManifest> | null;
  if (!r || r.schema !== 1 || typeof r.assets !== "object" || !r.assets || typeof r.states !== "object" || !r.default) return null;
  const assets: Record<string, MascotAsset> = {};
  for (const [id, a] of Object.entries(r.assets)) {
    if (!/^[a-z0-9-]{1,60}$/.test(id) || typeof a?.path !== "string" || !/^\/mascot\/[a-z0-9./-]+\.(webp|png|svg)$/.test(a.path)) continue;
    if (!(a.width > 0 && a.height > 0 && a.display?.height > 0)) continue;
    assets[id] = a;
  }
  return { schema: 1, version: String(r.version ?? ""), assets, states: r.states, outfits: r.outfits ?? {}, default: r.default };
}

let loading: Promise<MascotManifest | null> | null = null;
let loaded: MascotManifest | null = null;
const listeners = new Set<() => void>();
export function loadMascotManifest(): Promise<MascotManifest | null> {
  if (!loading) {
    loading = fetch(manifestUrl())
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => cleanManifest(j))
      .catch(() => null)
      .then((m) => {
        loaded = m;
        if (!m) loading = null; // try again next time (e.g. back online)
        for (const l of listeners) l();
        return m;
      });
  }
  return loading;
}
export const mascotManifest = () => loaded;
export function onMascotManifest(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
