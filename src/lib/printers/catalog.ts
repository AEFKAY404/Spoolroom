/**
 * The public printer catalog (v1.3.0): the printers anyone can pick in the public tools,
 * without an account. Built from the same definitions the household app uses — the reviewed
 * slicing profile (SV06_SLICING) and the viewer presets (PRESETS) — so there's no second copy
 * to drift. Static, versioned and frozen: it never comes from the database, and no household's
 * printers, names or settings are visible to guests.
 *
 * Slicing works only where a reviewed slicing profile matches (matchSlicingPrinter: the
 * original Sovol SV06). The other entries are build volumes for checking G-code bounds in the
 * analyzer. This release doesn't add printers.
 */
import { SV06_SLICING } from "@/lib/slicing/settings/presets";
import { PRESETS, type PrinterProfile } from "./profile";

export const PUBLIC_PRINTER_CATALOG_VERSION = "1.3.0-1";

const sv06: PrinterProfile = Object.freeze({
  id: `catalog:${SV06_SLICING.id}`, name: SV06_SLICING.name, model: SV06_SLICING.model,
  bedX: SV06_SLICING.bedX, bedY: SV06_SLICING.bedY, maxZ: SV06_SLICING.maxZ, origin: SV06_SLICING.origin, nozzleMm: SV06_SLICING.nozzleMm,
});

export const PUBLIC_PRINTERS: readonly PrinterProfile[] = Object.freeze([
  sv06,
  ...PRESETS.filter((p) => p.key !== "sv06").map((p) => Object.freeze({ id: `catalog:${p.key}`, name: p.profile.model ?? p.label, ...p.profile })),
]);
