/**
 * What a Studio instance may do. One Studio (StudioShell, its workers, parsers, renderers,
 * geometry store, slicing engine, settings, safety checks and downloads) runs in two contexts:
 *
 *  - household (/studio, signed in): spool selection, print registration and the hand-offs to
 *    the household's analyse-and-register flow (/register) and print history;
 *  - guest (/slice, anyone): one Studio for models and G-code with no household integration at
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
  /** Hint under the button. */
  drop?: string;
  /** Formats the importer accepts, shown quietly under the hint. */
  formats?: string;
}

export interface StudioCapabilities {
  /** Spool selection, registration, history and the hand-off to /register. */
  household: boolean;
  /** The workspaces this Studio offers; the tabs appear only when there's more than one. */
  modes: readonly ("prepare" | "preview")[];
  /** Laid out under the public navigation bar instead of taking the whole screen. */
  embedded: boolean;
  /** Empty-state copy per workspace (defaults to the household wording). */
  empty?: { preview?: EmptyCopy; prepare?: EmptyCopy; prepareNoModel?: EmptyCopy };
  /** A line under the empty states. */
  privacyNote?: string;
  /** Public slicer: printers come from the catalog selector (docs/PRINTER_REGISTRY.md). */
  printerCatalog?: boolean;
  /**
   * A lesson's practice workspace (Spoolroom Learn): no project saving, opening, autosave or
   * recipes, and Studio's remembered preferences stay in memory (src/lib/local-store.ts).
   */
  practice?: boolean;
}

export const HOUSEHOLD_STUDIO: StudioCapabilities = { household: true, modes: ["prepare", "preview"], embedded: false };

export const PRIVACY_NOTE = "Your files never leave your device.";

/** The public Studio (/slice): one importer, models to Prepare and G-code to Preview. */
export function guestStudio(): StudioCapabilities {
  const open: EmptyCopy = { eyebrow: "Spoolroom Studio", title: "Open a file", text: "Import a 3D model or G-code to get started.", action: "Choose files", drop: "Drop your files anywhere.", formats: "STL · OBJ · 3MF · G-code" };
  return {
    household: false, modes: ["prepare", "preview"], embedded: true, privacyNote: PRIVACY_NOTE, printerCatalog: true,
    empty: {
      prepare: open,
      prepareNoModel: { eyebrow: "Prepare", title: "Prepare needs a 3D model", text: "Import an STL, OBJ or 3MF to arrange and slice it. Your G-code stays open in Preview.", action: "Choose files", drop: "Drop your files anywhere.", formats: "STL · OBJ · 3MF · G-code" },
      preview: open,
    },
  };
}

/** The practice workspace for lessons: the public Studio without project or household features. */
export function practiceStudio(): StudioCapabilities {
  return { ...guestStudio(), embedded: false, practice: true, privacyNote: "Practice workspace: nothing here changes your own projects, plates or settings." };
}
