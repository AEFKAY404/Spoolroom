"use client";

/**
 * Slicer controls — interactive design prototype (development only, see ./page.tsx).
 *
 * Direction: a unified print-configuration control in the Studio toolbar. Its left half is the
 * machine (printer · nozzle · material), its right half a live summary of the print settings
 * (quality · infill · supports · adhesion). Either half opens one anchored panel; the summary
 * items jump straight to their section. The panel has two views over ONE settings object:
 * Recommended (the few settings most prints need, with progressive disclosure) and Custom
 * (every engine-supported field from the schema, by category, with search).
 *
 * Settings follow Studio's model exactly: preset defaults + per-field overrides; a field is
 * "modified" when its value differs from the preset. Everything shown in the summary is read
 * from that object. The viewport is a drawn stand-in that reacts to supports and adhesion.
 */

import {
  ArrowDownToLine, Box, Check, ChevronDown, Download, FileUp, FlaskConical, Grid3x3, Layers, LayoutGrid, Lock, Maximize2, Minus,
  MousePointer2, Move, PanelRightClose, PanelRightOpen, Plus, Printer, Rotate3d, RotateCcw, Route, Ruler, Scaling, Scan, Scissors,
  Search, SquareDashed, Trash2, Undo2, Redo2, X, ZoomIn, Clock, Weight,
} from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/components/ui/cn";
import { ORCA_SETTINGS_SUPPORT } from "@/lib/slicing/engines/orcawasm/mapping";
import { MATERIAL_PRESETS, QUALITY_PRESETS, SV06_SLICING, defaultSettings, type SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import { FIELDS, FIELD_BY_ID, type Field, type MaterialType, type NumberField, type PrintSettings, type SectionId, type SettingId } from "@/lib/slicing/settings/schema";
import { validateSettings, type SettingIssue } from "@/lib/slicing/settings/validate";
import { PRINTERS, nozzlesOf, printerById, type ProtoPrinter, type QualityOption } from "./fixtures";

export type ProtoState = "empty" | "model" | "recommended" | "custom" | "supports" | "adhesion" | "modified" | "printer" | "preview";

type View = "recommended" | "custom";
type Focus = "quality" | "strength" | "supports" | "adhesion" | null;
type Overrides = Partial<Record<SettingId, PrintSettings[SettingId]>>;

const QUALITY_FIELDS: SettingId[] = ["layerHeight", "firstLayerHeight", "topLayers", "bottomLayers", "wallLoops"];
const MATERIAL_FIELDS: SettingId[] = ["nozzleTemp", "nozzleTempFirstLayer", "bedTemp", "bedTempFirstLayer", "flowRatio", "maxVolumetricSpeed", "fanMin", "fanMax", "noCoolingFirstLayers", "overhangFan"];
const OPTIONS = ORCA_SETTINGS_SUPPORT.options;

/** Custom categories: the schema's sections, in the order people look for them. */
const CATEGORIES: { id: SectionId; label: string }[] = [
  { id: "quality", label: "Quality" },
  { id: "strength", label: "Strength" },
  { id: "supports", label: "Supports" },
  { id: "adhesion", label: "Bed adhesion" },
  { id: "filament", label: "Material" },
  { id: "speed", label: "Speed" },
  { id: "cooling", label: "Cooling" },
  { id: "advanced", label: "Retraction & travel" },
];

const subscribeWide = (cb: () => void) => {
  const m = matchMedia("(min-width: 1280px)");
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

// ---- Settings model ----------------------------------------------------------------------------

/**
 * Preset values for a printer + material + quality. The reviewed SV06 uses Studio's own presets.
 * For catalog printers Studio starts from the upstream chain (`cat.base`); the prototype
 * approximates it with the standard preset, the process layer height and nozzle-scaled widths.
 */
function presetFor(p: ProtoPrinter, material: MaterialType, q: QualityOption): PrintSettings {
  if (p.reviewed && q.preset) return defaultSettings(material, q.preset);
  const s = defaultSettings(material, "standard");
  const w = Math.round(p.nozzle * 1.1 * 100) / 100;
  return { ...s, layerHeight: q.layerHeight, firstLayerHeight: Math.max(q.layerHeight, Math.round(p.nozzle * 0.6 * 100) / 100), lineWidth: w, outerWallWidth: w, innerWallWidth: w, infillWidth: w, topSurfaceWidth: w, supportWidth: w };
}

/** The validation profile: the reviewed SV06, or one derived from the catalog entry for the prototype. */
function slicingProfile(p: ProtoPrinter): SlicingPrinterProfile {
  if (p.reviewed) return SV06_SLICING;
  const lhs = p.qualities.map((q) => q.layerHeight);
  return { ...SV06_SLICING, id: `catalog:${p.id}`, name: p.model, model: p.model, nozzleMm: p.nozzle, materials: p.materials, layerHeight: { min: Math.min(...lhs, p.nozzle * 0.2), max: Math.max(...lhs, p.nozzle * 0.75) }, maxSpeedXY: 0 };
}

const fmt = (v: number, dp = 2) => (Math.round(v * 10 ** dp) / 10 ** dp).toFixed(dp);
const lh = (v: number) => `${fmt(v, 2)} mm`;

function infillWord(d: number) {
  if (d === 0) return "Hollow — walls and shells only";
  if (d <= 10) return "Light — display pieces";
  if (d <= 25) return "Standard — most prints";
  if (d <= 50) return "Strong — functional parts";
  if (d < 100) return "Very strong — heavy load";
  return "Solid";
}

// ---- Icons (lucide-style, 24 grid, 1.75 stroke) -----------------------------------------------

const ico = { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
function InfillIcon() {
  return <svg {...ico}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 12 12 4M4 20 20 4M12 20l8-8" /></svg>;
}
function SupportIcon() {
  return <svg {...ico}><path d="M3 5h18v4H3z" /><path d="M15 9v11h5V9" /><path d="M6 9v2m0 3v2m0 3v1M10 9v2m0 3v2m0 3v1" /></svg>;
}
function AdhesionIcon() {
  return <svg {...ico}><path d="M8 4h8v12H8z" /><path d="M3 20h18M5 16.5h3m8 0h3" /></svg>;
}
function QualityIcon() {
  return <svg {...ico}><path d="M4 6h16M4 10h16M4 14h16M4 18h16" /></svg>;
}

// ---- Primitive controls ------------------------------------------------------------------------

function Switch({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; id?: string }) {
  return (
    <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={cn("relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border transition-colors duration-150", checked ? "border-accent bg-accent" : "border-line-strong bg-sunken hover:border-faint")}>
      <span className={cn("block size-4 rounded-full shadow-[0_1px_2px_rgb(0_0_0/0.3)] transition-transform duration-150", checked ? "translate-x-[18px] bg-accent-ink" : "translate-x-[2px] bg-ink-2")} />
    </button>
  );
}

function Seg<T extends string>({ value, options, onChange, label, size = "md" }: { value: T; options: { value: T; label: React.ReactNode; hint?: string; title?: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string; size?: "md" | "lg" }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border border-line bg-sunken p-0.5"
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const enabled = options.filter((o) => !o.disabled);
        const i = enabled.findIndex((o) => o.value === value);
        const next = enabled[(i + (e.key === "ArrowRight" ? 1 : enabled.length - 1)) % enabled.length];
        onChange(next.value);
        (e.currentTarget.querySelector(`[data-v="${next.value}"]`) as HTMLElement | null)?.focus();
      }}>
      {options.map((o) => (
        <button key={o.value} data-v={o.value} type="button" role="radio" aria-checked={value === o.value} tabIndex={value === o.value ? 0 : -1} disabled={o.disabled} title={o.title} onClick={() => onChange(o.value)}
          className={cn("flex min-w-0 flex-1 flex-col items-center justify-center rounded-md px-2 font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-35",
            size === "lg" ? "py-1.5 text-[12.5px]" : "py-1 text-[12px]",
            value === o.value ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.18)]" : "text-muted hover:text-ink")}>
          <span className="truncate">{o.label}</span>
          {o.hint && <span className={cn("num mt-0.5 text-[10.5px] font-normal", value === o.value ? "text-muted" : "text-faint")}>{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

/** A numeric field: type a value, Enter/blur commits, Escape reverts, ↑/↓ steps (⇧ ×10). */
function NumField({ value, field, onCommit, disabled, id, width = "w-[104px]", unit }: { value: number; field: NumberField; onCommit: (v: number) => void; disabled?: boolean; id?: string; width?: string; unit?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const dp = field.step >= 1 ? 0 : String(field.step).split(".")[1]?.length ?? 2;
  const clamp = (n: number) => Math.min(field.max, Math.max(field.min, n));
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft.replace(",", "."));
    setDraft(null);
    if (Number.isFinite(n)) onCommit(field.integer ? Math.round(clamp(n)) : clamp(n));
  };
  return (
    <span className={cn("flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-1.5 transition-colors focus-within:border-ink-2 hover:border-line-strong", disabled && "opacity-50", width)}>
      <input id={id} inputMode="decimal" disabled={disabled} value={draft ?? fmt(value, dp)} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") { e.stopPropagation(); setDraft(null); e.currentTarget.blur(); }
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const n = clamp(+(value + (e.key === "ArrowUp" ? 1 : -1) * field.step * (e.shiftKey ? 10 : 1)).toFixed(4));
            setDraft(null);
            onCommit(n);
          }
        }}
        className="ring-on-wrapper num h-full w-full min-w-0 bg-transparent text-right text-[12.5px] text-ink outline-none" />
      <span className="shrink-0 text-[10.5px] text-faint">{unit ?? field.unit}</span>
    </span>
  );
}

function Stepper({ value, min, max, step = 1, onChange, label, format }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; label: string; format?: (v: number) => string }) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, +v.toFixed(4))));
  return (
    <div className="flex h-7 items-center rounded-md border border-line bg-surface" role="group" aria-label={label}>
      <button type="button" onClick={() => set(value - step)} disabled={value <= min} className="flex h-full w-7 items-center justify-center rounded-l-md text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30" aria-label={`Decrease ${label}`}><Minus size={12} /></button>
      <span className="num min-w-[52px] px-1 text-center text-[12.5px]" aria-live="polite">{format ? format(value) : value}</span>
      <button type="button" onClick={() => set(value + step)} disabled={value >= max} className="flex h-full w-7 items-center justify-center rounded-r-md text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30" aria-label={`Increase ${label}`}><Plus size={12} /></button>
    </div>
  );
}

