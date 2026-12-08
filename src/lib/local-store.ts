/**
 * This browser's local storage, with a practice scope (Spoolroom Learn): while a lesson's
 * practice workspace is on screen, Studio's remembered preferences (printer, settings, budget,
 * view, calibration history, custom printers, autosave) are read from and written to memory only,
 * so a lesson never changes what the person's own Studio remembers. Pausing a lesson keeps its
 * memory for when it resumes; ending it drops it.
 */
let practice: Map<string, string> | null = null;
let active = false;

export function enterPracticeStorage() { practice = new Map(); active = true; }
export function pausePracticeStorage() { active = false; }
export function resumePracticeStorage() { if (practice) active = true; }
export function leavePracticeStorage() { practice = null; active = false; }
export const inPractice = () => active && practice !== null;

export function localGet(key: string): string | null {
  if (inPractice()) return practice!.get(key) ?? null;
  try { return localStorage.getItem(key); } catch { return null; }
}
export function localSet(key: string, value: string) {
  if (inPractice()) { practice!.set(key, value); return; }
  localStorage.setItem(key, value);
}
