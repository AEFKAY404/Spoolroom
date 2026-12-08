/**
 * The Spoolroom guide's artwork, resolved through a versioned manifest (public/mascot/<version>/
 * manifest.json, generated from the approved asset package by scripts/mascot/import_v2.py).
 *
 * Lessons, hints and the Learn pages only ask for a semantic state — greeting, explaining,
 * thinking, an educational activity like "lab-experiment" — at a size and in an outfit. The
 * manifest decides which file shows it, and what stands in where the package has no art for that
 * combination (an educational pose exists only in the Maker outfit; another outfit shows its
 * own general pose instead — nothing is composited or invented).
 *
 * All full-body art and animation cells share one registration (foot pivot at 256, 460 in a
 * 512 px cell), so switching poses or animations never moves the character.
 *
 * The manifest is fetched only when the guide first appears, from Spoolroom's own origin.
 */
export type MascotOutfit = "premium" | "playful" | "maker";

/** Educational activities (Maker art in the package). */
export const EDUCATION_STATES = [
  "build-plate", "stl-model", "sliced-model", "infill-patterns", "tree-supports", "measuring-model", "examining-nozzle",
  "changing-filament", "calibration-test", "mini-printer", "lab-experiment", "filament-budget", "mesh-defect", "print-success",
] as const;
export type EducationState = (typeof EDUCATION_STATES)[number];

/** Semantic states the learning layer asks for. */
export type MascotState =
  | "greeting" | "explaining" | "pointing" | "thinking" | "encouraging" | "celebrating" | "warning" | "idle"
  | "filament" | "presenting" | "tip" | "confused" | "proud" | "curious" | "focused" | "surprised" | "mischievous" | "sleeping" | "working"
  | EducationState;
/** Kept for lesson definitions: a pose is a state. */
export type MascotPose = MascotState;
export type MascotExpression = "neutral" | "happy" | "concerned" | "curious" | "focused" | "confident" | "thinking" | "confused" | "surprised" | "excited" | "disappointed" | "proud" | "sleeping" | "mischievous" | "celebrating";
/** full: the character; compact: a head-and-shoulders expression; avatar: the 128 px avatar. */
export type MascotSize = "full" | "compact" | "avatar";

export interface MascotAsset {
  kind: "pose" | "education" | "view" | "expression" | "avatar";
  outfit: MascotOutfit;
  id: string;
  path: string;
  width: number;
  height: number;
  /** Registration point, 0–1 of the canvas (the foot pivot for full-body art). */
  anchor: { x: number; y: number };
  /** Intended display height in CSS pixels. */
  display: { height: number };
}

export interface MascotAtlas {
  outfit: MascotOutfit;
  id: "idle-breathing" | "blinking" | "talking";
  /** 512 px cells, and the same atlas with 256 px cells for small appearances. */
  path: string;
  small: string;
  columns: number;
  rows: number;
  cell: number;
  frames: number;
  /** Hold of each frame, row-major order. */
  durationsMs: number[];
  loop: boolean;
  /** Long first hold (blinking): the frames play now and then, not continuously. */
  intermittent: boolean;
  anchor: { x: number; y: number };
}

export interface MascotManifest {
  schema: 2;
  version: string;
  defaultOutfit: MascotOutfit;
  outfits: MascotOutfit[];
  assets: Record<string, MascotAsset>;
  animations: Record<string, MascotAtlas>;
  states: Record<string, { pose: string; expression: string; education?: string }>;
  /** Animations announced by the package but not delivered yet (shown nowhere as available). */
  planned: string[];
}

export const MASCOT = {
  version: "v2",
  /** Configurable until the name is final. */
  name: "Guide",
};
export const manifestUrl = (version = MASCOT.version) => `/mascot/${version}/manifest.json`;

/** Which outfit a context uses: playful for onboarding and celebrations, maker for technical lessons. */
export function outfitFor(context: "default" | "onboarding" | "celebration" | "technical"): MascotOutfit {
  return context === "onboarding" || context === "celebration" ? "playful" : context === "technical" ? "maker" : "premium";
}