function Select({ value, onChange, options, label, disabled, className }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string; disabled?: boolean; className?: string }) {
  return (
    <span className={cn("relative inline-flex", className)}>
      <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
        className="h-7 w-full appearance-none rounded-md border border-line bg-surface pr-7 pl-2 text-[12.5px] text-ink transition-colors hover:border-line-strong disabled:opacity-50">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <ChevronDown size={13} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted" aria-hidden />
    </span>
  );
}

/** Small accent dot + reset, shown only when a value differs from its preset. */
function ModMark({ on, onReset, what, preset }: { on: boolean; onReset: () => void; what: string; preset?: string }) {
  return (
    <button type="button" onClick={onReset} disabled={!on} tabIndex={on ? 0 : -1} aria-label={`Reset ${what}${preset ? ` to ${preset}` : ""}`} title={preset ? `Reset to ${preset}` : "Reset"}
      className={cn("group flex size-6 shrink-0 items-center justify-center rounded-md transition-opacity", on ? "opacity-100 hover:bg-surface-2" : "pointer-events-none opacity-0")}>
      <span className="size-1.5 rounded-full bg-accent group-hover:hidden" aria-hidden />
      <RotateCcw size={12} className="hidden text-ink-2 group-hover:block" aria-hidden />
    </button>
  );
}

