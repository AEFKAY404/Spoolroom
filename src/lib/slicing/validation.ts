/**
 * Physical-validation status of printer profiles, and the reviewed validation prints
 * (docs/PRINTER_VALIDATION.md).
 *
 * Until a printer profile + material has passed supervised test prints, its G-code downloads
 * are experimental: allowed only after an explicit acknowledgement, which is never a
 * validation (src/lib/slicing/export.ts). The reviewed validation prints — an exact reviewed
 * model with exactly the reviewed settings — have their own inspection-sheet flow.
 *
 * Changing a status here is a release decision. It is made only after the owner reports the
 * supervised results, and is recorded in docs/PRINTER_VALIDATION.md.
 */
import { defaultSettings, type QualityPresetId } from "./settings/presets";
import type { MaterialType, PrintSettings } from "./settings/schema";

export type ProfileValidation = "unvalidated" | "initially-validated";

/** Status per `${printerProfileId}:${material}`. Anything not listed is unvalidated. */
export const PROFILE_VALIDATION: Readonly<Record<string, ProfileValidation>> = {
  "sovol-sv06:PLA": "unvalidated",
};

export function validationStatus(printerId: string | null | undefined, material: MaterialType): ProfileValidation {
  return (printerId && PROFILE_VALIDATION[`${printerId}:${material}`]) || "unvalidated";
}

/** Whether ordinary printer-ready export is offered for this printer + material. */
export function exportUnlocked(printerId: string | null | undefined, material: MaterialType): boolean {
  return validationStatus(printerId, material) === "initially-validated";
}

export interface ValidationStage {
  id: "first-layer" | "calibration-cube";
  n: 1 | 2;
  title: string;
  /** Static, reviewed model served by Spoolroom itself. */
  file: string;
  fileName: string;
  /** SHA-256 of the model file's bytes: only this exact model qualifies. */
  sha256: string;
  printerId: "sovol-sv06";
  material: MaterialType;
  quality: QualityPresetId;
  /** Differences from the SV06 Standard PLA preset (the same as scripts/validation/build-package.ts). */
  overrides: Partial<PrintSettings>;
  /** Concise inspection sheet shown before the download. */
  sheet: { before: string[]; during: string[]; pass: string[] };
}

const COMMON_BEFORE = [
  "Bed clean and dry, PLA loaded, nozzle free of old filament.",
  "Firmware checked from a terminal: M115 names it; M420 V prints a stored bed mesh (the file only loads one with M420 S1, and without it prints unlevelled); and you've seen what G27 P2 does on the homed, idle printer. None of this is verified for you.",
  "You've read the file's start and end G-code and compared them with your usual slicer's.",
  "The prime line runs along the left edge (X 0.1–0.4, Y 10–150): make sure nothing on the bed is in the nozzle's way there.",
  "The file sets the nozzle to 150 °C before homing, then heats the bed to 55 °C and the nozzle to 220 °C and waits for both. Those are well below the SV06's 300 °C / 100 °C limits.",
  "You're at the printer for the whole print, with a hand near the power switch or the stop control.",
];

export const VALIDATION_STAGES: readonly ValidationStage[] = [
  {
    id: "first-layer", n: 1, title: "First-layer patch (60 × 60 mm)",
    file: "/validation/first-layer-60x60.stl", fileName: "first-layer-60x60.stl",
    sha256: "b009a23a607b1b99317a4a5113116d1c076118f303c65c0a7dfe932773d7cfc0",
    printerId: "sovol-sv06", material: "PLA", quality: "standard", overrides: { adhesion: "skirt" },
    sheet: {
      before: COMMON_BEFORE,
      during: [
        "Watch the prime lines and the skirt: they should be continuous and lightly squished, not transparent and not ridged.",
        "Stop immediately if the nozzle scrapes the bed, filament doesn't stick, or anything smells or sounds wrong.",
      ],
      pass: [
        "The patch is one even, closed sheet with no gaps between lines and no rough ridges.",
        "It peels off in one piece and measures about 0.2 mm thick (0.15–0.25 mm).",
      ],
    },
  },
  {
    id: "calibration-cube", n: 2, title: "20 mm calibration cube",
    file: "/validation/calibration-cube-20mm.stl", fileName: "calibration-cube-20mm.stl",
    sha256: "82deb3544ca33de16f097915051e9cd6a40986866ff0ca4ae687a116309b4ac5",
    printerId: "sovol-sv06", material: "PLA", quality: "standard", overrides: { infillDensity: 15 },
    sheet: {
      before: COMMON_BEFORE,
      during: [
        "First layer as good as in stage 1; no layer shifts, no grinding from the extruder.",
        "At the end the nozzle lifts 2 mm and the file sends G27 P2 (park). Firmware without park support is expected to answer \"Unknown command\" and stay put — expected, not verified. Note what happens.",
        "Afterwards the heaters, fan and X/Y/E motors switch off.",
      ],
      pass: [
        "X, Y and Z each measure 20.0 mm ± 0.2 mm with calipers.",
        "Walls are straight, the top surface is closed, and there are no layer shifts or gaps.",
      ],
    },
  },
];

/** Settings that come from the spool, not the profile: they may differ. */
const PHYSICAL = new Set<keyof PrintSettings>(["filamentDiameter", "density", "version"]);

export function stageSettings(stage: ValidationStage): PrintSettings {
  return { ...defaultSettings(stage.material, stage.quality), ...stage.overrides };
}

export interface PlateObject {
  sha256: string;
  scale: readonly number[];
  rotationDeg: readonly number[];
}

/**
 * The validation stage this exact plate + settings is, or null. It must be the single reviewed
 * model, unscaled and unrotated, with every non-physical setting exactly as reviewed.
 */
export function validationStageFor(plate: readonly PlateObject[], settings: PrintSettings, quality: QualityPresetId, printerId: string | null | undefined): ValidationStage | null {
  if (plate.length !== 1) return null;
  const o = plate[0];
  const stage = VALIDATION_STAGES.find((s) => s.sha256 === o.sha256.toLowerCase());
  if (!stage || stage.printerId !== printerId || quality !== stage.quality) return null;
  if (o.scale.some((v) => Math.abs(v - 1) > 1e-9) || o.rotationDeg.some((v) => Math.abs(v) > 1e-9)) return null;
  const want = stageSettings(stage);
  for (const k of Object.keys(want) as (keyof PrintSettings)[]) {
    if (PHYSICAL.has(k)) continue;
    if (want[k] !== settings[k]) return null;
  }
  for (const k of Object.keys(settings) as (keyof PrintSettings)[]) if (!(k in want) && !PHYSICAL.has(k)) return null;
  return stage;
}

export function validationFileName(stage: ValidationStage, settingsHash: string) {
  return `spoolroom-validation-${stage.n}-${stage.id}_sv06-pla_${settingsHash.slice(0, 12)}.gcode`;
}