/**
 * The asset for a state. Full size: the Maker educational pose when the outfit is Maker, otherwise
 * the outfit's general pose for the state, then its standing idle pose. Compact: the expression
 * (the caller's, else the state's), then the avatar. Null when the manifest has nothing usable.
 */
export function resolveMascot(m: MascotManifest, state: MascotState, size: MascotSize, outfit: MascotOutfit = m.defaultOutfit, expression?: MascotExpression): MascotAsset | null {
  const o = m.outfits.includes(outfit) ? outfit : m.defaultOutfit;
  const s = m.states[state] ?? m.states.idle;
  const pick = (...keys: (string | undefined)[]) => {
    for (const k of keys) if (k && m.assets[k]) return m.assets[k];
    return null;
  };
  if (size === "avatar") return pick(`${o}/avatar`, `${m.defaultOutfit}/avatar`);
  if (size === "compact") return pick(`${o}/expression/${expression ?? s?.expression}`, s && `${o}/expression/${s.expression}`, `${o}/avatar`, `${m.defaultOutfit}/avatar`);
  return pick(
    s?.education && o === "maker" ? `maker/education/${s.education}` : undefined,
    s && `${o}/pose/${s.pose}`,
    `${o}/pose/standing-idle`,
    `${m.defaultOutfit}/pose/standing-idle`,
  );
}

/** An animation atlas for an outfit (idle breathing, blinking, talking), if delivered. */
export function resolveAnimation(m: MascotManifest, outfit: MascotOutfit, id: MascotAtlas["id"]): MascotAtlas | null {
  return m.animations[`${outfit}/${id}`] ?? null;
}

/** Frame `i` of an atlas: its cell's column and row (row-major). */
export function atlasCell(a: Pick<MascotAtlas, "columns">, i: number): { col: number; row: number } {
  return { col: i % a.columns, row: Math.floor(i / a.columns) };
}

const PATH = /^\/mascot\/v\d+\/[a-z0-9./-]+\.(webp|png|svg)$/;
const OUTFITS: MascotOutfit[] = ["premium", "playful", "maker"];

/** Shape check: a malformed or partial manifest keeps what is valid and shows no art for the rest. */
export function cleanManifest(raw: unknown): MascotManifest | null {
  const r = raw as Partial<MascotManifest> | null;
  if (!r || r.schema !== 2 || typeof r.assets !== "object" || !r.assets || typeof r.states !== "object" || !r.states) return null;
  const assets: Record<string, MascotAsset> = {};
  for (const [k, a] of Object.entries(r.assets)) {
    if (!/^[a-z0-9/-]{1,80}$/.test(k) || typeof a?.path !== "string" || !PATH.test(a.path) || !OUTFITS.includes(a.outfit)) continue;
    if (!(a.width > 0 && a.height > 0 && a.display?.height > 0 && a.anchor && Number.isFinite(a.anchor.x) && Number.isFinite(a.anchor.y))) continue;
    assets[k] = a;
  }
  const animations: Record<string, MascotAtlas> = {};
  for (const [k, a] of Object.entries(r.animations ?? {})) {
    if (!a || !PATH.test(a.path) || !PATH.test(a.small) || !OUTFITS.includes(a.outfit)) continue;
    if (!(a.columns > 0 && a.rows > 0 && a.frames > 0 && a.frames <= a.columns * a.rows && a.cell > 0)) continue;
    if (!Array.isArray(a.durationsMs) || a.durationsMs.length !== a.frames || !a.durationsMs.every((d) => Number.isFinite(d) && d >= 16 && d <= 10000)) continue;
    animations[k] = a;
  }
  const outfits = (Array.isArray(r.outfits) ? r.outfits : OUTFITS).filter((o): o is MascotOutfit => OUTFITS.includes(o as MascotOutfit));
  return {
    schema: 2, version: String(r.version ?? ""), defaultOutfit: OUTFITS.includes(r.defaultOutfit as MascotOutfit) ? r.defaultOutfit! : "premium",
    outfits: outfits.length ? outfits : ["premium"], assets, animations, states: r.states, planned: Array.isArray(r.planned) ? r.planned.map(String) : [],
  };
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
