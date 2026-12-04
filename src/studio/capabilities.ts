/**
 * What a Studio instance may do. One Studio (StudioShell, its workers, parsers, renderers,
 * geometry store, slicing engine, settings, safety checks and downloads) runs in two contexts:
 *
 *  - household (/studio, signed in): spool selection, print registration and the hand-offs to
 *    the household's analyse-and-register flow (/register) and print history;
 *  - guest (/, /analyze, /slice, anyone): the same processing with no household integration at
 *    all — no spools, no registration, no accounting, no Supabase.
 *
 * Components read these capabilities instead of checking who is signed in. They gate the UI
 * only; authorisation stays on the server (route protection in src/proxy.ts, RLS in the
 * database), so a guest page never has household data to show in the first place.
 */
export interface EmptyCopy {
  eyebrow: string;
  title: string;
  text: string;
  /** Button label; without one the empty state has no button. */
  action?: string;
  /** Second button (home): choose 3D models, handed to the slicer. */
  modelAction?: string;
  /** Hint under the buttons. */
  drop?: string;
}

export interface StudioCapabilities {
  /** Spool selection, registration, history and the hand-off to /register. */
  household: boolean;
  /** The workspaces this Studio offers; the tabs appear only when there's more than one. */
  modes: readonly ("prepare" | "preview")[];
  /** Laid out under the public navigation bar instead of taking the whole screen. */
  embedded: boolean;
  /** Empty-state copy per workspace (defaults to the household wording). */
  empty?: { preview?: EmptyCopy; prepare?: EmptyCopy };
  /** A line under the empty states. */
  privacyNote?: string;
  /** Public slicer: printers come from the catalog selector (docs/PRINTER_REGISTRY.md). */
  printerCatalog?: boolean;
}

export const HOUSEHOLD_STUDIO: StudioCapabilities = { household: true, modes: ["prepare", "preview"], embedded: false };

export const PRIVACY_NOTE = "Your files never leave your device.";

export function guestStudio(tool: "home" | "analyze" | "slice"): StudioCapabilities {
  if (tool === "slice") {
    return {
      household: false, modes: ["prepare", "preview"], embedded: true, privacyNote: PRIVACY_NOTE, printerCatalog: true,
      empty: {
        prepare: { eyebrow: "Slice STL", title: "Import a 3D model", text: "STL, OBJ or 3MF. Arrange it, slice it and download the G-code, right in your browser.", action: "Choose models" },
        preview: { eyebrow: "Preview", title: "Nothing sliced yet", text: "Slice the plate in Prepare to see its G-code here." },
      },
    };
  }
  return {
    household: false, modes: ["preview"], embedded: true, privacyNote: PRIVACY_NOTE,
    empty: {
      preview: tool === "home"
        ? { eyebrow: "Spoolroom", title: "From file to print.", text: "Check a G-code file before you print it, or slice a 3D model for your printer — right in your browser.", action: "Open G-code", modelAction: "Slice a 3D model", drop: "Drop G-code, STL, OBJ or 3MF anywhere" }
        : { eyebrow: "Analyze G-code", title: "Open a G-code file", text: "Toolpaths, layers, time and filament, right in your browser.", action: "Open G-code", drop: "or drop a .gcode file anywhere" },
    },
  };
}
