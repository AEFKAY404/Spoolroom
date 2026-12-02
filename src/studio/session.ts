import type { GcodeAnalysis } from "@/lib/gcode";
import type { SliceConfig } from "@/lib/slicing/slice-config";

/**
 * Hands a local file (and its finished analysis, when there is one) between Analyze and
 * Studio within this tab. In memory only: a page reload, sign-out or closing the tab drops
 * it. Never written to localStorage, IndexedDB, caches or the network. Holding a File is a
 * reference to the user's chosen file, not a copy of its bytes.
 */
export interface LocalAnalysisResult {
  analysis: GcodeAnalysis;
  sha256: string;
  bytes: number;
  ms: number;
  thumbnail: { mime: string; base64: string } | null;
  fileName: string;
}

export interface StudioSession {
  file: File;
  result: LocalAnalysisResult | null;
  spoolId?: string | null;
  /** Registration the user chose in Studio (generated G-code): planned or already printed. */
  status?: "queued" | "completed";
  /** Settings the file was generated with in Studio (stored with the print; settings only). */
  sliceConfig?: { config: SliceConfig; hash: string };
}

let current: StudioSession | null = null;

export const studioSession = {
  set(s: StudioSession) {
    current = s;
  },
  get(): StudioSession | null {
    return current;
  },
  /** Returns and forgets the session. */
  take(): StudioSession | null {
    const s = current;
    current = null;
    return s;
  },
  clear() {
    current = null;
  },
};
