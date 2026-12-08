/**
 * Studio action events (Spoolroom Learn): a few stable, typed events the workspaces emit, so
 * lessons, hints and the mascot react to what actually happened instead of watching the page.
 * Each event names its workspace (a lesson's practice workspace or the person's own).
 */
export type StudioEvent =
  | { type: "slice-complete"; ok: boolean; blocked: boolean; materials: number }
  | { type: "slice-failed"; message: string }
  | { type: "tool-used"; tool: "cut" | "paint-support" | "paint-seam" | "paint-material" | "lab" | "calibration" | "compare" | "orient" | "arrange" | "repair" | "split" | "inspector" | "connectors" | "boolean" | "text" | "simplify" | "cleanup" | "measure" }
  | { type: "preflight"; codes: string[] }
  | { type: "export-confirmed"; validated: boolean }
  | { type: "lab-complete"; param: string; rows: number };

export type Workspace = "main" | "practice";
type Listener = (e: StudioEvent, ws: Workspace) => void;
const listeners = new Set<Listener>();

export function emitStudio(e: StudioEvent, ws: Workspace = "main") {
  for (const l of [...listeners]) {
    try { l(e, ws); } catch { /* a listener's failure never affects Studio */ }
  }
}
export function onStudio(fn: Listener) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