/** Height-animated disclosure (no layout jump, no spring). */
function Reveal({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("grid transition-[grid-template-rows,opacity] duration-200 ease-out", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")} aria-hidden={!open} inert={!open}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

// ---- The prototype -----------------------------------------------------------------------------

interface Snapshot { printerId: string; material: MaterialType; qualityId: string; overrides: Overrides }
interface Toast { text: string; undo?: Snapshot }

function initialFor(s: ProtoState) {
  const p = printerById(s === "printer" ? "creality-k1-0.6-nozzle" : "sovol-sv06-0.4-nozzle");
  const o: Overrides = {};
  if (s === "supports") Object.assign(o, { supportEnabled: true, supportType: "tree" });
  if (s === "adhesion") Object.assign(o, { adhesion: "brim", brimWidth: 6 });
  if (s === "modified") Object.assign(o, { layerHeight: 0.16, infillDensity: 25, wallLoops: 4 });
  if (s === "preview") Object.assign(o, { infillDensity: 20 });
  const panel: { view: View; focus: Focus } | null =
    s === "recommended" || s === "modified" ? { view: "recommended", focus: null }
    : s === "supports" ? { view: "recommended", focus: "supports" }
    : s === "adhesion" ? { view: "recommended", focus: "adhesion" }
    : s === "custom" ? { view: "custom", focus: null } : null;
  return { printerId: p.id, qualityId: p.defaultQuality, overrides: o, panel, machine: s === "printer", model: s !== "empty", mode: s === "preview" ? "preview" as const : "prepare" as const };
}

export function Prototype({ initial }: { initial: ProtoState }) {
  const init = useMemo(() => initialFor(initial), [initial]);
  const [printerId, setPrinterId] = useState(init.printerId);
  const [material, setMaterial] = useState<MaterialType>("PLA");
  const [qualityId, setQualityId] = useState(init.qualityId);
  const [overrides, setOverrides] = useState<Overrides>(init.overrides);
  const [panel, setPanel] = useState(init.panel);
  const [lastView, setLastView] = useState<View>(init.panel?.view ?? "recommended");
  const [machineOpen, setMachineOpen] = useState(init.machine);
  const [hasModel, setHasModel] = useState(init.model);
  const [selected, setSelected] = useState(true);
  const [mode, setMode] = useState<"prepare" | "preview">(init.mode);
  const [sliced, setSliced] = useState<PrintSettings | null>(null);
  const wide = useSyncExternalStore(subscribeWide, () => matchMedia("(min-width: 1280px)").matches, () => true);
  const [inspectorPref, setInspector] = useState<boolean | null>(null);
  const inspector = inspectorPref ?? wide;
  const [toast, setToast] = useState<Toast | null>(init.machine ? { text: "Quality set to Standard · 0.30 mm for the 0.6 mm nozzle. Your other changes were kept." } : null);
  const [dark, setDark] = useState(true);
  const [stateSel, setStateSel] = useState<ProtoState>(initial);

  // The prototype starts in the dark workspace, like the public slicer.
  useLayoutEffect(() => {
    const prev = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    return () => { if (prev) document.documentElement.dataset.theme = prev; };
  }, [dark]);

  const printer = printerById(printerId);
  const quality = printer.qualities.find((q) => q.id === qualityId) ?? printer.qualities[0];
  const base = useMemo(() => presetFor(printer, material, quality), [printer, material, quality]);
  const settings = useMemo(() => ({ ...base, ...overrides }) as PrintSettings, [base, overrides]);
  const issues = useMemo(() => validateSettings(settings, slicingProfile(printer), ORCA_SETTINGS_SUPPORT), [settings, printer]);
  const modified = useCallback((id: SettingId) => id in overrides && overrides[id] !== base[id], [overrides, base]);
  const modCount = FIELDS.filter((f) => modified(f.id)).length;

  // Opening Preview directly (no slice yet) shows the current settings as sliced.
  const shownSlice = sliced ?? (mode === "preview" ? settings : null);
  const outdated = !!sliced && JSON.stringify(sliced) !== JSON.stringify(settings);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const snap = (): Snapshot => ({ printerId, material, qualityId, overrides });
  const restore = (s: Snapshot) => { setPrinterId(s.printerId); setMaterial(s.material); setQualityId(s.qualityId); setOverrides(s.overrides); setToast(null); };

  const setField = <K extends SettingId>(id: K, v: PrintSettings[K]) =>
    setOverrides((o) => {
      const n = { ...o, [id]: v };
      if (base[id] === v) delete n[id];
      return n;
    });
  const resetField = (id: SettingId) => setOverrides((o) => { const n = { ...o }; delete n[id]; return n; });
  const resetAll = () => { const s = snap(); setOverrides({}); setToast({ text: `Restored ${quality.name} defaults.`, undo: s }); };

  /** A preset replaces only its own fields; anything it replaces is announced with Undo. */
  const chooseQuality = (id: string) => {
    if (id === qualityId) return;
    const s = snap();
    const lost = QUALITY_FIELDS.filter((f) => f in overrides);
    setQualityId(id);
    setOverrides((o) => { const n = { ...o }; for (const f of QUALITY_FIELDS) delete n[f]; return n; });
    const q = printer.qualities.find((x) => x.id === id)!;
    if (lost.length) setToast({ text: `${q.name} replaced your ${lost.map((f) => FIELD_BY_ID.get(f)!.label.toLowerCase()).join(", ")}.`, undo: s });
  };
  const chooseMaterial = (m: MaterialType) => {
    if (m === material) return;
    const s = snap();
    const lost = MATERIAL_FIELDS.filter((f) => f in overrides);
    setMaterial(m);
    setOverrides((o) => { const n = { ...o }; for (const f of MATERIAL_FIELDS) delete n[f]; return n; });
    const mp = MATERIAL_PRESETS[m].values;
    setToast({ text: `${m}: nozzle ${mp.nozzleTemp} °C · bed ${mp.bedTemp} °C${lost.length ? ` — replaced ${lost.length} temperature/cooling change${lost.length > 1 ? "s" : ""}` : ""}.`, undo: s });
  };
  const choosePrinter = (id: string) => {
    if (id === printerId) return;
    const s = snap();
    const p = printerById(id);
    const msgs: string[] = [];
    const nextQ = p.qualities.find((q) => Math.abs(q.layerHeight - quality.layerHeight) < 1e-6 && q.name === quality.name) ?? p.qualities.find((q) => q.id === p.defaultQuality)!;
    msgs.push(`Quality ${nextQ.name} · ${lh(nextQ.layerHeight)}${p.nozzle !== printer.nozzle ? ` for the ${p.nozzle} mm nozzle` : ""}`);
    if (!p.materials.includes(material)) { msgs.push(`${material} isn't offered for this printer — switched to ${p.materials[0]}`); setMaterial(p.materials[0]); }
    // Width overrides belong to a nozzle; drop them when the nozzle changes.
    const widths: SettingId[] = ["lineWidth", "outerWallWidth", "innerWallWidth", "infillWidth", "topSurfaceWidth", "supportWidth"];
    setOverrides((o) => { const n = { ...o }; for (const f of [...QUALITY_FIELDS, ...(p.nozzle !== printer.nozzle ? widths : [])]) delete n[f]; return n; });
    setPrinterId(id);
    setQualityId(nextQ.id);
    setToast({ text: `${msgs.join(". ")}. Your other changes were kept.`, undo: s });
  };

  const openPanel = (focus: Focus = null, view?: View) => { setMachineOpen(false); setPanel({ view: view ?? lastView, focus }); };
  const setView = (v: View) => { setLastView(v); setPanel((p) => (p ? { ...p, view: v, focus: null } : p)); };

  const jumpTo = (s: ProtoState) => {
    const i = initialFor(s);
    setStateSel(s); setPrinterId(i.printerId); setMaterial("PLA"); setQualityId(i.qualityId); setOverrides(i.overrides); setPanel(i.panel); setLastView(i.panel?.view ?? "recommended");
    setMachineOpen(i.machine); setHasModel(i.model); setMode(i.mode); setSliced(null);
    setToast(i.machine ? { text: "Quality set to Standard · 0.30 mm for the 0.6 mm nozzle. Your other changes were kept." } : null);
    history.replaceState(null, "", `?state=${s}`);
  };

  const ctx: Ctx = { printer, quality, material, settings, base, issues, modified, setField, resetField, chooseQuality, chooseMaterial, choosePrinter, modCount, resetAll, openMachine: () => { setPanel(null); setMachineOpen(true); } };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg text-ink" data-testid="proto">
      <PublicNavReplica />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* Studio toolbar */}
        <header className="relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur-md">
          <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-sunken p-0.5" role="tablist" aria-label="Studio mode">
            {(["prepare", "preview"] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setPanel(null); setMachineOpen(false); }}
                className={cn("rounded-md px-2.5 py-1 text-[12px] font-medium capitalize", mode === m ? "bg-surface shadow-sm" : "text-muted hover:text-ink")}>{m}</button>
            ))}
          </div>
          <p className={cn("hidden min-w-0 shrink truncate px-1 font-mono text-[12px] text-muted", mode === "prepare" ? "min-[1560px]:block" : "min-[1600px]:block")}>{hasModel ? "Plate · 1 object" : "New plate"}</p>

          <div className="flex min-w-0 flex-1 justify-center">
            <ConfigControl ctx={ctx} mode={mode} panelOpen={!!panel} focus={panel?.focus ?? null} machineOpen={machineOpen}
              onMachine={() => { setPanel(null); setMachineOpen((v) => !v); }} onSummary={(f) => (panel && !f ? setPanel(null) : openPanel(f))}
              onBackToPrepare={() => { setMode("prepare"); openPanel(null); }} sliced={shownSlice} />
          </div>

          {mode === "prepare" ? (
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={() => setHasModel(true)} className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2" aria-label="Import models"><FileUp size={14} /> <span className="hidden min-[1100px]:inline">Import</span></button>
              <div className="mx-0.5 flex items-center">
                <button type="button" className="flex size-8 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2" aria-label="Undo" title="Undo ⌘Z"><Undo2 size={15} /></button>
                <button type="button" disabled className="flex size-8 items-center justify-center rounded-lg text-ink-2 disabled:opacity-30" aria-label="Redo" title="Redo ⇧⌘Z"><Redo2 size={15} /></button>
              </div>
              <button type="button" disabled={!hasModel} className="hidden h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] text-ink-2 hover:bg-surface-2 disabled:opacity-40 lg:flex" aria-label="Export STL" title="Export STL"><Download size={14} /> <span className="hidden min-[1440px]:inline">Export STL</span></button>
              <button type="button" disabled={!hasModel || issues.some((i) => i.severity === "error")} onClick={() => { setSliced(settings); setMode("preview"); setPanel(null); setMachineOpen(false); }}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-ink transition-opacity disabled:opacity-40" data-testid="slice">
                <Scissors size={14} /> Slice<span className="hidden min-[1180px]:inline">&nbsp;plate</span>
              </button>
            </div>
          ) : (
            <div className="flex shrink-0 items-center gap-1">
              <div className="hidden items-center rounded-lg border border-line bg-sunken p-0.5 min-[1536px]:flex" role="radiogroup" aria-label="Colour by">
                {["Material", "Features", "Speed"].map((m, i) => <button key={m} type="button" role="radio" aria-checked={i === 1} className={cn("rounded-md px-2.5 py-1 text-[12px] font-medium", i === 1 ? "bg-surface shadow-sm" : "text-muted")}>{m}</button>)}
              </div>
              <button type="button" className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-ink" data-testid="download"><Download size={14} /> Download<span className="hidden min-[1180px]:inline">&nbsp;G-code</span></button>
            </div>
          )}
          <button type="button" className="hidden size-8 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2 sm:flex" aria-label="Fullscreen"><Maximize2 size={15} /></button>

          {panel && mode === "prepare" && (
            <SettingsPanel ctx={ctx} view={panel.view} focus={panel.focus} setView={setView} onClose={() => setPanel(null)} />
          )}
          {machineOpen && mode === "prepare" && <MachinePopover ctx={ctx} onClose={() => setMachineOpen(false)} onOpenSettings={() => openPanel(null)} />}
        </header>

        <div className="relative flex min-h-0 flex-1">
          <ViewRail />
          <main className="relative min-w-0 flex-1 overflow-hidden" onPointerDown={() => hasModel && setSelected((s) => s)}>
            <Viewport settings={settings} hasModel={hasModel} selected={selected} preview={mode === "preview"} printer={printer} onSelect={() => setSelected((v) => !v)} />
            {mode === "prepare" && <PrepareTools disabled={!hasModel} />}
            {mode === "prepare" && !hasModel && <EmptyState onImport={() => setHasModel(true)} />}
            {mode === "preview" && hasModel && <LayerScrubber key={(shownSlice ?? settings).layerHeight} settings={shownSlice ?? settings} />}
            {toast && (
              <div className="pointer-events-auto absolute bottom-5 left-1/2 z-20 flex max-w-[min(560px,90%)] -translate-x-1/2 animate-[rise_220ms_cubic-bezier(0.2,0.8,0.2,1)_both] items-center gap-3 rounded-xl border border-line bg-surface/95 py-2 pr-2 pl-3.5 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="status" aria-live="polite">
                <span className="min-w-0 text-ink-2">{toast.text}</span>
                {toast.undo && <button type="button" onClick={() => restore(toast.undo!)} className="shrink-0 rounded-md px-2 py-1 font-medium text-ink hover:bg-surface-2">Undo</button>}
                <button type="button" onClick={() => setToast(null)} className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2" aria-label="Dismiss"><X size={13} /></button>
              </div>
            )}
            <ViewCube />
          </main>
          {inspector ? (
            <aside className="relative z-10 flex w-[300px] shrink-0 flex-col border-l border-line bg-surface/80 backdrop-blur" aria-label="Inspector">
              <div className="flex h-11 items-center justify-between border-b border-line px-4">
                <span className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">{mode === "prepare" ? "Plate" : "Result"}</span>
                <button type="button" onClick={() => setInspector(false)} className="flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink" aria-label="Hide inspector"><PanelRightClose size={15} /></button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {mode === "prepare" ? <PlateInspector hasModel={hasModel} ctx={ctx} /> : <ResultInspector settings={shownSlice ?? settings} outdated={outdated} printer={printer} material={material} onReslice={() => setSliced(settings)} />}
              </div>
            </aside>
          ) : (
            <button type="button" onClick={() => setInspector(true)} className="absolute top-3 right-3 z-10 flex size-8 items-center justify-center rounded-lg border border-line bg-surface/90 text-muted backdrop-blur hover:text-ink" aria-label="Show inspector"><PanelRightOpen size={15} /></button>
          )}
        </div>
      </div>

      {/* Review controls — prototype only, deliberately outside the design */}
      <div className="fixed bottom-3 left-16 z-50 flex items-center gap-2 rounded-full border border-dashed border-line-strong bg-bg/95 py-1 pr-1.5 pl-3 text-[11px] text-muted shadow-[var(--shadow)]" data-testid="review-bar">
        <span className="font-mono tracking-[0.1em] uppercase">Prototype</span>
        <select value={stateSel} onChange={(e) => jumpTo(e.target.value as ProtoState)} className="h-6 rounded-full border border-line bg-surface px-2 text-[11px] text-ink" aria-label="Jump to state">
          {[["empty", "1 · Empty workspace"], ["model", "2 · Model imported"], ["recommended", "3 · Recommended open"], ["custom", "4 · Custom open"], ["supports", "5 · Supports on"], ["adhesion", "6 · Adhesion on"], ["modified", "7 · Modified preset"], ["printer", "8 · Printer changed"], ["preview", "10 · Preview after slicing"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button type="button" onClick={() => setDark((d) => !d)} className="h-6 rounded-full border border-line bg-surface px-2 text-[11px] text-ink">{dark ? "Light" : "Dark"} theme</button>
      </div>
    </div>
  );
}

interface Ctx {
  printer: ProtoPrinter; quality: QualityOption; material: MaterialType; settings: PrintSettings; base: PrintSettings; issues: SettingIssue[];
  modified: (id: SettingId) => boolean; setField: <K extends SettingId>(id: K, v: PrintSettings[K]) => void; resetField: (id: SettingId) => void;
  chooseQuality: (id: string) => void; chooseMaterial: (m: MaterialType) => void; choosePrinter: (id: string) => void; modCount: number; resetAll: () => void; openMachine: () => void;
}

// ---- Toolbar: unified configuration control ----------------------------------------------------

const MATERIAL_SWATCH: Partial<Record<MaterialType, string>> = { PLA: "#e9e5da", "PLA+": "#e9e5da", PETG: "#7cc4d8", TPU: "#b98be0", ABS: "#e0b25c", ASA: "#d98a5c", PA: "#c7c2a8", PC: "#a9b6c4" };

function ConfigControl({ ctx, mode, panelOpen, focus, machineOpen, onMachine, onSummary, onBackToPrepare, sliced }: {
  ctx: Ctx; mode: "prepare" | "preview"; panelOpen: boolean; focus: Focus; machineOpen: boolean; onMachine: () => void; onSummary: (f: Focus) => void; onBackToPrepare: () => void; sliced: PrintSettings | null;
}) {
  const s = mode === "preview" && sliced ? sliced : ctx.settings;
  const qMod = QUALITY_FIELDS.some((f) => ctx.modified(f));
  const preview = mode === "preview";
  const item = (f: Exclude<Focus, null>, icon: React.ReactNode, label: React.ReactNode, value: React.ReactNode, aria: string, mod = false) => (
    <button type="button" onClick={() => (preview ? onBackToPrepare() : onSummary(f))} aria-label={aria} aria-expanded={panelOpen && focus === f} data-testid={`summary-${f}`}
      className={cn("relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-[12.5px] transition-colors first:rounded-l-[7px] min-[1380px]:px-3", panelOpen && focus === f ? "bg-surface text-ink" : "text-ink-2 hover:bg-surface hover:text-ink")}>
      <span className="shrink-0 text-muted">{icon}</span>
      {label && !preview && <span className="hidden text-muted min-[1380px]:inline">{label}</span>}
      <span className="num text-ink">{value}</span>
      {mod && <span className="absolute top-1.5 right-1 size-1.5 rounded-full bg-accent" aria-label="modified" />}
    </button>
  );
  const sep = <span className="h-4 w-px shrink-0 bg-line" aria-hidden />;
  return (
    <div className="flex h-8 min-w-0 items-stretch gap-1.5" data-testid="config-control">
      {/* Machine */}
      <button type="button" onClick={preview ? onBackToPrepare : onMachine} aria-expanded={machineOpen} aria-haspopup="dialog" data-testid="machine-button"
        aria-label={`Printer ${ctx.printer.model}, ${ctx.printer.nozzle} mm nozzle, ${ctx.material}. Change`}
        className={cn("flex min-w-0 items-center gap-2 rounded-lg border px-2.5 text-[12.5px] transition-colors", machineOpen ? "border-line-strong bg-surface" : "border-line bg-surface hover:bg-surface-2")}>
        <Printer size={14} className="shrink-0 text-muted" aria-hidden />
        <span className="truncate font-medium"><span className="hidden min-[1180px]:inline">{ctx.printer.model}</span><span className="min-[1180px]:hidden">{ctx.printer.short}</span></span>
        <span className="num shrink-0 text-muted">{ctx.printer.nozzle}</span>
        <span className="h-3.5 w-px shrink-0 bg-line" aria-hidden />
        <span className="size-2.5 shrink-0 rounded-full ring-1 ring-line-strong" style={{ background: MATERIAL_SWATCH[ctx.material] }} aria-hidden />
        <span className="shrink-0">{ctx.material}</span>
        <ChevronDown size={13} className={cn("shrink-0 text-muted transition-transform", machineOpen && "rotate-180")} aria-hidden />
      </button>

      {/* Settings summary */}
      <div className={cn("flex shrink-0 items-center overflow-hidden rounded-lg border bg-sunken transition-colors", panelOpen ? "border-line-strong" : "border-line")} role="group" aria-label="Print settings summary">
        {item("quality", <QualityIcon />, null, <><span className="font-sans">{ctx.quality.name}</span> <span className="text-muted">{fmt(s.layerHeight)}</span></>, `Quality ${ctx.quality.name}, ${s.layerHeight} millimetre layers${qMod ? ", modified" : ""}`, qMod)}
        {sep}
        {item("strength", <InfillIcon />, "Infill", `${s.infillDensity}%`, `Infill ${s.infillDensity} percent`, ctx.modified("infillDensity"))}
        {sep}
        {item("supports", <SupportIcon />, "Supports", s.supportEnabled ? (s.supportType === "tree" ? "Tree" : "On") : "Off", `Supports ${s.supportEnabled ? s.supportType : "off"}`)}
        {sep}
        {item("adhesion", <AdhesionIcon />, "Adhesion", s.adhesion === "none" ? "Off" : s.adhesion[0].toUpperCase() + s.adhesion.slice(1), `Bed adhesion ${s.adhesion}`)}
        {!preview && <>
          {sep}
          <button type="button" onClick={() => onSummary(null)} aria-expanded={panelOpen} aria-label={panelOpen ? "Close print settings" : "Open print settings"} data-testid="settings-toggle"
            className={cn("flex h-full shrink-0 items-center gap-1 px-2 text-muted transition-colors hover:bg-surface hover:text-ink", panelOpen && "text-ink")}>
            {ctx.modCount > 0 && <span className="num rounded bg-accent-soft px-1 text-[10.5px] text-accent" title={`${ctx.modCount} changed from the preset`}>{ctx.modCount}</span>}
            <ChevronDown size={14} className={cn("transition-transform duration-150", panelOpen && "rotate-180")} aria-hidden />
          </button>
        </>}
        {preview && <span className="flex h-full items-center gap-1 border-l border-line px-2.5 text-[11.5px] text-muted"><Lock size={11} aria-hidden /> Sliced</span>}
      </div>
    </div>
  );
}

/** Closes on Escape and on a pointer press outside `ref` (and outside the toolbar triggers). */
function useDismiss(ref: React.RefObject<HTMLElement | null>, onClose: () => void, ignore = "[data-testid=config-control]") {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (ref.current?.contains(t) || t.closest(ignore) || t.closest("[data-testid=review-bar]")) return;
      onClose();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", down); };
  }, [ref, onClose, ignore]);
}

