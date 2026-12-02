/**
 * The print-settings record kept with a registered print (print_artifacts.slice_config), so a
 * print made from Spoolroom-generated G-code can show and restore the settings it was sliced
 * with. Settings only — never geometry, file names or spool data. Versioned; validated both
 * when written (database) and when read back (here), so an old or tampered record can't
 * inject values the schema doesn't allow.
 */
import { Sha256 } from "@/lib/hash/sha256";
import { canonical, type SlicerCapabilities } from "./contract";
import { FIELDS, SETTINGS_VERSION, type PrintSettings, type SettingId } from "./settings/schema";
import { validateSettings } from "./settings/validate";
import { defaultSettings, SV06_SLICING, type QualityPresetId } from "./settings/presets";

export const SLICE_CONFIG_SCHEMA = "spoolroom.print-settings";

export interface SliceConfig {
  schema: typeof SLICE_CONFIG_SCHEMA;
  version: typeof SETTINGS_VERSION;
  engine: { id: string; version: string; build: string };
  printer: string;
  quality: QualityPresetId;
  settings: Omit<PrintSettings, "version">;
}

export function buildSliceConfig(settings: PrintSettings, quality: QualityPresetId, engine: SlicerCapabilities["engine"], printerId: string): { config: SliceConfig; hash: string } {
  const { version: _v, ...rest } = settings;
  void _v;
  const config: SliceConfig = { schema: SLICE_CONFIG_SCHEMA, version: SETTINGS_VERSION, engine: { id: engine.id, version: engine.version, build: engine.build }, printer: printerId, quality, settings: rest };
  return { config, hash: new Sha256().update(new TextEncoder().encode(canonical(config))).digestHex() };
}

/** Reads a stored record back; null when it isn't a valid, current-version record. */
export function parseSliceConfig(raw: unknown): { config: SliceConfig; settings: PrintSettings } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<SliceConfig>;
  if (r.schema !== SLICE_CONFIG_SCHEMA || r.version !== SETTINGS_VERSION || !r.settings || typeof r.settings !== "object") return null;
  const quality: QualityPresetId = r.quality === "fine" || r.quality === "draft" ? r.quality : "standard";
  const base = defaultSettings();
  const settings = { ...base } as PrintSettings;
  for (const f of FIELDS) {
    const v = (r.settings as Record<string, unknown>)[f.id];
    if (v !== undefined) (settings as unknown as Record<SettingId, unknown>)[f.id] = v;
  }
  if (validateSettings(settings, SV06_SLICING).some((i) => i.severity === "error" && i.code !== "printer_limit")) return null;
  return { config: { ...(r as SliceConfig), quality }, settings };
}
