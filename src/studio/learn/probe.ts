/**
 * What a lesson can check in its practice workspace (read-only): Studio publishes this after
 * every render. Lessons complete steps from this state and from Studio events, never from the page.
 */
import type { PrepareSnapshot, PrepareStore } from "../prepare/store";
import type { PrintSettings } from "@/lib/slicing/settings/schema";

export interface StudioProbe {
  mode: "prepare" | "preview";
  /** The Prepare tool in use (move, rotate, scale, cut…) and whether painting is open. */
  tool: string;
  painting: boolean;
  store: PrepareStore | null;
  snap: PrepareSnapshot;
  settings: PrintSettings;
  printerId: string | null;
  /** The plate's current slice: its checks pass (nothing blocks the download), materials used. */
  generated: { validationOk: boolean; materials: number } | null;
  outdated: boolean;
  showingGenerated: boolean;
  colorMode: string;
  layerCount: number;
  /** Top layer shown (index) and whether a range or single layer is being inspected. */
  layerTop: number;
  layerMode: string;
  /** Lab candidates sliced in the current experiment. */
  labRows: number;
  /** Lab parameter of the current experiment (null: none). */
  labParam: string | null;
  hasBaseline: boolean;
}