function MachinePopover({ ctx, onClose, onOpenSettings }: { ctx: Ctx; onClose: () => void; onOpenSettings: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus(); }, []);
  const p = ctx.printer;
  const models = [...new Map(PRINTERS.map((x) => [x.model, x])).values()];
  const mp = MATERIAL_PRESETS[ctx.material].values;
  return (
    <div ref={ref} role="dialog" aria-label="Printer and material" className="absolute top-[calc(100%+6px)] left-1/2 z-40 w-[360px] -translate-x-[70%] animate-[pop_140ms_ease-out_both] overflow-hidden rounded-xl border border-line bg-surface shadow-[var(--shadow)]" data-testid="machine-popover">
      <div className="px-4 pt-3.5 pb-3">
        <p className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Printer</p>
        <div className="mt-2 flex flex-col gap-0.5">
          {models.map((m) => (
            <button key={m.model} type="button" role="radio" aria-checked={m.model === p.model} onClick={() => ctx.choosePrinter(m.model === p.model ? p.id : m.id)}
              className={cn("flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-2", m.model === p.model && "bg-surface-2")}>
              <Printer size={14} className="text-muted" aria-hidden />
              <span className="min-w-0 flex-1"><span className="font-medium">{m.model}</span> <span className="num text-[11.5px] text-muted">{m.volume.join(" × ")} · {m.firmware}</span></span>
              {m.model === p.model && <Check size={14} className="text-accent" aria-hidden />}
            </button>
          ))}
          <button type="button" className="mt-0.5 rounded-lg px-2 py-1.5 text-left text-[12.5px] text-muted hover:bg-surface-2 hover:text-ink">Browse all printers…<span className="ml-1 text-faint">(opens the existing selector)</span></button>
        </div>
      </div>
      <div className="border-t border-line px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <p className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Nozzle</p>
          {!p.reviewed && <span className="inline-flex items-center gap-1 text-[10.5px] text-warn"><FlaskConical size={11} aria-hidden /> Experimental</span>}
        </div>
        <div className="mt-2">
          <Seg label="Nozzle" value={p.id} onChange={ctx.choosePrinter}
            options={nozzlesOf(p).map((x) => ({ value: x.id, label: `${x.nozzle} mm${x.short.endsWith("HS") ? " HS" : ""}`, title: x.short.endsWith("HS") ? "High-speed nozzle" : undefined }))} />
        </div>
      </div>
      <div className="border-t border-line px-4 py-3">
        <p className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Material</p>
        <div className="mt-2 grid grid-cols-4 gap-1" role="radiogroup" aria-label="Material">
          {(["PLA", "PLA+", "PETG", "TPU", "ABS", "ASA", "PA", "PC"] as MaterialType[]).map((m) => {
            const ok = p.materials.includes(m);
            return (
              <button key={m} type="button" role="radio" aria-checked={ctx.material === m} disabled={!ok} onClick={() => ctx.chooseMaterial(m)}
                title={ok ? MATERIAL_PRESETS[m].label : `Not offered for the ${p.model}${p.reviewed ? "" : " in the catalog"}`}
                className={cn("flex h-8 items-center justify-center gap-1.5 rounded-md border text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-30",
                  ctx.material === m ? "border-ink-2 bg-surface-2 text-ink" : "border-line text-ink-2 hover:border-line-strong")}>
                <span className="size-2 rounded-full" style={{ background: MATERIAL_SWATCH[m] }} aria-hidden />{m}
              </button>
            );
          })}
        </div>
        <p className="num mt-2 text-[11.5px] text-muted">Nozzle {mp.nozzleTemp} °C · Bed {mp.bedTemp} °C · Fan {mp.fanMax}%</p>
        {MATERIAL_PRESETS[ctx.material].notes.slice(0, 1).map((n) => <p key={n} className="mt-1 text-[11px] text-faint">{n}</p>)}
      </div>
      <div className="flex items-center justify-between border-t border-line bg-surface-2/60 px-4 py-2">
        <span className="text-[11px] text-faint">Changing these keeps your other settings.</span>
        <button type="button" onClick={onOpenSettings} className="rounded-md px-2 py-1 text-[12px] font-medium text-ink-2 hover:bg-surface hover:text-ink">Print settings →</button>
      </div>
    </div>
  );
}

// ---- Settings panel ----------------------------------------------------------------------------

function SettingsPanel({ ctx, view, focus, setView, onClose }: { ctx: Ctx; view: View; focus: Focus; setView: (v: View) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);
  return (
    <div ref={ref} role="dialog" aria-label="Print settings" data-testid="settings-panel" data-view={view}
      className={cn("absolute top-[calc(100%+6px)] left-1/2 z-40 flex max-h-[calc(100dvh-7.5rem)] -translate-x-1/2 animate-[pop_140ms_ease-out_both] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-[var(--shadow)] transition-[width] duration-200 ease-out",
        view === "custom" ? "w-[min(720px,calc(100vw-2rem))]" : "w-[min(420px,calc(100vw-2rem))]")}>
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-line pr-2 pl-4">
        <h2 className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Print settings</h2>
        <div className="ml-auto w-[200px]">
          <Seg label="Settings detail" value={view} onChange={setView} options={[{ value: "recommended", label: "Recommended" }, { value: "custom", label: "Custom" }]} />
        </div>
        <button type="button" onClick={onClose} className="flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink" aria-label="Close print settings (Esc)"><X size={15} /></button>
      </div>
      {view === "recommended" ? <Recommended ctx={ctx} focus={focus} onCustom={() => setView("custom")} /> : <Custom ctx={ctx} />}
      <div className="flex h-10 shrink-0 items-center gap-2 border-t border-line bg-surface-2/50 px-4 text-[11.5px]">
        {ctx.modCount > 0 ? (
          <>
            <span className="size-1.5 rounded-full bg-accent" aria-hidden />
            <span className="text-ink-2">{ctx.modCount} change{ctx.modCount > 1 ? "s" : ""} from {ctx.quality.name}</span>
            <button type="button" onClick={ctx.resetAll} className="ml-1 rounded px-1.5 py-0.5 text-muted underline-offset-4 hover:text-ink hover:underline" data-testid="reset-all">Reset all</button>
          </>
        ) : <span className="text-faint">{ctx.quality.name} preset · {ctx.material} · no changes</span>}
        <span className="ml-auto text-faint">Remembered in this browser</span>
      </div>
    </div>
  );
}

