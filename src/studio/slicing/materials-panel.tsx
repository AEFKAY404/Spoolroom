"use client";

/**
 * v2.7.2: the plate's materials on a printer qualified for automatic multi-material (several tool
 * heads; automatic changers once one qualifies). Compact: one row per loaded material, the purge
 * and prime tower settings, and the compatibility and request checks. Objects and parts are
 * assigned in their own panel (and painted with the paint tool); nothing here slices.
 */
import { Plus, Trash2 } from "lucide-react";
import { COLOR_PALETTE, DEFAULT_PURGE, materialCompatibility, type MaterialSlot, type PrinterMaterialCapability, type PurgeSettings } from "@/lib/slicing/multi-material";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import { cn } from "@/components/ui/cn";
import type { PlateMaterials } from "../scene/workspace";

const MATERIALS = ["PLA", "PLA+", "PETG", "TPU", "ABS", "ASA", "PA", "PC"];
const field = "h-7 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink";

export function slotFrom(settings: PrintSettings, i: number): MaterialSlot {
  return { color: COLOR_PALETTE[i % COLOR_PALETTE.length], material: settings.materialType, nozzleTemp: settings.nozzleTemp, nozzleTempFirstLayer: settings.nozzleTempFirstLayer };
}

export function MaterialsPanel({ profile, capability, value, settings, issues, set }: {
  profile: SlicingPrinterProfile;
  capability: PrinterMaterialCapability;
  value: PlateMaterials | null;
  settings: PrintSettings;
  /** Request checks about materials (from the slice request validation). */
  issues: string[];
  set: (m: PlateMaterials | undefined, label: string) => void;
}) {
  const tools = profile.tools && profile.tools.kind !== "single" ? profile.tools : null;
  const qualified = !!tools && !!profile.multiMaterial?.qualified;
  if (!qualified && !value) return null;
  const max = tools ? (tools.kind === "multi-extruder" ? tools.count : Math.min(15, tools.count)) : 1;
  if (!value) {
    return (
      <div data-testid="materials-panel">
        <p className="text-[12px] text-muted">{capability.summary}</p>
        <button type="button" className="mt-2 h-8 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2" data-testid="materials-enable"
          onClick={() => set({ slots: [slotFrom(settings, 0), slotFrom(settings, 1)], purge: { ...DEFAULT_PURGE } }, "Use several materials")}>
          Use several materials
        </button>
      </div>
    );
  }
  const slots = value.slots;
  const purge = value.purge;
  const put = (s: MaterialSlot[], label: string) => set({ ...value, slots: s }, label);
  const putSlot = (i: number, patch: Partial<MaterialSlot>, label: string) => put(slots.map((x, k) => (k === i ? { ...x, ...patch } : x)), label);
  const putPurge = (patch: Partial<PurgeSettings>, label: string) => set({ ...value, purge: { ...purge, ...patch } }, label);
  const compat = tools && slots.length > 1 ? materialCompatibility(slots, tools.kind) : [];
  const num = (v: string, lo: number, hi: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  return (
    <div className="space-y-2" data-testid="materials-panel">
      {!qualified && <p className="text-[12px] text-warn" role="alert">This printer isn&apos;t qualified for several materials, so these are ignored and the plate prints in one material. {capability.summary}</p>}
      <ul className="space-y-1.5">
        {slots.map((sl, i) => (
          <li key={i} className="flex flex-wrap items-center gap-1.5" data-testid={`material-${i + 1}`}>
            <span className="num w-7 text-[11.5px] text-muted">{tools?.kind === "multi-extruder" ? `T${i}` : i + 1}</span>
            <input type="color" value={sl.color} onChange={(e) => putSlot(i, { color: e.target.value.toUpperCase() }, "Material colour")} aria-label={`Material ${i + 1} colour`} className="size-7 rounded border border-line bg-surface p-0.5" />
            <select className={field} value={sl.material} onChange={(e) => putSlot(i, { material: e.target.value }, "Material type")} aria-label={`Material ${i + 1} type`}>
              {[...new Set([sl.material, ...MATERIALS])].map((m) => <option key={m}>{m}</option>)}
            </select>
            <label className="flex items-center gap-1 text-[11.5px] text-muted">
              <input className={cn(field, "num w-14")} type="number" min={150} max={profile.maxNozzleTempC} value={sl.nozzleTemp} aria-label={`Material ${i + 1} nozzle temperature`} data-testid={`material-${i + 1}-temp`}
                onChange={(e) => putSlot(i, { nozzleTemp: num(e.target.value, 150, profile.maxNozzleTempC, sl.nozzleTemp) }, "Material temperature")} /> °C
            </label>
            <input className={cn(field, "min-w-0 flex-1")} value={sl.label ?? ""} placeholder="Name (optional)" maxLength={40} aria-label={`Material ${i + 1} name`}
              onChange={(e) => putSlot(i, { label: e.target.value || undefined }, "Material name")} />
            {slots.length > 1 && <button type="button" className="rounded p-1 text-muted hover:text-danger" onClick={() => put(slots.filter((_, k) => k !== i), "Remove material")} aria-label={`Remove material ${i + 1}`}><Trash2 size={13} /></button>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-1.5">
        {slots.length < max && <button type="button" className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[12px] hover:bg-surface-2" onClick={() => put([...slots, slotFrom(settings, slots.length)], "Add material")} data-testid="material-add"><Plus size={12} /> Material</button>}
        <button type="button" className="h-7 rounded-md px-2 text-[12px] text-muted hover:bg-surface-2 hover:text-ink" onClick={() => set(undefined, "One material")} data-testid="materials-off">Use one material</button>
      </div>

      <details className="rounded-lg border border-line px-2.5 py-2 text-[12px]" data-testid="purge-settings">
        <summary className="cursor-pointer text-ink-2">Purge and prime tower</summary>
        <div className="mt-2 grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1.5">
          <label htmlFor="pt-on">Prime tower</label>
          <input id="pt-on" type="checkbox" checked={purge.primeTower} disabled={tools?.kind === "changer"} onChange={(e) => putPurge({ primeTower: e.target.checked }, "Prime tower")} data-testid="purge-tower" />
          <label htmlFor="pt-w">Tower width (mm)</label>
          <input id="pt-w" className={cn(field, "num w-16")} type="number" min={5} max={200} value={purge.towerWidth} onChange={(e) => putPurge({ towerWidth: num(e.target.value, 5, 200, purge.towerWidth) }, "Prime tower width")} />
          <label htmlFor="pt-place">Tower position</label>
          <select id="pt-place" className={field} value={purge.tower.placement} data-testid="purge-placement"
            onChange={(e) => putPurge({ tower: e.target.value === "fixed" ? { placement: "fixed", x: Math.round(profile.bedX * 0.75), y: Math.round(profile.bedY * 0.75) } : { placement: "auto" } }, "Prime tower position")}>
            <option value="auto">Automatic</option>
            <option value="fixed">Fixed</option>
          </select>
          {purge.tower.placement === "fixed" && (() => {
            const t = purge.tower;
            return (
              <>
                <span>X / Y (mm, tower corner)</span>
                <span className="flex gap-1">
                  <input className={cn(field, "num w-16")} type="number" value={t.x} aria-label="Tower X" onChange={(e) => putPurge({ tower: { ...t, x: num(e.target.value, -1000, 1000, t.x) } }, "Prime tower position")} />
                  <input className={cn(field, "num w-16")} type="number" value={t.y} aria-label="Tower Y" onChange={(e) => putPurge({ tower: { ...t, y: num(e.target.value, -1000, 1000, t.y) } }, "Prime tower position")} />
                </span>
              </>
            );
          })()}
          {tools?.kind === "multi-extruder" ? (
            <>
              <label htmlFor="pt-pv">Prime per tool change (mm³)</label>
              <input id="pt-pv" className={cn(field, "num w-16")} type="number" min={5} max={300} value={purge.primeVolume ?? ""} placeholder="printer" data-testid="purge-prime-volume"
                onChange={(e) => putPurge({ primeVolume: e.target.value === "" ? undefined : num(e.target.value, 5, 300, purge.primeVolume ?? 45) }, "Prime volume")} />
            </>
          ) : (
            <>
              <label htmlFor="pt-fm">Flush multiplier</label>
              <input id="pt-fm" className={cn(field, "num w-16")} type="number" min={0.1} max={3} step={0.1} value={purge.flushMultiplier} data-testid="purge-multiplier" onChange={(e) => putPurge({ flushMultiplier: num(e.target.value, 0.1, 3, purge.flushMultiplier) }, "Flush multiplier")} />
              <label htmlFor="pt-fi">Purge into infill</label>
              <input id="pt-fi" type="checkbox" checked={purge.flushIntoInfill} onChange={(e) => putPurge({ flushIntoInfill: e.target.checked }, "Purge into infill")} />
              <label htmlFor="pt-fs">Purge into support</label>
              <input id="pt-fs" type="checkbox" checked={purge.flushIntoSupport} onChange={(e) => putPurge({ flushIntoSupport: e.target.checked }, "Purge into support")} />
            </>
          )}
        </div>
        <p className="mt-2 text-[11px] text-muted">The engine places the tower from its real footprint; Spoolroom checks every move stays on the bed and outside excluded areas, and refuses the G-code otherwise. {tools?.kind === "multi-extruder" ? "Each tool primes on the tower after it changes; less priming saves filament but can leave the first lines thin: compare in Lab and inspect in Preview before printing." : "Lower flushing saves filament but can mix colours: compare in Lab before printing."}</p>
      </details>

      {compat.map((c) => <p key={c.message} className={cn("text-[11.5px]", c.level === "conflict" ? "text-danger" : "text-warn")} role={c.level === "conflict" ? "alert" : undefined} data-testid="material-compat">{c.message}</p>)}
      {issues.map((m) => <p key={m} className="text-[11.5px] text-danger" role="alert">{m}</p>)}
      <p className="text-[11px] text-muted">Select an object or part to choose its material, or paint materials on it. Unassigned objects print in material 1.</p>
    </div>
  );
}
