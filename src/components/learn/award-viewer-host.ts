/**
 * One award renderer for the whole page: the inspector, the card studio and the reveal share it,
 * and it is disposed (GPU context released) when the last of them lets go. three.js and the
 * viewer load only here, on demand.
 */
import type { AwardViewer } from "@/studio/learn/award-viewer";

let viewer: AwardViewer | null = null;
let users = 0;

export async function acquireViewer(): Promise<AwardViewer | null> {
  users++;
  try {
    const mod = await import("@/studio/learn/award-viewer");
    if (!mod.webglAvailable()) { users--; return null; }
    viewer ??= new mod.AwardViewer();
    return viewer;
  } catch {
    users--;
    return null;
  }
}

export function releaseViewer() {
  users = Math.max(0, users - 1);
  if (users === 0 && viewer) { viewer.dispose(); viewer = null; }
}

/** For tests: whether a renderer currently exists. */
export const viewerAlive = () => viewer !== null;