function Group({ id, title, aside, children, flash }: { id: string; title: string; aside?: React.ReactNode; children: React.ReactNode; flash?: boolean }) {
  return (
    <section id={id} className={cn("border-b border-line px-4 py-3.5 last:border-b-0", flash && "animate-[flash_900ms_ease-out_both]")} aria-labelledby={`${id}-h`}>
      <div className="mb-2.5 flex min-h-6 items-center justify-between gap-2">
        <h3 id={`${id}-h`} className="font-mono text-[10.5px] font-medium tracking-[0.14em] text-muted uppercase">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Row({ label, htmlFor, children, hint, mod }: { label: React.ReactNode; htmlFor?: string; children: React.ReactNode; hint?: React.ReactNode; mod?: React.ReactNode }) {
  return (
    <div className="py-1">
      <div className="flex items-center gap-2">
        <label htmlFor={htmlFor} className="min-w-0 flex-1 text-[12.5px] text-ink-2">{label}</label>
        {children}
        {mod}
      </div>
      {hint && <p className="mt-0.5 text-[11px] text-faint">{hint}</p>}
    </div>
  );
}

function Issues({ ctx, ids }: { ctx: Ctx; ids: SettingId[] }) {
  const list = ctx.issues.filter((i) => i.field && ids.includes(i.field));
  if (!list.length) return null;
  return <>{list.map((i) => <p key={i.code + i.message} className={cn("mt-1 text-[11.5px]", i.severity === "error" ? "text-danger" : "text-warn")} role={i.severity === "error" ? "alert" : undefined}>{i.message}</p>)}</>;
}

function Recommended({ ctx, focus, onCustom }: { ctx: Ctx; focus: Focus; onCustom: () => void }) {
  const s = ctx.settings;
  const scroller = useRef<HTMLDivElement>(null);
  const uid = useId();
  const flash = focus;
  useEffect(() => {
    if (!focus) return;
    const el = scroller.current?.querySelector<HTMLElement>(`#rec-${focus}`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    el?.querySelector<HTMLElement>("button, input, select")?.focus({ preventScroll: true });
  }, [focus]);

  const field = (id: SettingId) => FIELD_BY_ID.get(id) as NumberField;
  const mark = (id: SettingId, fmtv?: (v: unknown) => string) => <ModMark on={ctx.modified(id)} onReset={() => ctx.resetField(id)} what={FIELD_BY_ID.get(id)!.label} preset={fmtv ? fmtv(ctx.base[id]) : String(ctx.base[id])} />;
  const wallMm = s.outerWallWidth + (s.wallLoops - 1) * s.innerWallWidth;
  const effTop = Math.max(s.topLayers, Math.ceil(s.topThickness / s.layerHeight - 1e-9));
  const effBottom = Math.max(s.bottomLayers, Math.ceil(s.bottomThickness / s.layerHeight - 1e-9));
  const lhRange = (() => { const p = slicingProfile(ctx.printer); return { min: Math.max(p.layerHeight.min, 0.04), max: p.layerHeight.max }; })();
  const qMod = QUALITY_FIELDS.some((f) => ctx.modified(f));
  const adhesionOn = s.adhesion !== "none";
  // The type the switch turns back on (adhesion "none" is the off state of one engine setting).
  const [adhesionMem, setAdhesionMem] = useState<PrintSettings["adhesion"]>(s.adhesion === "none" ? "skirt" : s.adhesion);
  const mp = MATERIAL_PRESETS[ctx.material].values;

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="recommended">
      {/* Context line: what these settings are for */}
      <div className="flex items-center gap-2 border-b border-line bg-surface-2/40 px-4 py-2.5 text-[12px]">
        <span className="min-w-0 flex-1 truncate text-muted"><span className="text-ink">{ctx.printer.model}</span> · {ctx.printer.nozzle} mm · <span className="text-ink">{ctx.material}</span> <span className="num">{s.nozzleTemp}/{s.bedTemp} °C</span></span>
        <button type="button" onClick={ctx.openMachine} className="shrink-0 rounded-md border border-line px-2 py-0.5 text-[11.5px] font-medium text-ink-2 hover:bg-surface hover:text-ink">Change</button>
      </div>

      <Group id="rec-quality" title="Quality" flash={flash === "quality"}
        aside={qMod ? <button type="button" onClick={() => QUALITY_FIELDS.forEach(ctx.resetField)} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent-soft" title={`Restore the ${ctx.quality.name} layer, wall and shell values`}><span className="size-1.5 rounded-full bg-accent" aria-hidden /> Modified · Reset</button>
          : <span className="text-[11px] text-faint">{ctx.printer.qualities.length} for this nozzle</span>}>
        <Seg label="Quality preset" size="lg" value={ctx.quality.id} onChange={ctx.chooseQuality}
          options={ctx.printer.qualities.map((q) => ({ value: q.id, label: q.name, hint: fmt(q.layerHeight), title: q.preset ? QUALITY_PRESETS[q.preset].blurb : `${q.name} — ${q.layerHeight} mm layers (upstream profile)` }))} />
        <div className="mt-1 flex justify-between px-1 text-[10.5px] text-faint" aria-hidden><span>Faster</span><span>Finer</span></div>
        <Row label="Layer height" mod={mark("layerHeight", (v) => lh(Number(v)))}
          hint={ctx.modified("layerHeight") ? <>{ctx.quality.name} uses {lh(ctx.base.layerHeight)}. Range for this nozzle: {fmt(lhRange.min)}–{fmt(lhRange.max)} mm.</> : null}>
          <Stepper label="Layer height" value={s.layerHeight} min={lhRange.min} max={lhRange.max} step={0.02} onChange={(v) => ctx.setField("layerHeight", v)} format={(v) => `${fmt(v)} mm`} />
        </Row>
        <Issues ctx={ctx} ids={["layerHeight"]} />
      </Group>

      <Group id="rec-strength" title="Strength" flash={flash === "strength"}>
        <div className="py-1">
          <div className="flex items-center gap-2">
            <label htmlFor={`${uid}-infill`} className="min-w-0 flex-1 text-[12.5px] text-ink-2">Infill density</label>
            <NumField id={`${uid}-infill-n`} value={s.infillDensity} field={field("infillDensity")} onCommit={(v) => ctx.setField("infillDensity", v)} width="w-[76px]" />
            {mark("infillDensity", (v) => `${v}%`)}
          </div>
          <InfillSlider id={`${uid}-infill`} value={s.infillDensity} onChange={(v) => ctx.setField("infillDensity", v)} preset={ctx.base.infillDensity} />
          <p className="mt-1 text-[11px] text-muted">{infillWord(s.infillDensity)}</p>
        </div>
        <Row label="Infill pattern" mod={mark("infillPattern")} hint={s.infillDensity === 0 ? "No infill at 0 %." : null}>
          <Select label="Infill pattern" className="w-[140px]" value={s.infillPattern} disabled={s.infillDensity === 0} onChange={(v) => ctx.setField("infillPattern", v as PrintSettings["infillPattern"])}
            options={(FIELD_BY_ID.get("infillPattern") as Field & { kind: "enum" }).options.filter((o) => OPTIONS.infillPattern?.includes(o.value))} />
        </Row>
        <Row label="Walls" mod={mark("wallLoops")} hint={<>≈ <span className="num">{fmt(wallMm)} mm</span> thick ({fmt(s.outerWallWidth)} outer + {s.wallLoops - 1} × {fmt(s.innerWallWidth)} inner)</>}>
          <Stepper label="Walls" value={s.wallLoops} min={1} max={10} onChange={(v) => ctx.setField("wallLoops", v)} />
        </Row>
        <div className="py-1">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-[12.5px] text-ink-2">Top / bottom layers</span>
            <Stepper label="Top layers" value={s.topLayers} min={0} max={30} onChange={(v) => ctx.setField("topLayers", v)} />
            <Stepper label="Bottom layers" value={s.bottomLayers} min={0} max={30} onChange={(v) => ctx.setField("bottomLayers", v)} />
            <ModMark on={ctx.modified("topLayers") || ctx.modified("bottomLayers")} onReset={() => { ctx.resetField("topLayers"); ctx.resetField("bottomLayers"); }} what="top and bottom layers" preset={`${ctx.base.topLayers} / ${ctx.base.bottomLayers}`} />
          </div>
          <p className="mt-0.5 text-[11px] text-faint">
            <span className="num">{fmt(effTop * s.layerHeight)} / {fmt(effBottom * s.layerHeight)} mm</span> at {fmt(s.layerHeight)} mm layers
            {effTop > s.topLayers && <> · top raised to {effTop} layers by the {fmt(s.topThickness, 1)} mm minimum</>}
          </p>
        </div>
        <Issues ctx={ctx} ids={["infillDensity", "wallLoops", "topLayers", "bottomLayers"]} />
      </Group>

      <Group id="rec-supports" title="Supports" flash={flash === "supports"}
        aside={<Switch label="Generate supports" checked={s.supportEnabled} onChange={(v) => ctx.setField("supportEnabled", v)} />}>
        {!s.supportEnabled && <p className="-mt-1 text-[11.5px] text-muted">Off — overhangs print in mid-air. Turn on for parts with steep overhangs.</p>}
        <Reveal open={s.supportEnabled}>
          <div className="flex flex-col gap-1">
            <Row label="Style" mod={mark("supportType")} hint={s.supportType === "tree" ? "Branches touch less of the model; easier to remove." : "Grows straight down; sturdy and predictable."}>
              <div className="w-[160px]"><Seg label="Support style" value={s.supportType} onChange={(v) => ctx.setField("supportType", v)} options={[{ value: "normal", label: "Normal" }, { value: "tree", label: "Tree" }]} /></div>
            </Row>
            <Row label="Placement" mod={mark("supportBuildPlateOnly", (v) => (v ? "Build plate only" : "Everywhere"))}>
              <div className="w-[196px]"><Seg label="Support placement" value={s.supportBuildPlateOnly ? "plate" : "all"} onChange={(v) => ctx.setField("supportBuildPlateOnly", v === "plate")} options={[{ value: "all", label: "Everywhere" }, { value: "plate", label: "Plate only" }]} /></div>
            </Row>
            <div className="py-1">
              <div className="flex items-center gap-2">
                <label htmlFor={`${uid}-thr`} className="min-w-0 flex-1 text-[12.5px] text-ink-2">Overhang threshold</label>
                <NumField value={s.supportThreshold} field={field("supportThreshold")} onCommit={(v) => ctx.setField("supportThreshold", v)} width="w-[76px]" />
                {mark("supportThreshold", (v) => `${v}°`)}
              </div>
              <input id={`${uid}-thr`} type="range" min={0} max={90} step={1} value={s.supportThreshold} onChange={(e) => ctx.setField("supportThreshold", Number(e.target.value))} className="sr-slider mt-2 w-full" aria-valuetext={`${s.supportThreshold} degrees`} style={{ ["--fill" as string]: `${(s.supportThreshold / 90) * 100}%` }} />
              <p className="mt-0.5 text-[11px] text-faint">{s.supportThreshold === 0 ? "0° lets the engine decide." : `Overhangs steeper than ${s.supportThreshold}° from vertical get support.`}</p>
            </div>
          </div>
        </Reveal>
      </Group>

      <Group id="rec-adhesion" title="Bed adhesion" flash={flash === "adhesion"}
        aside={<Switch label="Bed adhesion" checked={adhesionOn} onChange={(v) => ctx.setField("adhesion", v ? adhesionMem : "none")} />}>
        {!adhesionOn && <p className="-mt-1 text-[11.5px] text-muted">Off — the model prints straight on the bed with no priming line.</p>}
        <Reveal open={adhesionOn}>
          <Seg label="Adhesion type" value={adhesionOn ? s.adhesion : adhesionMem} onChange={(v) => { setAdhesionMem(v); ctx.setField("adhesion", v); }}
            options={(["skirt", "brim", "raft"] as const).filter((v) => OPTIONS.adhesion?.includes(v)).map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))} />
          <p className="mt-1.5 text-[11px] text-muted">
            {s.adhesion === "skirt" && "A loop around the model that primes the nozzle. Doesn't touch the part."}
            {s.adhesion === "brim" && "A flat rim joined to the base: more grip against warping and lifting corners."}
            {s.adhesion === "raft" && "Prints the model on a removable base. Most grip, roughest underside."}
          </p>
          <div className="mt-1">
            {s.adhesion === "brim" && <Row label="Brim width" mod={mark("brimWidth", (v) => `${v} mm`)}><Stepper label="Brim width" value={s.brimWidth} min={1} max={20} step={0.5} onChange={(v) => ctx.setField("brimWidth", v)} format={(v) => `${fmt(v, 1)} mm`} /></Row>}
            {s.adhesion === "skirt" && <Row label="Skirt loops" mod={mark("skirtLoops")}><Stepper label="Skirt loops" value={s.skirtLoops} min={1} max={10} onChange={(v) => ctx.setField("skirtLoops", v)} /></Row>}
            {s.adhesion === "raft" && <Row label="Raft layers" mod={mark("raftLayers")}><Stepper label="Raft layers" value={s.raftLayers} min={1} max={10} onChange={(v) => ctx.setField("raftLayers", v)} /></Row>}
          </div>
        </Reveal>
      </Group>

      <div className="px-4 py-3">
        <button type="button" onClick={onCustom} className="group flex w-full items-center justify-between rounded-lg border border-dashed border-line px-3 py-2 text-left text-[12px] text-muted transition-colors hover:border-line-strong hover:text-ink">
          <span>Temperatures, speed, cooling and {FIELDS.length - 14} more in <span className="font-medium text-ink-2 group-hover:text-ink">Custom</span></span>
          <span className="num text-[11px] text-faint">{mp.nozzleTemp} °C · {fmt(s.layerHeight)} mm</span>
        </button>
      </div>
    </div>
  );
}

function InfillSlider({ id, value, onChange, preset }: { id: string; value: number; onChange: (v: number) => void; preset: number }) {
  return (
    <div className="relative mt-2">
      <input id={id} type="range" min={0} max={100} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="sr-slider relative z-10 w-full" aria-valuetext={`${value} percent`} style={{ ["--fill" as string]: `${value}%` }}
        list={`${id}-ticks`} />
      <datalist id={`${id}-ticks`}>{[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((t) => <option key={t} value={t} />)}</datalist>
      <div className="pointer-events-none mt-0.5 flex justify-between px-[7px]" aria-hidden>
        {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((t) => <span key={t} className={cn("h-1 w-px", t <= value ? "bg-line-strong" : "bg-line")} />)}
      </div>
      {preset !== value && <span className="pointer-events-none absolute -top-0.5 h-1.5 w-px bg-faint" style={{ left: `calc(7px + (100% - 14px) * ${preset / 100})` }} title="Preset value" aria-hidden />}
    </div>
  );
}

function Custom({ ctx }: { ctx: Ctx }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<SectionId>("quality");
  const scroller = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const visible = FIELDS.filter((f) => f.section !== "printer" && ORCA_SETTINGS_SUPPORT.supported.includes(f.id))
    .filter((f) => !q || `${f.label} ${f.description} ${f.section}`.toLowerCase().includes(q));

  // Scroll-spy: the rail follows the section in view.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver((es) => {
      const top = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) setActive(top.target.getAttribute("data-section") as SectionId);
    }, { root, rootMargin: "0px 0px -70% 0px" });
    root.querySelectorAll("[data-section]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [q]);

  return (
    <div className="flex min-h-0 flex-1" data-testid="custom">
      <nav className="flex w-[184px] shrink-0 flex-col gap-0.5 border-r border-line bg-surface-2/40 p-2" aria-label="Setting categories">
        <label className="mb-1.5 flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2 focus-within:border-ink-2">
          <Search size={13} className="shrink-0 text-muted" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && query) { e.stopPropagation(); setQuery(""); } }}
            placeholder="Find a setting" className="ring-on-wrapper h-full min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-faint" aria-label="Find a setting" data-testid="custom-search" />
        </label>
        {CATEGORIES.map((c) => {
          const n = visible.filter((f) => f.section === c.id).length;
          const mods = FIELDS.filter((f) => f.section === c.id && ctx.modified(f.id)).length;
          return (
            <button key={c.id} type="button" disabled={!n} aria-current={active === c.id ? "true" : undefined}
              onClick={() => scroller.current?.querySelector(`[data-section=${c.id}]`)?.scrollIntoView({ block: "start", behavior: "smooth" })}
              className={cn("flex h-7 items-center gap-2 rounded-md px-2 text-left text-[12.5px] transition-colors disabled:opacity-35", active === c.id ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.15)]" : "text-ink-2 hover:bg-surface/60")}>
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              {mods > 0 && <span className="num rounded bg-accent-soft px-1 text-[10px] text-accent" title={`${mods} changed`}>{mods}</span>}
              <span className="num text-[10.5px] text-faint">{n}</span>
            </button>
          );
        })}
        <p className="mt-auto px-2 pt-2 text-[10.5px] leading-snug text-faint">{visible.length} engine settings. ↑/↓ step a number, ⇧ for ×10.</p>
      </nav>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="custom-list">
        {CATEGORIES.map((c) => {
          const fs = visible.filter((f) => f.section === c.id);
          if (!fs.length) return null;
          const mods = fs.filter((f) => ctx.modified(f.id));
          return (
            <section key={c.id} data-section={c.id} aria-label={c.label}>
              <div className="sticky top-0 z-10 flex h-9 items-center justify-between border-b border-line bg-surface/95 px-4 backdrop-blur">
                <h3 className="font-mono text-[10.5px] font-medium tracking-[0.14em] text-muted uppercase">{c.label}</h3>
                {mods.length > 0 && <button type="button" onClick={() => mods.forEach((f) => ctx.resetField(f.id))} className="text-[11px] text-muted underline-offset-4 hover:text-ink hover:underline">Reset {mods.length}</button>}
              </div>
              <div className="px-4 py-2">
                {fs.map((f) => <CustomRow key={f.id} f={f} ctx={ctx} q={q} />)}
              </div>
            </section>
          );
        })}
        {!visible.length && <p className="px-4 py-6 text-center text-[12.5px] text-muted">No setting matches “{query}”.</p>}
      </div>
    </div>
  );
}

function Hl({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="rounded-sm bg-accent-soft text-ink">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

function CustomRow({ f, ctx, q }: { f: Field; ctx: Ctx; q: string }) {
  const v = ctx.settings[f.id];
  const active = !f.activeWhen || f.activeWhen(ctx.settings);
  const id = `c-${f.id}`;
  const mod = ctx.modified(f.id);
  const control = f.kind === "bool"
    ? <Switch id={id} label={f.label} checked={Boolean(v)} onChange={(x) => ctx.setField(f.id, x as never)} />
    : f.kind === "enum"
      ? <Select label={f.label} className="w-[148px]" value={String(v)} disabled={!active}
          onChange={(x) => (f.id === "materialType" ? ctx.chooseMaterial(x as MaterialType) : ctx.setField(f.id, x as never))}
          options={f.options.filter((o) => (f.id === "materialType" ? ctx.printer.materials.includes(o.value as MaterialType) : !OPTIONS[f.id] || OPTIONS[f.id]!.includes(o.value)))} />
      : <NumField id={id} value={Number(v)} field={f} disabled={!active || !!f.fromSpool} onCommit={(n) => ctx.setField(f.id, n as never)} width="w-[112px]" />;
  const issues = ctx.issues.filter((i) => i.field === f.id);
  return (
    <div className={cn("border-b border-line/60 py-2 last:border-b-0", !active && "opacity-55")}>
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="min-w-0 flex-1 text-[12.5px] text-ink"><Hl text={f.label} q={q} /></label>
        {control}
        <ModMark on={mod} onReset={() => ctx.resetField(f.id)} what={f.label} preset={`${String(ctx.base[f.id])}${f.kind === "number" && f.unit ? ` ${f.unit}` : ""}`} />
      </div>
      {(f.description || !active) && <p className="mt-0.5 pr-8 text-[11px] text-faint">{!active && f.inactiveReason ? f.inactiveReason : f.fromSpool ? `${f.description} Read-only here.` : <Hl text={f.description} q={q} />}</p>}
      {issues.map((i) => <p key={i.code + i.message} className={cn("mt-0.5 text-[11.5px]", i.severity === "error" ? "text-danger" : "text-warn")}>{i.message}</p>)}
    </div>
  );
}

// ---- Inspector ---------------------------------------------------------------------------------

function PlateInspector({ hasModel, ctx }: { hasModel: boolean; ctx: Ctx }) {
  return (
    <>
      <section className="border-b border-line px-4 py-3.5">
        <div className="mb-2 flex items-center justify-between"><h3 className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Objects ({hasModel ? 1 : 0})</h3>{hasModel && <span className="text-[11.5px] text-muted">Hide</span>}</div>
        {hasModel ? (
          <div className="flex items-center gap-2 rounded-lg border border-accent/60 bg-accent-soft/30 px-2.5 py-2 text-[12.5px]">
            <Box size={14} className="text-muted" aria-hidden />
            <span className="min-w-0 flex-1 truncate">bracket_v3.stl</span>
            <span className="num text-[11px] text-muted">96 × 40 × 48</span>
          </div>
        ) : <p className="text-[12.5px] text-muted">Nothing on the plate yet.</p>}
      </section>
      {hasModel && (
        <section className="border-b border-line px-4 py-3.5">
          <h3 className="mb-2 font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Transform</h3>
          <div className="grid grid-cols-3 gap-1.5">
            {[["X", "110.0"], ["Y", "110.0"], ["Z", "0.0"]].map(([a, v]) => (
              <span key={a} className="flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[12px]"><span className="font-mono text-[10.5px] text-faint">{a}</span><span className="num ml-auto">{v}</span></span>
            ))}
          </div>
          <p className="mt-2 text-[11.5px] text-faint">Rotation, scale and lay-flat stay here — print settings moved to the toolbar.</p>
        </section>
      )}
      <section className="border-b border-line px-4 py-3.5">
        <h3 className="mb-2 font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Printer</h3>
        <p className="text-[13px] font-medium">{ctx.printer.model}</p>
        <p className="num mt-0.5 text-[11.5px] text-muted">{ctx.printer.volume.join(" × ")} mm · {ctx.printer.nozzle} mm nozzle · {ctx.printer.firmware}</p>
        <p className="mt-2 text-[11.5px] text-muted">Click a model to select it, Shift-click to add more. Shortcuts: V M R S F D A U, Del, ⌘A, ⌘D, ⌘Z, ⇧⌘Z.</p>
      </section>
      <section className="px-4 py-3.5">
        <h3 className="mb-2 font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Display</h3>
        <div className="flex flex-wrap gap-1.5">
          {["Solid", "Wireframe", "X-Ray", "Normals"].map((d, i) => <span key={d} className={cn("rounded-full border px-2.5 py-1 text-[12px]", i === 0 ? "border-ink-2 bg-surface-2 text-ink" : "border-line text-muted")}>{d}</span>)}
        </div>
        <p className="mt-3 flex gap-1.5 text-[11px] text-faint"><Lock size={11} className="mt-0.5 shrink-0" aria-hidden />Models stay on this device. Exported STL is prepared geometry, not printer-ready G-code.</p>
      </section>
    </>
  );
}

function ResultInspector({ settings: s, outdated, printer, material, onReslice }: { settings: PrintSettings; outdated: boolean; printer: ProtoPrinter; material: MaterialType; onReslice: () => void }) {
  const layers = Math.ceil((48 - s.firstLayerHeight) / s.layerHeight) + 1;
  return (
    <>
      <section className="border-b border-line px-4 py-3.5">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Sliced</h3>
          <span className="inline-flex items-center gap-1 rounded-full border border-warn/50 px-2 py-0.5 text-[10.5px] font-medium text-warn"><FlaskConical size={11} aria-hidden /> Experimental</span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><p className="flex items-center gap-1 text-[11px] text-muted"><Clock size={11} aria-hidden /> Time</p><p className="num mt-0.5 text-[20px] font-semibold">1:42<span className="text-[12px] font-normal text-muted"> h</span></p></div>
          <div><p className="flex items-center gap-1 text-[11px] text-muted"><Weight size={11} aria-hidden /> Filament</p><p className="num mt-0.5 text-[20px] font-semibold">18.4<span className="text-[12px] font-normal text-muted"> g</span></p></div>
        </div>
        <p className="mt-1 text-[10.5px] text-faint">Sample numbers — the prototype has no engine.</p>
        {outdated && <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-warn/40 bg-warn-soft px-2.5 py-2 text-[12px] text-warn"><span>Settings changed since this slice.</span><button type="button" onClick={onReslice} className="font-medium underline underline-offset-4">Slice again</button></div>}
      </section>
      <section className="border-b border-line px-4 py-3.5">
        <h3 className="mb-2 font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Sliced with</h3>
        <dl className="text-[12.5px]">
          {[["Printer", `${printer.model} · ${printer.nozzle} mm`], ["Material", `${material} · ${s.nozzleTemp}/${s.bedTemp} °C`], ["Layers", `${layers} × ${fmt(s.layerHeight)} mm`], ["Infill", `${s.infillDensity}% · ${(FIELD_BY_ID.get("infillPattern") as Field & { kind: "enum" }).options.find((o) => o.value === s.infillPattern)?.label}`], ["Walls", `${s.wallLoops}`], ["Supports", s.supportEnabled ? (s.supportType === "tree" ? "Tree" : "Normal") : "Off"], ["Adhesion", s.adhesion[0].toUpperCase() + s.adhesion.slice(1)]].map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 py-[3px]"><dt className="text-muted">{k}</dt><dd className="num text-right">{v}</dd></div>
          ))}
        </dl>
      </section>
      <section className="px-4 py-3.5">
        <button type="button" className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent text-[13.5px] font-semibold text-accent-ink"><Download size={16} /> Download G-code</button>
        <p className="mt-2 text-[11px] text-faint">Downloads ask you to confirm the experimental status first, as today.</p>
      </section>
    </>
  );
}

// ---- Chrome replicas ---------------------------------------------------------------------------

function PublicNavReplica() {
  return (
    <nav aria-label="Spoolroom" className="relative z-40 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-bg px-4">
      <span className="flex items-center gap-2 font-semibold tracking-tight"><span className="size-2.5 rounded-full bg-accent" aria-hidden /><span className="text-[15px]">Spoolroom</span></span>
      <div className="flex flex-1 justify-center">
        <div className="flex items-center gap-0.5 rounded-lg border border-line bg-sunken p-0.5" role="tablist" aria-label="Tools">
          <span role="tab" aria-selected="false" className="rounded-md px-3 py-1 text-[13px] font-medium text-muted">Analyze G-code</span>
          <span role="tab" aria-selected="true" className="rounded-md bg-surface px-3 py-1 text-[13px] font-medium text-ink shadow-sm">Slice STL</span>
        </div>
      </div>
      <span className="hidden h-8 items-center gap-1.5 px-2 text-[12.5px] text-muted md:flex">Open source</span>
      <span className="flex h-8 items-center rounded-lg border border-line px-2.5 text-[12.5px] font-medium">My Spoolroom</span>
    </nav>
  );
}

const railBtn = (active = false) => cn("flex size-9 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink", active && "bg-ink text-bg hover:bg-ink hover:text-bg");

function ViewRail() {
  return (
    <nav aria-label="View tools" className="z-10 hidden w-12 shrink-0 flex-col items-center gap-1 border-r border-line bg-surface/80 py-2 backdrop-blur lg:flex">
      <button type="button" className={railBtn(true)} aria-label="Orbit"><Rotate3d size={17} /></button>
      <button type="button" className={railBtn()} aria-label="Pan"><Move size={17} /></button>
      <button type="button" className={railBtn()} aria-label="Zoom"><ZoomIn size={17} /></button>
      <div className="my-1 h-px w-6 bg-line" />
      <button type="button" className={railBtn()} aria-label="Fit"><Scan size={17} /></button>
      {["T", "F", "S", "3D"].map((l) => <button key={l} type="button" className={cn(railBtn(), "font-mono text-[11px] font-semibold")} aria-label={`${l} view`}>{l}</button>)}
      <button type="button" className={railBtn()} aria-label="Orthographic"><Box size={17} /></button>
      <div className="my-1 h-px w-6 bg-line" />
      <button type="button" className={railBtn(true)} aria-label="Grid"><Grid3x3 size={17} /></button>
      <button type="button" className={railBtn(true)} aria-label="Build volume"><SquareDashed size={17} /></button>
      <button type="button" className={railBtn()} aria-label="Travel"><Route size={17} /></button>
      <button type="button" className={railBtn()} aria-label="Layers"><Layers size={17} /></button>
    </nav>
  );
}

function PrepareTools({ disabled }: { disabled: boolean }) {
  const tools: [React.ComponentType<{ size?: number }>, string][] = [[MousePointer2, "Select (V)"], [Move, "Move (M)"], [Rotate3d, "Rotate (R)"], [Scaling, "Scale (S)"], [ArrowDownToLine, "Lay flat (F)"], [LayoutGrid, "Arrange (A)"], [Ruler, "Measure"], [Trash2, "Delete"]];
  return (
    <div className="absolute top-3 left-3 z-10 flex flex-col gap-1 rounded-xl border border-line bg-surface/90 p-1 backdrop-blur" role="toolbar" aria-label="Model tools" aria-orientation="vertical">
      {tools.map(([I, label], i) => <button key={label} type="button" disabled={disabled && i > 0} title={label} aria-label={label} className={cn(railBtn(i === 0 && !disabled), "disabled:opacity-30")}><I size={16} /></button>)}
    </div>
  );
}

function EmptyState({ onImport }: { onImport: () => void }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
      <div className="pointer-events-auto max-w-sm px-2 text-center">
        <p className="font-mono text-[10.5px] tracking-[0.18em] text-muted uppercase">Slice STL</p>
        <p className="mt-3 text-[30px] font-semibold tracking-tight">Import a 3D model</p>
        <p className="mt-2 text-[14px] text-muted">STL, OBJ or 3MF. Arrange it, slice it and download the G-code, right in your browser.</p>
        <button type="button" onClick={onImport} className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-[14px] font-semibold text-accent-ink"><FileUp size={17} /> Choose models</button>
        <p className="mt-3 text-[12px] text-faint">or drop STL, OBJ or 3MF files anywhere</p>
        <p className="mt-6 inline-flex items-center gap-1.5 text-[12px] text-muted"><Lock size={12} aria-hidden /> Your files never leave your device.</p>
      </div>
    </div>
  );
}

function ViewCube() {
  return (
    <svg className="pointer-events-none absolute right-5 bottom-5 z-10" width="72" height="72" viewBox="0 0 72 72" aria-hidden>
      <g stroke="var(--line-strong)" strokeWidth="1" fill="var(--surface-2)">
        <path d="M36 8 62 20 36 32 10 20Z" fill="var(--surface)" />
        <path d="M10 20 36 32v30L10 50Z" />
        <path d="M36 32 62 20v30L36 62Z" fill="var(--bg-sunken)" />
      </g>
      <g fontFamily="var(--font-mono)" fontSize="6.5" fill="var(--muted)" fontWeight="600">
        <text x="31" y="22">TOP</text>
        <text x="14" y="44" transform="rotate(25 14 44)">FRONT</text>
        <text x="42" y="47" transform="rotate(-25 42 47)">RIGHT</text>
      </g>
    </svg>
  );
}

// ---- Viewport stand-in (orthographic drawing, reacts to supports and adhesion) -----------------

const YAW = (-38 * Math.PI) / 180;
const PITCH = (30 * Math.PI) / 180;
const P = (x: number, y: number, z: number): [number, number] => {
  const xr = x * Math.cos(YAW) - y * Math.sin(YAW);
  const yr = x * Math.sin(YAW) + y * Math.cos(YAW);
  return [xr, -(yr * Math.sin(PITCH)) - z * Math.cos(PITCH)];
};
const pts = (a: [number, number, number][]) => a.map(([x, y, z]) => P(x, y, z).map((n) => n.toFixed(2)).join(",")).join(" ");

/** The three visible faces of an axis-aligned box: top, front (−y) and right (+x). */
function BoxFaces({ x0, x1, y0, y1, z0, z1, fill, stroke, opacity = 1, sw = 0.6 }: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; fill: [string, string, string]; stroke: string; opacity?: number; sw?: number }) {
  return (
    <g opacity={opacity} stroke={stroke} strokeWidth={sw} strokeLinejoin="round">
      <polygon points={pts([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]])} fill={fill[1]} />
      <polygon points={pts([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]])} fill={fill[2]} />
      <polygon points={pts([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]])} fill={fill[0]} />
    </g>
  );
}

function Viewport({ settings: s, hasModel, selected, preview, printer, onSelect }: { settings: PrintSettings; hasModel: boolean; selected: boolean; preview: boolean; printer: ProtoPrinter; onSelect: () => void }) {
  const [bx, by, bz] = printer.volume;
  const cx = bx / 2, cy = by / 2;
  // Model: a column with an overhanging cap (96 × 40 × 48 mm).
  const col = { x0: cx - 17, x1: cx + 17, y0: cy - 17, y1: cy + 17 };
  const cap = { x0: cx - 48, x1: cx + 48, y0: cy - 20, y1: cy + 20, z0: 38, z1: 48 };
  const lift = s.adhesion === "raft" ? s.raftLayers * 0.3 + 0.6 : 0;
  const corners: [number, number, number][] = [[0, 0, 0], [bx, 0, 0], [bx, by, 0], [0, by, 0], [0, 0, bz], [bx, 0, bz], [bx, by, bz], [0, by, bz]];
  const pr = corners.map(([x, y, z]) => P(x, y, z));
  const minX = Math.min(...pr.map((p) => p[0])) - 24, maxX = Math.max(...pr.map((p) => p[0])) + 24;
  const minY = Math.min(...pr.map((p) => p[1])) - 16, maxY = Math.max(...pr.map((p) => p[1])) + 30;
  const modelFill: [string, string, string] = preview ? ["#ff8a1f", "#e0701a", "#b85a14"] : ["var(--model-top)", "var(--model-front)", "var(--model-side)"];
  const edge = hasModel && selected && !preview ? "var(--accent)" : "var(--model-edge)";
  const SUP = "#4ade80", ADH = "#0ea5e9";

  const supports: React.ReactNode[] = [];
  if (hasModel && s.supportEnabled) {
    const regions = [[cap.x0 + 2, col.x0 - 2], [col.x1 + 2, cap.x1 - 2]];
    const spacing = Math.max(4, s.supportSpacing * 3);
    regions.forEach(([a, b], ri) => {
      if (s.supportType === "tree") {
        const tx = (a + b) / 2;
        for (const ty of [cap.y0 + 10, cap.y1 - 10]) {
          supports.push(<polyline key={`t${ri}${ty}`} points={pts([[tx, ty, lift], [tx, ty, 18 + lift]])} stroke={SUP} strokeWidth={2.2} fill="none" />);
          for (const [dx, dy] of [[-9, -6], [9, -6], [-9, 6], [9, 6], [0, 0]]) supports.push(<polyline key={`b${ri}${ty}${dx}${dy}`} points={pts([[tx, ty, 18 + lift], [tx + dx, ty + dy, cap.z0 + lift - 0.4]])} stroke={SUP} strokeWidth={1.2} fill="none" />);
        }
      } else {
        for (let x = a; x <= b; x += spacing) for (let y = cap.y0 + 3; y <= cap.y1 - 3; y += spacing) {
          supports.push(<polyline key={`n${ri}${x}${y}`} points={pts([[x, y, lift], [x, y, cap.z0 + lift - 0.4]])} stroke={SUP} strokeWidth={0.9} opacity={0.85} fill="none" />);
        }
      }
    });
  }
  const leftSupports = supports.filter((_, i) => i < supports.length / 2), rightSupports = supports.filter((_, i) => i >= supports.length / 2);
  const ring = (d: number, z = 0): [number, number, number][] => [[col.x0 - d, col.y0 - d, z], [col.x1 + d, col.y0 - d, z], [col.x1 + d, col.y1 + d, z], [col.x0 - d, col.y1 + d, z]];
  const fp = s.supportEnabled ? { x0: cap.x0, x1: cap.x1, y0: cap.y0, y1: cap.y1 } : col;
  const fring = (d: number): [number, number, number][] => [[fp.x0 - d, fp.y0 - d, 0], [fp.x1 + d, fp.y0 - d, 0], [fp.x1 + d, fp.y1 + d, 0], [fp.x0 - d, fp.y1 + d, 0]];

  return (
    <svg className="absolute inset-0 size-full" viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={hasModel ? "Build plate with one model" : "Empty build plate"} style={{
      ["--model-top" as string]: "color-mix(in oklab, var(--ink) 78%, var(--bg))", ["--model-front" as string]: "color-mix(in oklab, var(--ink) 58%, var(--bg))", ["--model-side" as string]: "color-mix(in oklab, var(--ink) 42%, var(--bg))", ["--model-edge" as string]: "color-mix(in oklab, var(--ink) 30%, var(--bg))",
    }}>
      {/* Plate */}
      <polygon points={pts([[0, 0, 0], [bx, 0, 0], [bx, by, 0], [0, by, 0]])} fill="var(--surface)" opacity={0.55} />
      {Array.from({ length: Math.floor(bx / 10) + 1 }, (_, i) => <polyline key={`gx${i}`} points={pts([[i * 10, 0, 0], [i * 10, by, 0]])} stroke="var(--line)" strokeWidth={i % 5 === 0 ? 0.5 : 0.25} fill="none" />)}
      {Array.from({ length: Math.floor(by / 10) + 1 }, (_, i) => <polyline key={`gy${i}`} points={pts([[0, i * 10, 0], [bx, i * 10, 0]])} stroke="var(--line)" strokeWidth={i % 5 === 0 ? 0.5 : 0.25} fill="none" />)}
      {/* Back edges of the volume */}
      <g stroke="var(--line-strong)" strokeWidth={0.5} fill="none">
        <polyline points={pts([[0, by, 0], [0, by, bz], [bx, by, bz], [bx, by, 0]])} />
        <polyline points={pts([[0, 0, bz], [0, by, bz]])} />
        <polyline points={pts([[0, 0, 0], [0, 0, bz]])} />
      </g>
      {/* Axes at the origin (front-left) */}
      <polyline points={pts([[0, 0, 0], [18, 0, 0]])} stroke="#ff5c70" strokeWidth={1.2} />
      <polyline points={pts([[0, 0, 0], [0, 18, 0]])} stroke="#3ccf7e" strokeWidth={1.2} />
      <polyline points={pts([[0, 0, 0], [0, 0, 18]])} stroke="#7aa2ff" strokeWidth={1.2} />
      {(() => { const [x, y] = P(bx * 0.18, -10, 0); return <text x={x} y={y + 8} fontFamily="var(--font-mono)" fontSize="7" fill="var(--ink-2)" fontWeight={600}>{bx}×{by}</text>; })()}

      {/* Front edges of the volume (under the model, as a guide) */}
      <g stroke="var(--line-strong)" strokeWidth={0.5} fill="none">
        <polyline points={pts([[0, 0, bz], [bx, 0, bz], [bx, by, bz]])} />
        <polyline points={pts([[bx, 0, 0], [bx, 0, bz]])} />
        <polygon points={pts([[0, 0, 0], [bx, 0, 0], [bx, by, 0], [0, by, 0]])} />
      </g>
      {hasModel && (
        <g onClick={onSelect} className="cursor-pointer">
          {/* Adhesion */}
          {s.adhesion === "skirt" && Array.from({ length: s.skirtLoops }, (_, i) => <polygon key={`sk${i}`} points={pts(fring(s.skirtDistance + 2 + i * 0.9))} fill="none" stroke={ADH} strokeWidth={0.5} opacity={0.9} />)}
          {s.adhesion === "brim" && <polygon points={pts(ring(s.brimWidth))} fill={ADH} opacity={0.35} stroke={ADH} strokeWidth={0.5} />}
          {s.adhesion === "raft" && <BoxFaces x0={fp.x0 - 3} x1={fp.x1 + 3} y0={fp.y0 - 3} y1={fp.y1 + 3} z0={0} z1={lift} fill={[ADH, ADH, ADH]} stroke={ADH} opacity={0.5} sw={0.4} />}
          {leftSupports}
          <BoxFaces {...col} z0={lift} z1={cap.z0 + lift} fill={modelFill} stroke={edge} />
          {rightSupports}
          <BoxFaces {...cap} z0={cap.z0 + lift} z1={cap.z1 + lift} fill={modelFill} stroke={edge} />
          {preview && Array.from({ length: Math.min(60, Math.floor(48 / s.layerHeight / 4)) }, (_, i) => {
            const z = lift + (i + 1) * (48 / Math.min(60, Math.floor(48 / s.layerHeight / 4)));
            const box = z > cap.z0 + lift ? cap : col;
            return <polyline key={`l${i}`} points={pts([[box.x0, box.y0, z], [box.x1, box.y0, z], [box.x1, box.y1, z]])} stroke="#000" strokeOpacity={0.18} strokeWidth={0.25} fill="none" />;
          })}
        </g>
      )}
    </svg>
  );
}

function LayerScrubber({ settings: s }: { settings: PrintSettings }) {
  const total = Math.ceil((48 - s.firstLayerHeight) / s.layerHeight) + 1;
  const [v, setV] = useState(total);
  return (
    <div className="absolute right-24 bottom-5 left-20 z-10 flex items-center gap-3 rounded-xl border border-line bg-surface/90 px-3 py-2 backdrop-blur">
      <span className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Layer</span>
      <input type="range" min={1} max={total} value={v} onChange={(e) => setV(Number(e.target.value))} className="sr-slider flex-1" aria-label="Layer" style={{ ["--fill" as string]: `${((v - 1) / Math.max(1, total - 1)) * 100}%` }} />
      <span className="num w-24 text-right text-[12.5px]">{v} / {total}</span>
    </div>
  );
}
