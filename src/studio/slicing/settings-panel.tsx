"use client";

/**
 * The approved slicer-controls design in Studio (docs/design/slicer-controls): a configuration
 * capsule in the toolbar (machine · quality · infill · supports · adhesion), a machine popover,
 * and one anchored print-settings panel with a Recommended and a Custom view over the same
 * settings (src/studio/slicing/settings-ctl.ts). The panel floats over the viewport: it never
 * resizes the canvas, stays inside the window, scrolls inside itself, and closes on Escape or a
 * click outside.
 */
import { Check, ChevronDown, FlaskConical, Lock, Printer, Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { portalTarget } from "../ui/portal";
import { cn } from "@/components/ui/cn";
import { ExplainButton } from "../explain/explain-host";
import { bottomShell, GROUP_FIELDS, infillWords, QUALITY_FIELDS, topShell, wallThicknessMm } from "@/lib/slicing/settings/derived";
import { FIELD_BY_ID, SECTIONS, type Field, type MaterialType, type NumberField, type PrintSettings, type SectionId, type SettingId } from "@/lib/slicing/settings/schema";
import { AdhesionIcon, fmt, InfillIcon, ModMark, NumField, QualityIcon, RangeSlider, Reveal, Seg, Select, Stepper, SupportIcon, Switch } from "./controls";
import type { SectionFocus, SettingsCtl, SettingsView } from "./settings-ctl";

const MATERIAL_SWATCH: Record<MaterialType, string> = { PLA: "#e9e5da", "PLA+": "#e9e5da", PETG: "#7cc4d8", TPU: "#b98be0", ABS: "#e0b25c", ASA: "#d98a5c", PA: "#c7c2a8", PC: "#a9b6c4" };
const ALL_MATERIALS: MaterialType[] = ["PLA", "PLA+", "PETG", "TPU", "ABS", "ASA", "PA", "PC"];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const mm = (v: number) => `${fmt(v)} mm`;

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
  { id: "special", label: "Special modes" },
];

const anyModified = (ctl: SettingsCtl, ids: readonly SettingId[]) => ids.some((id) => ctl.modified(id));
const adhesionLabel = (a: PrintSettings["adhesion"]) => (a === "none" ? "Off" : cap(a));
const supportLabel = (s: PrintSettings) => (s.supportEnabled ? (s.supportType === "tree" ? "Tree" : "On") : "Off");

// ---- Toolbar capsule ---------------------------------------------------------------------------

export function ConfigControl({ ctl, sliced, panelFocus, panelOpen, machineOpen, onMachine, onSummary, onToggle, onBackToPrepare, rootRef, machineRef }: {
  ctl: SettingsCtl;
  /** Preview of a generated slice: the settings it was sliced with (read-only, marked Sliced). */
  sliced: PrintSettings | null;
  panelOpen: boolean;
  panelFocus: SectionFocus | null;
  machineOpen: boolean;
  onMachine: () => void;
  onSummary: (f: SectionFocus) => void;
  onToggle: () => void;
  onBackToPrepare: () => void;
  rootRef: RefObject<HTMLDivElement | null>;
  machineRef: RefObject<HTMLButtonElement | null>;
}) {
  const s = sliced ?? ctl.settings;
  const preview = !!sliced;
  const m = ctl.machine;
  const q = ctl.quality;
  const item = (f: SectionFocus, icon: ReactNode, label: string | null, value: ReactNode, aria: string, mod: boolean) => (
    <button type="button" onClick={() => (preview ? onBackToPrepare() : onSummary(f))} aria-label={`${aria}${mod && !preview ? ", modified" : ""}${preview ? ". Back to Prepare to change" : ""}`} aria-expanded={preview ? undefined : panelOpen && panelFocus === f} data-testid={`summary-${f}`} data-modified={mod ? "true" : "false"}
      className={cn("relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-[12.5px] transition-colors @min-[750px]:px-3", panelOpen && panelFocus === f ? "bg-surface text-ink" : "text-ink-2 hover:bg-surface hover:text-ink")}>
      <span className="shrink-0 text-muted">{icon}</span>
      {label && <span className="hidden text-muted @min-[750px]:inline">{label}</span>}
      <span className="num text-ink">{value}</span>
      {mod && !preview && <span className="absolute top-1.5 right-1 size-1.5 rounded-full bg-accent" aria-hidden />}
    </button>
  );
  const sep = <span className="h-4 w-px shrink-0 bg-line" aria-hidden />;
  const qualityMod = anyModified(ctl, QUALITY_FIELDS);
  return (
    <div ref={rootRef} className="flex h-8 min-w-0 items-stretch gap-1.5" data-testid="config-control" data-config-control="">
      <button ref={machineRef} type="button" onClick={preview ? onBackToPrepare : onMachine} aria-expanded={preview ? undefined : machineOpen} aria-haspopup="dialog" data-testid="machine-button"
        aria-label={`Printer ${m.model}, ${m.nozzle} millimetre nozzle, ${ctl.material}. ${preview ? "Back to Prepare to change" : "Change printer, nozzle or material"}`}
        className={cn("flex min-w-0 items-center gap-2 rounded-lg border px-2.5 text-[12.5px] transition-colors", machineOpen ? "border-line-strong bg-surface-2" : "border-line bg-surface hover:bg-surface-2")}>
        <Printer size={14} className="shrink-0 text-muted" aria-hidden />
        <span className="min-w-[2.5rem] truncate font-medium" data-testid="machine-name"><span className="hidden @min-[590px]:inline">{m.model}</span><span className="@min-[590px]:hidden">{m.short}</span></span>
        <span className="num shrink-0 text-muted">{m.nozzle}</span>
        <span className="h-3.5 w-px shrink-0 bg-line" aria-hidden />
        <span className="size-2.5 shrink-0 rounded-full ring-1 ring-line-strong" style={{ background: MATERIAL_SWATCH[ctl.material] }} aria-hidden />
        <span className="shrink-0" data-testid="machine-material">{ctl.material}</span>
        {!preview && <ChevronDown size={13} className={cn("shrink-0 text-muted transition-transform duration-150", machineOpen && "rotate-180")} aria-hidden />}
      </button>

      <div className={cn("flex shrink-0 items-center overflow-hidden rounded-lg border bg-sunken transition-colors", panelOpen ? "border-line-strong" : "border-line")} role="group" aria-label="Print settings summary">
        {item("quality", <QualityIcon />, null,
          <><span className="mr-1 hidden font-sans @min-[545px]:inline">{q?.name ?? "Quality"}</span><span className="text-muted">{fmt(s.layerHeight)}</span></>,
          `Quality ${q?.name ?? ""}, ${fmt(s.layerHeight)} millimetre layers`, qualityMod)}
        {sep}
        {item("strength", <InfillIcon />, "Infill", `${s.infillDensity}%`, `Infill ${s.infillDensity} percent`, anyModified(ctl, GROUP_FIELDS.infill))}
        {sep}
        {item("supports", <SupportIcon />, "Supports", supportLabel(s), `Supports ${s.supportEnabled ? s.supportType : "off"}`, anyModified(ctl, GROUP_FIELDS.supports))}
        {sep}
        {item("adhesion", <AdhesionIcon />, "Adhesion", adhesionLabel(s.adhesion), `Bed adhesion ${s.adhesion === "none" ? "off" : s.adhesion}`, anyModified(ctl, GROUP_FIELDS.adhesion))}
        {sep}
        {preview ? (
          <span className="flex h-full items-center gap-1 px-2.5 text-[11.5px] text-muted" data-testid="summary-sliced"><Lock size={11} aria-hidden /> Sliced</span>
        ) : (
          <button type="button" onClick={onToggle} aria-expanded={panelOpen} aria-label={panelOpen ? "Close print settings" : `Open print settings${ctl.modCount ? `, ${ctl.modCount} changed from the preset` : ""}`} data-testid="settings-toggle"
            className={cn("flex h-full shrink-0 items-center gap-1 px-2 text-muted transition-colors hover:bg-surface hover:text-ink", panelOpen && "text-ink")}>
            {ctl.modCount > 0 && <span className="num rounded bg-accent-soft px-1 text-[10.5px] text-accent" title={`${ctl.modCount} changed from the preset`} data-testid="modified-count">{ctl.modCount}</span>}
            <ChevronDown size={14} className={cn("transition-transform duration-150", panelOpen && "rotate-180")} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

// ---- Floating surfaces -------------------------------------------------------------------------

/**
 * Fixed position under an anchor, kept inside the window (8 px margin) and scrolling inside
 * itself. Rendered into <body> so no toolbar, inspector or timeline can clip or cover it.
 */
function useAnchored(anchor: RefObject<HTMLElement | null>, width: number, align: "center" | "start", bottomGap = 12) {
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current;
      if (!a) return;
      const r = a.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const w = Math.min(width, vw - 16);
      const want = align === "center" ? r.left + r.width / 2 - w / 2 : r.left;
      const left = Math.max(8, Math.min(want, vw - w - 8));
      const top = r.bottom + 6;
      setPos({ top, left, width: w, maxHeight: Math.max(160, window.innerHeight - top - bottomGap) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, width, align, bottomGap]);
  return pos;
}

/** Closes on Escape (unless a field used it) and on a press outside the surface and the capsule. */
function useDismiss(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || ref.current?.contains(t) || t.closest("[data-config-control],[data-settings-toast]")) return;
      onClose();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", down);
    };
  }, [ref, onClose]);
}

export function MachinePopover({ ctl, anchor, onClose, onOpenSettings, details }: { ctl: SettingsCtl; anchor: RefObject<HTMLElement | null>; onClose: () => void; onOpenSettings: () => void; details?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useAnchored(anchor, 360, "start");
  useDismiss(ref, onClose);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[aria-checked=true]:not(:disabled), button:not(:disabled)")?.focus();
  }, []);
  const s = ctl.settings;
  const m = ctl.machine;
  if (!pos) return null;
  return createPortal(
    <div ref={ref} role="dialog" aria-label="Printer and material" data-testid="machine-popover"
      className="fixed z-50 flex animate-[pop_140ms_ease-out_both] flex-col overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-[var(--shadow)]"
      style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        <div className="px-4 pt-3.5 pb-3">
          <p className="text-[12px] font-medium text-ink-2">Printer</p>
          <div className="mt-2 flex flex-col gap-0.5" role="radiogroup" aria-label="Printer">
            {ctl.printers.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={p.id === ctl.printerId} disabled={p.disabled} title={p.title} onClick={() => ctl.choosePrinter(p.id)} data-testid="machine-printer"
                className={cn("flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40", p.id === ctl.printerId && "bg-surface-2")}>
                <Printer size={14} className="shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1"><span className="font-medium">{p.label}</span>{p.detail && <span className="num block truncate text-[11.5px] text-muted">{p.detail}</span>}</span>
                {p.id === ctl.printerId && <Check size={14} className="shrink-0 text-accent" aria-hidden />}
              </button>
            ))}
            {ctl.browsePrinters && (
              <button type="button" onClick={() => { onClose(); ctl.browsePrinters!(); }} className="mt-0.5 rounded-lg px-2 py-1.5 text-left text-[12.5px] text-muted hover:bg-surface-2 hover:text-ink" data-testid="browse-printers">
                Browse all printers…
              </button>
            )}
          </div>
        </div>
        <div className="border-t border-line px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12px] font-medium text-ink-2">Nozzle</p>
            {m.experimental && <span className="inline-flex items-center gap-1 text-[10.5px] text-warn" title="G-code from this profile hasn't been validated on a physical printer"><FlaskConical size={11} aria-hidden /> Experimental</span>}
          </div>
          <div className="mt-2">
            {ctl.nozzles.length > 1 && ctl.nozzleId
              ? <Seg label="Nozzle" value={ctl.nozzleId} onChange={(id) => ctl.choosePrinter(id)} testId="machine-nozzle" options={ctl.nozzles.map((n) => ({ value: n.id, label: n.label, disabled: n.disabled, title: n.title }))} />
              : <p className="num text-[12.5px] text-ink-2">{m.nozzle} mm{ctl.nozzles.length <= 1 ? <span className="text-muted"> · the only nozzle in this profile</span> : null}</p>}
          </div>
        </div>
        <div className="border-t border-line px-4 py-3">
          <p className="text-[12px] font-medium text-ink-2">Material</p>
          <div className="mt-2 grid grid-cols-4 gap-1" role="radiogroup" aria-label="Material">
            {ALL_MATERIALS.map((mt) => {
              const o = ctl.materials.find((x) => x.value === mt);
              const ok = !!o && !o.disabled;
              return (
                <button key={mt} type="button" role="radio" aria-checked={ctl.material === mt} disabled={!ok} onClick={() => ctl.chooseMaterial(mt)} data-testid={`machine-material-${mt}`}
                  title={ok ? mt : (o?.title ?? `Not offered for the ${m.model}`)}
                  className={cn("flex h-8 items-center justify-center gap-1.5 rounded-md border text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-30",
                    ctl.material === mt ? "border-ink-2 bg-surface-2 text-ink" : "border-line text-ink-2 hover:border-line-strong")}>
                  <span className="size-2 rounded-full" style={{ background: MATERIAL_SWATCH[mt] }} aria-hidden />{mt}
                </button>
              );
            })}
          </div>
          <p className="num mt-2 text-[11.5px] text-muted">Nozzle {s.nozzleTemp} °C · Bed {s.bedTemp} °C · Fan {s.fanMax}%</p>
          {ctl.notes.map((n) => <p key={n} className="mt-1 text-[11px] text-muted">{n}</p>)}
          {ctl.filamentNote && <p className="mt-1 text-[11px] text-muted" data-testid="guest-filament">{ctl.filamentNote}</p>}
        </div>
        {details}
        {ctl.spool && (
          <div className="border-t border-line px-4 py-3">
            <label className="flex items-center gap-2 text-[12.5px]">
              <span className="text-[12px] font-medium text-ink-2">Spool</span>
              <Select label="Spool for slicing" className="min-w-0 flex-1" value={ctl.spool.id ?? ""} testId="slice-spool"
                onChange={(v) => ctl.spool!.choose(v || null)} options={ctl.spool.options.length ? ctl.spool.options.map((o) => ({ value: o.id, label: o.label })) : [{ value: "", label: "No spools" }]} />
            </label>
            {ctl.spool.note && <p className="mt-1 text-[11.5px] text-muted">{ctl.spool.note}</p>}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-between border-t border-line bg-surface-2/60 px-4 py-2">
        <span className="text-[11px] text-faint">Changing these keeps your other settings.</span>
        <button type="button" onClick={onOpenSettings} className="rounded-md px-2 py-1 text-[12px] font-medium text-ink-2 hover:bg-surface hover:text-ink">Print settings →</button>
      </div>
    </div>,
    portalTarget(),
  );
}

export function SettingsPanel({ ctl, view, focus, setView, onClose, anchor, onOpenMachine }: {
  ctl: SettingsCtl; view: SettingsView; focus: SectionFocus | null; setView: (v: SettingsView) => void; onClose: () => void; anchor: RefObject<HTMLElement | null>; onOpenMachine: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // 72 px stay free at the bottom for the Undo toast, so neither covers the other.
  const pos = useAnchored(anchor, view === "custom" ? 720 : 420, "center", 72);
  useDismiss(ref, onClose);
  if (!pos) return null;
  return createPortal(
    <div ref={ref} role="dialog" aria-label="Print settings" data-testid="print-settings" data-view={view}
      className="fixed z-50 flex animate-[pop_140ms_ease-out_both] flex-col overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-[var(--shadow)]"
      style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight, height: view === "custom" ? Math.min(pos.maxHeight, 640) : undefined }}>
      <SettingsBody ctl={ctl} view={view} focus={focus} setView={setView} onClose={onClose} onOpenMachine={onOpenMachine} narrow={pos.width < 560} />
    </div>,
    portalTarget(),
  );
}

/** The panel's content; also used inline in the mobile sheet. */
export function SettingsBody({ ctl, view, focus, setView, onClose, onOpenMachine, narrow = false }: {
  ctl: SettingsCtl; view: SettingsView; focus: SectionFocus | null; setView: (v: SettingsView) => void; onClose?: () => void; onOpenMachine?: () => void; narrow?: boolean;
}) {
  return (
    <>
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-line pr-2 pl-4">
        <h2 className="text-[12px] font-medium whitespace-nowrap text-ink-2">Print settings</h2>
        <div className="ml-auto w-[216px]">
          <Seg label="Settings detail" value={view} onChange={setView} testId="settings-mode"
            options={[{ value: "recommended", label: "Recommended" }, { value: "custom", label: "Custom" }]} />
        </div>
        {onClose && <button type="button" onClick={onClose} className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink" aria-label="Close print settings (Esc)" data-testid="settings-close"><X size={15} aria-hidden /></button>}
      </div>
      {view === "recommended" ? <Recommended ctl={ctl} focus={focus} onCustom={() => setView("custom")} onOpenMachine={onOpenMachine} /> : <Custom ctl={ctl} narrow={narrow} />}
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-line bg-surface-2/50 px-4 py-2 text-[11.5px]" data-testid="settings-footer">
        {ctl.modCount > 0 ? (
          <>
            <span className="size-1.5 rounded-full bg-accent" aria-hidden />
            <span className="text-ink-2">{ctl.modCount} change{ctl.modCount > 1 ? "s" : ""} from {ctl.quality?.name ?? "the preset"}</span>
            <button type="button" onClick={ctl.resetAll} className="ml-1 rounded px-1.5 py-0.5 text-muted underline-offset-4 hover:text-ink hover:underline" data-testid="settings-restore">Reset all</button>
          </>
        ) : <span className="text-faint">{ctl.quality?.name ?? "Preset"} · {ctl.material} · no changes</span>}
        <span className="ml-auto text-faint">Remembered in this browser</span>
      </div>
    </>
  );
}

// ---- Recommended -------------------------------------------------------------------------------

function Group({ id, title, aside, children, flash }: { id: string; title: string; aside?: ReactNode; children: ReactNode; flash?: boolean }) {
  return (
    <section id={id} data-section={id} className={cn("border-b border-line px-4 py-3.5 last:border-b-0", flash && "animate-[flash_900ms_ease-out_both]")} aria-labelledby={`${id}-h`}>
      <div className="mb-2.5 flex min-h-6 items-center justify-between gap-2">
        <h3 id={`${id}-h`} className="text-[12px] font-medium text-ink-2">{title}</h3>
        <div className="flex items-center gap-2">{aside}</div>
      </div>
      {children}
    </section>
  );
}

function Row({ label, htmlFor, children, hint, mod, hintId, explain }: { label: ReactNode; htmlFor?: string; children: ReactNode; hint?: ReactNode; mod?: ReactNode; hintId?: string; explain?: SettingId }) {
  return (
    <div className="py-1">
      <div className="flex items-center gap-2">
        {htmlFor ? <label htmlFor={htmlFor} className="min-w-0 flex-1 text-[12.5px] text-ink-2">{label}</label> : <span className="min-w-0 flex-1 text-[12.5px] text-ink-2">{label}</span>}
        {explain && <ExplainButton setting={explain} />}
        {children}
        {mod}
      </div>
      {hint && <p id={hintId} className="mt-0.5 text-[11px] text-muted">{hint}</p>}
    </div>
  );
}

function Issues({ ctl, ids }: { ctl: SettingsCtl; ids: readonly SettingId[] }) {
  const list = ctl.issues.filter((i) => i.field && ids.includes(i.field));
  if (!list.length) return null;
  return <>{list.map((i) => <p key={i.code + i.message} className={cn("mt-1 text-[11.5px]", i.severity === "error" ? "text-danger" : "text-warn")} role={i.severity === "error" ? "alert" : undefined} data-testid={`issue-${i.field}`}>{i.message}</p>)}</>;
}

function SectionReset({ ctl, ids, label }: { ctl: SettingsCtl; ids: readonly SettingId[]; label: string }) {
  if (!anyModified(ctl, ids)) return null;
  return (
    <button type="button" onClick={() => ctl.resetFields(ids)} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent-soft" title={`Restore the preset's ${label}`} data-testid="section-reset">
      <span className="size-1.5 rounded-full bg-accent" aria-hidden /> Modified · Reset
    </button>
  );
}

function Recommended({ ctl, focus, onCustom, onOpenMachine }: { ctl: SettingsCtl; focus: SectionFocus | null; onCustom: () => void; onOpenMachine?: () => void }) {
  const s = ctl.settings;
  const scroller = useRef<HTMLDivElement>(null);
  const uid = useId();
  const field = (id: SettingId) => FIELD_BY_ID.get(id) as NumberField;
  const mark = (id: SettingId, show?: (v: PrintSettings[SettingId]) => string) => (
    <ModMark on={ctl.modified(id)} onReset={() => ctl.resetField(id)} what={FIELD_BY_ID.get(id)!.label} preset={show ? show(ctl.base[id]) : String(ctl.base[id])} testId={`mod-${id}`} />
  );
  const note = (id: SettingId) => {
    const n = ctl.profileNote(id);
    return n ? <p className="mt-0.5 text-[11px] text-ink-2" data-testid={`profile-note-${id}`}>{n}</p> : null;
  };
  const wall = wallThicknessMm(s);
  const top = topShell(s);
  const bottom = bottomShell(s);
  const adhesionOn = s.adhesion !== "none";
  // The type the switch turns back on ("none" is the off state of one engine setting).
  const [adhesionMem, setAdhesionMem] = useState<Exclude<PrintSettings["adhesion"], "none">>(s.adhesion === "none" ? (ctl.base.adhesion === "none" ? "skirt" : ctl.base.adhesion) : s.adhesion);
  const adhesionTypes = (["skirt", "brim", "raft"] as const).filter((v) => ctl.optionsFor(FIELD_BY_ID.get("adhesion") as Field & { kind: "enum" }).some((o) => o.value === v));
  const patterns = ctl.optionsFor(FIELD_BY_ID.get("infillPattern") as Field & { kind: "enum" });
  const many = ctl.qualities.length > 5;

  useEffect(() => {
    if (!focus) return;
    const el = scroller.current?.querySelector<HTMLElement>(`#rec-${focus}`);
    el?.scrollIntoView({ block: "nearest" });
    // The section's first control, or its switch.
    // The section's switch, else its selected option, else its first field.
    const target = el?.querySelector<HTMLElement>("[role=switch]") ?? el?.querySelector<HTMLElement>("[role=radio][aria-checked=true]") ?? el?.querySelector<HTMLElement>("input, select, button:not([disabled])");
    target?.focus({ preventScroll: true });
  }, [focus]);

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="recommended">
      <div className="flex items-center gap-2 border-b border-line bg-surface-2/40 px-4 py-2.5 text-[12px]" data-testid="settings-context">
        <span className="min-w-0 flex-1 truncate text-muted"><span className="text-ink">{ctl.machine.model}</span> · {ctl.machine.nozzle} mm · <span className="text-ink">{ctl.material}</span> <span className="num">{s.nozzleTemp}/{s.bedTemp} °C</span></span>
        {onOpenMachine && <button type="button" onClick={onOpenMachine} className="shrink-0 rounded-md border border-line px-2 py-0.5 text-[11.5px] font-medium text-ink-2 hover:bg-surface hover:text-ink" data-testid="settings-change-machine">Change</button>}
        {ctl.openIntent && <button type="button" onClick={ctl.openIntent} className="shrink-0 rounded-md border border-line px-2 py-0.5 text-[11.5px] font-medium text-ink-2 hover:bg-surface hover:text-ink" title="Pick a goal and see the setting changes it maps to" data-testid="settings-intent">Goal…</button>}
      </div>
      {ctl.restoredFrom && <p className="border-b border-line px-4 py-2 text-[12px] text-ink-2" data-testid="settings-restored">Settings from “{ctl.restoredFrom}” — import the model again to slice it with them.</p>}

      <Group id="rec-quality" title="Quality" flash={focus === "quality"}
        aside={anyModified(ctl, QUALITY_FIELDS) ? <SectionReset ctl={ctl} ids={QUALITY_FIELDS} label="layer, wall and shell values" /> : <span className="text-[11px] text-faint">{ctl.qualities.length} for this nozzle</span>}>
        {ctl.qualities.length === 0 ? <p className="text-[12px] text-muted">{ctl.machine.status === "loading" ? "Loading the printer's profiles…" : "No quality presets for this printer."}</p>
          : many ? (
            <Select label="Quality preset" className="w-full" testId="quality-select" value={ctl.quality?.id ?? ""} onChange={ctl.chooseQuality}
              options={ctl.qualities.map((q) => ({ value: q.id, label: `${q.name} · ${fmt(q.layerHeight)} mm` }))} />
          ) : (
            <>
              <Seg label="Quality preset" size="lg" value={ctl.quality?.id ?? ""} onChange={ctl.chooseQuality} testId="quality-seg"
                options={ctl.qualities.map((q) => ({ value: q.id, label: <span data-testid={`quality-${q.id}`}>{q.name}</span>, hint: fmt(q.layerHeight), title: q.title }))} />
              <div className="mt-1 flex justify-between px-1 text-[10.5px] text-faint" aria-hidden><span>Faster</span><span>Finer</span></div>
            </>
          )}
        <Row label="Layer height" explain="layerHeight" mod={mark("layerHeight", (v) => mm(Number(v)))}
          hint={ctl.modified("layerHeight") ? <>{ctl.quality?.name ?? "The preset"} uses {mm(ctl.base.layerHeight)}. This nozzle&apos;s range: {fmt(ctl.layerRange.min)}–{fmt(ctl.layerRange.max)} mm.</> : null}>
          <Stepper label="Layer height" testId="set-layerHeight" value={s.layerHeight} min={ctl.layerRange.min} max={ctl.layerRange.max} step={0.02} onChange={(v) => ctl.setField("layerHeight", v)} format={(v) => mm(v)} />
        </Row>
        <Issues ctl={ctl} ids={["layerHeight", "firstLayerHeight"]} />
      </Group>

      <Group id="rec-strength" title="Strength" flash={focus === "strength"} aside={<SectionReset ctl={ctl} ids={GROUP_FIELDS.strength} label="infill, wall and shell values" />}>
        <div className="py-1">
          <div className="flex items-center gap-2">
            <label htmlFor={`${uid}-infill`} className="min-w-0 flex-1 text-[12.5px] text-ink-2">Infill density</label>
            <NumField id={`${uid}-infill-n`} label="Infill density, percent" testId="set-infillDensity" value={s.infillDensity} field={field("infillDensity")} onCommit={(v) => ctl.setField("infillDensity", v)} width="w-[76px]" />
            {mark("infillDensity", (v) => `${v}%`)}
          </div>
          <RangeSlider id={`${uid}-infill`} label="Infill density" value={s.infillDensity} min={0} max={100} onChange={(v) => ctl.setField("infillDensity", v)} preset={ctl.base.infillDensity}
            valueText={`${s.infillDensity} percent`} ticks={[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]} testId="infill-slider" />
          <p className="mt-1 text-[11px] text-muted" data-testid="infill-words">{infillWords(s.infillDensity)}</p>
          <p className="mt-0.5 text-[11px] text-muted">Walls and top and bottom layers often add more strength than extra infill.</p>
        </div>
        <Row label="Infill pattern" htmlFor={`${uid}-pattern`} mod={mark("infillPattern", (v) => patterns.find((o) => o.value === v)?.label ?? String(v))} hint={s.infillDensity === 0 ? "No infill at 0 %." : null}>
          <Select id={`${uid}-pattern`} label="Infill pattern" className="w-[140px]" testId="set-infillPattern" value={s.infillPattern} disabled={s.infillDensity === 0} onChange={(v) => ctl.setField("infillPattern", v as PrintSettings["infillPattern"])} options={patterns} />
        </Row>
        <Row label="Walls" explain="wallLoops" mod={mark("wallLoops")} hintId={`${uid}-walls`}
          hint={<span data-testid="wall-thickness">≈ <span className="num">{fmt(wall, 1)} mm</span> thick: {fmt(s.outerWallWidth)} mm outer{s.wallLoops > 1 ? <> + {s.wallLoops - 1} × {fmt(s.innerWallWidth)} mm inner, overlapping</> : null}</span>}>
          <Stepper label="Walls" testId="set-wallLoops" value={s.wallLoops} min={1} max={10} onChange={(v) => ctl.setField("wallLoops", v)} />
        </Row>
        <div className="py-1">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-[12.5px] text-ink-2">Top / bottom layers</span>
            <Stepper label="Top layers" testId="set-topLayers" value={s.topLayers} min={0} max={30} onChange={(v) => ctl.setField("topLayers", v)} />
            <Stepper label="Bottom layers" testId="set-bottomLayers" value={s.bottomLayers} min={0} max={30} onChange={(v) => ctl.setField("bottomLayers", v)} />
            <ModMark on={ctl.modified("topLayers") || ctl.modified("bottomLayers")} onReset={() => ctl.resetFields(["topLayers", "bottomLayers"])} what="Top and bottom layers" preset={`${ctl.base.topLayers} / ${ctl.base.bottomLayers}`} testId="mod-shells" />
          </div>
          <p className="mt-0.5 text-[11px] text-muted" data-testid="shell-thickness">
            <span className="num">≈ {fmt(top.mm)} / {fmt(bottom.mm)} mm</span> at {fmt(s.layerHeight)} mm layers
            {top.raised && <> · top raised to {top.layers} layers by the {fmt(s.topThickness, 1)} mm minimum</>}
            {bottom.raised && <> · bottom raised to {bottom.layers} layers by the {fmt(s.bottomThickness, 1)} mm minimum</>}
            {s.topLayers === 0 && <> · no top shell</>}
            {s.bottomLayers === 0 && <> · no bottom shell</>}
          </p>
        </div>
        <Issues ctl={ctl} ids={["infillDensity", "infillPattern", "wallLoops", "topLayers", "bottomLayers"]} />
      </Group>

      <Group id="rec-supports" title="Supports" flash={focus === "supports"}
        aside={<><SectionReset ctl={ctl} ids={GROUP_FIELDS.supports} label="support settings" /><Switch label="Generate supports" testId="set-supportEnabled" checked={s.supportEnabled} onChange={(v) => ctl.setField("supportEnabled", v)} /></>}>
        {!s.supportEnabled && <p className="-mt-1 text-[11.5px] text-muted">Off — overhangs print in mid-air. Turn on for parts with steep overhangs.</p>}
        <Reveal open={s.supportEnabled}>
          <div className="flex flex-col gap-1">
            <Row label="Style" explain="supportType" mod={mark("supportType", (v) => cap(String(v)))} hint={s.supportType === "tree" ? "Branches touch less of the model and are easier to remove." : "Grows straight down: sturdy and predictable."}>
              <div className="w-[160px]"><Seg label="Support style" testId="set-supportType" value={s.supportType} onChange={(v) => ctl.setField("supportType", v)} options={ctl.optionsFor(FIELD_BY_ID.get("supportType") as Field & { kind: "enum" }).map((o) => ({ value: o.value as PrintSettings["supportType"], label: o.label }))} /></div>
            </Row>
            <Row label="Placement" mod={mark("supportBuildPlateOnly", (v) => (v ? "Plate only" : "Everywhere"))}>
              <div className="w-[196px]"><Seg label="Support placement" testId="set-supportBuildPlateOnly" value={s.supportBuildPlateOnly ? "plate" : "all"} onChange={(v) => ctl.setField("supportBuildPlateOnly", v === "plate")} options={[{ value: "all", label: "Everywhere" }, { value: "plate", label: "Plate only" }]} /></div>
            </Row>
            <div className="py-1">
              <div className="flex items-center gap-2">
                <label htmlFor={`${uid}-thr`} className="min-w-0 flex-1 text-[12.5px] text-ink-2">Overhang threshold</label>
                <NumField label="Overhang threshold, degrees" testId="set-supportThreshold" value={s.supportThreshold} field={field("supportThreshold")} onCommit={(v) => ctl.setField("supportThreshold", v)} width="w-[76px]" />
                {mark("supportThreshold", (v) => `${v}°`)}
              </div>
              <RangeSlider id={`${uid}-thr`} label="Overhang threshold" value={s.supportThreshold} min={0} max={90} onChange={(v) => ctl.setField("supportThreshold", v)} preset={ctl.base.supportThreshold} valueText={`${s.supportThreshold} degrees`} />
              <p className="mt-0.5 text-[11px] text-muted">{s.supportThreshold === 0 ? "0° lets the engine decide." : `Overhangs steeper than ${s.supportThreshold}° from vertical get support.`}</p>
            </div>
            <Issues ctl={ctl} ids={GROUP_FIELDS.supports} />
          </div>
        </Reveal>
      </Group>

      <Group id="rec-adhesion" title="Bed adhesion" flash={focus === "adhesion"}
        aside={<><SectionReset ctl={ctl} ids={GROUP_FIELDS.adhesion} label="adhesion settings" /><Switch label="Bed adhesion" testId="adhesion-switch" checked={adhesionOn} onChange={(v) => ctl.setField("adhesion", v ? adhesionMem : "none")} /></>}>
        {!adhesionOn && <p className="-mt-1 text-[11.5px] text-muted">Off — the model prints straight on the bed with no priming loop.</p>}
        <Reveal open={adhesionOn}>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Seg label="Adhesion type" testId="set-adhesion" value={adhesionOn ? (s.adhesion as Exclude<PrintSettings["adhesion"], "none">) : adhesionMem} onChange={(v) => { setAdhesionMem(v); ctl.setField("adhesion", v); }}
                options={adhesionTypes.map((v) => ({ value: v, label: cap(v) }))} />
            </div>
            {mark("adhesion", (v) => adhesionLabel(v as PrintSettings["adhesion"]))}
          </div>
          <p className="mt-1.5 text-[11px] text-muted">
            {s.adhesion === "skirt" && "A loop around the model that primes the nozzle. It doesn't touch the part."}
            {s.adhesion === "brim" && "A flat rim joined to the base: more grip against warping and lifting corners."}
            {s.adhesion === "raft" && "Prints the model on a removable base. Most grip, roughest underside."}
          </p>
          <div className="mt-1">
            {s.adhesion === "brim" && <Row label="Brim width" explain="brimWidth" mod={mark("brimWidth", (v) => `${v} mm`)}><Stepper label="Brim width" testId="set-brimWidth" value={s.brimWidth} min={field("brimWidth").min} max={field("brimWidth").max} step={0.5} onChange={(v) => ctl.setField("brimWidth", v)} format={(v) => `${fmt(v, 1)} mm`} /></Row>}
            {s.adhesion === "skirt" && <>
              <Row label="Skirt loops" mod={mark("skirtLoops")}><Stepper label="Skirt loops" testId="set-skirtLoops" value={s.skirtLoops} min={field("skirtLoops").min} max={field("skirtLoops").max} onChange={(v) => ctl.setField("skirtLoops", v)} /></Row>
              <Row label="Skirt distance" mod={mark("skirtDistance", (v) => `${v} mm`)}><Stepper label="Skirt distance" testId="set-skirtDistance" value={s.skirtDistance} min={field("skirtDistance").min} max={field("skirtDistance").max} step={0.5} onChange={(v) => ctl.setField("skirtDistance", v)} format={(v) => `${fmt(v, 1)} mm`} /></Row>
            </>}
            {s.adhesion === "raft" && <Row label="Raft layers" mod={mark("raftLayers")}><Stepper label="Raft layers" testId="set-raftLayers" value={s.raftLayers} min={field("raftLayers").min} max={field("raftLayers").max} onChange={(v) => ctl.setField("raftLayers", v)} /></Row>}
          </div>
          <Issues ctl={ctl} ids={GROUP_FIELDS.adhesion} />
        </Reveal>
      </Group>

      {(["layerHeight", "infillDensity", "wallLoops", "supportEnabled", "adhesion"] as SettingId[]).map((id) => <div key={id} className="px-4">{note(id)}</div>)}

      <div className="px-4 py-3">
        <button type="button" onClick={onCustom} className="group flex w-full items-center justify-between rounded-lg border border-dashed border-line px-3 py-2 text-left text-[12px] text-muted transition-colors hover:border-line-strong hover:text-ink" data-testid="open-custom">
          <span>Temperatures, speed, cooling and every other setting in <span className="font-medium text-ink-2 group-hover:text-ink">Custom</span></span>
          <span className="num shrink-0 text-[11px] text-faint">{ctl.fields.length} settings</span>
        </button>
      </div>
    </div>
  );
}

// ---- Custom ------------------------------------------------------------------------------------

function Custom({ ctl, narrow }: { ctl: SettingsCtl; narrow: boolean }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<SectionId>("quality");
  const scroller = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const sectionLabel = (id: SectionId) => CATEGORIES.find((c) => c.id === id)?.label ?? SECTIONS.find((x) => x.id === id)?.label ?? id;
  const visible = ctl.fields.filter((f) => !q || `${f.label} ${f.description} ${sectionLabel(f.section)}`.toLowerCase().includes(q));

  // The rail follows the section in view.
  useEffect(() => {
    const root = scroller.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => {
      const topmost = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (topmost) setActive(topmost.target.getAttribute("data-category") as SectionId);
    }, { root, rootMargin: "0px 0px -70% 0px" });
    root.querySelectorAll("[data-category]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [q]);

  const search = (
    <label className="flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
      <Search size={13} className="shrink-0 text-muted" aria-hidden />
      <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
        if (e.key === "Escape" && query) {
          e.preventDefault();
          e.stopPropagation();
          setQuery("");
        }
      }}
        placeholder="Find a setting" className="ring-on-wrapper h-full min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-faint" aria-label="Find a setting" data-testid="settings-search" />
    </label>
  );

  return (
    <div className={cn("flex min-h-0 flex-1", narrow && "flex-col")} data-testid="custom">
      {narrow ? <div className="shrink-0 border-b border-line p-2">{search}</div> : (
        <nav className="flex w-[184px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-surface-2/40 p-2" aria-label="Setting categories">
          <div className="mb-1.5">{search}</div>
          {CATEGORIES.map((c) => {
            const n = visible.filter((f) => f.section === c.id).length;
            const mods = ctl.fields.filter((f) => f.section === c.id && ctl.modified(f.id)).length;
            return (
              <button key={c.id} type="button" disabled={!n} aria-current={active === c.id ? "true" : undefined} data-testid={`category-${c.id}`}
                onClick={() => scroller.current?.querySelector(`[data-category=${c.id}]`)?.scrollIntoView({ block: "start" })}
                className={cn("flex h-7 shrink-0 items-center gap-2 rounded-md px-2 text-left text-[12.5px] transition-colors disabled:opacity-35", active === c.id ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.15)]" : "text-ink-2 hover:bg-surface/60")}>
                <span className="min-w-0 flex-1 truncate">{c.label}</span>
                {mods > 0 && <span className="num rounded bg-accent-soft px-1 text-[10px] text-accent" title={`${mods} changed`}>{mods}</span>}
                <span className="num text-[10.5px] text-faint">{n}</span>
              </button>
            );
          })}
          <p className="mt-auto px-2 pt-2 text-[10.5px] leading-snug text-muted" data-testid="custom-count">{ctl.fields.length} engine settings. ↑/↓ step a number, ⇧ for ×10.</p>
        </nav>
      )}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="custom-list">
        {CATEGORIES.map((c) => {
          const fs = visible.filter((f) => f.section === c.id);
          if (!fs.length) return null;
          const mods = fs.filter((f) => ctl.modified(f.id));
          return (
            <section key={c.id} data-category={c.id} aria-label={c.label} data-testid={`settings-${c.id}`}>
              <div className="sticky top-0 z-10 flex h-9 items-center justify-between border-b border-line bg-surface/95 px-4 backdrop-blur">
                <h3 className="text-[12px] font-medium text-ink-2">{c.label}</h3>
                {mods.length > 0 && <button type="button" onClick={() => ctl.resetFields(mods.map((f) => f.id))} className="text-[11px] text-muted underline-offset-4 hover:text-ink hover:underline">Reset {mods.length}</button>}
              </div>
              <div className="px-4 py-1">
                {fs.map((f) => <CustomRow key={f.id} f={f} ctl={ctl} q={q} />)}
              </div>
            </section>
          );
        })}
        {!visible.length && <p className="px-4 py-6 text-center text-[12.5px] text-muted">No setting matches “{query}”.</p>}
        {ctl.saved && !q && <SavedSettings saved={ctl.saved} />}
      </div>
    </div>
  );
}

function Hl({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="rounded-sm bg-accent-soft text-ink">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

function CustomRow({ f, ctl, q }: { f: Field; ctl: SettingsCtl; q: string }) {
  const v = ctl.settings[f.id];
  const active = !f.activeWhen || f.activeWhen(ctl.settings);
  const id = `c-${f.id}`;
  const issues = ctl.issues.filter((i) => i.field === f.id);
  const profileNote = ctl.profileNote(f.id);
  const unit = f.kind === "number" && f.unit ? ` ${f.unit}` : "";
  const shown = (x: unknown) => (f.kind === "enum" ? f.options.find((o) => o.value === x)?.label ?? String(x) : f.kind === "bool" ? (x ? "on" : "off") : `${String(x)}${unit}`);
  const control = f.id === "materialType"
    ? <Select id={id} label={f.label} className="w-[148px]" testId={`set-${f.id}`} value={String(v)} onChange={(x) => ctl.chooseMaterial(x as MaterialType)}
        options={ctl.materials.filter((m) => !m.disabled).map((m) => ({ value: m.value, label: (f as Field & { kind: "enum" }).options.find((o) => o.value === m.value)?.label ?? m.value }))} />
    : f.kind === "bool"
      ? <Switch id={id} label={f.label} testId={`set-${f.id}`} checked={Boolean(v)} disabled={!active} onChange={(x) => ctl.setField(f.id, x as never)} />
      : f.kind === "enum"
        ? <Select id={id} label={f.label} className="w-[148px]" testId={`set-${f.id}`} value={String(v)} disabled={!active} onChange={(x) => ctl.setField(f.id, x as never)} options={ctl.optionsFor(f)} />
        : <NumField id={id} label={f.label} testId={`set-${f.id}`} value={Number(v)} field={f} disabled={!active || !!f.fromSpool} onCommit={(n) => ctl.setField(f.id, n as never)} width="w-[112px]" />;
  return (
    <div className={cn("border-b border-line/60 py-2 last:border-b-0", !active && "opacity-55")} data-testid={`row-${f.id}`}>
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="min-w-0 flex-1 text-[12.5px] text-ink"><Hl text={f.label} q={q} /></label>
        <ExplainButton setting={f.id} />
        {control}
        <ModMark on={ctl.modified(f.id)} onReset={() => ctl.resetField(f.id)} what={f.label} preset={shown(ctl.base[f.id])} testId={`mod-${f.id}`} />
      </div>
      {(f.description || !active || f.fromSpool) && (
        <p className="mt-0.5 pr-8 text-[11px] text-muted">{!active && f.inactiveReason ? f.inactiveReason : f.fromSpool ? `${f.description} Read-only here.` : <Hl text={f.description} q={q} />}</p>
      )}
      {profileNote && <p className="mt-0.5 text-[11px] text-ink-2" data-testid={`profile-note-${f.id}`}>{profileNote}</p>}
      {issues.map((i) => <p key={i.code + i.message} className={cn("mt-0.5 text-[11.5px]", i.severity === "error" ? "text-danger" : "text-warn")} data-testid={`issue-${f.id}`}>{i.message}</p>)}
    </div>
  );
}

function SavedSettings({ saved }: { saved: NonNullable<SettingsCtl["saved"]> }) {
  const [name, setName] = useState("");
  return (
    <section aria-label="Saved settings" className="border-t border-line" data-testid="saved-settings">
      <div className="sticky top-0 z-10 flex h-9 items-center border-b border-line bg-surface/95 px-4 backdrop-blur">
        <h3 className="text-[12px] font-medium text-ink-2">Saved settings</h3>
      </div>
      <div className="px-4 py-3">
        <div className="flex items-center gap-1.5">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name these settings" maxLength={60} className="h-7 min-w-0 flex-1 rounded-md border border-line bg-surface px-2 text-[12.5px]" aria-label="Name for these settings" />
          <button type="button" disabled={!name.trim()} className="h-7 rounded-md border border-line bg-surface px-2.5 text-[12px] font-medium hover:bg-surface-2 disabled:opacity-40" data-testid="preset-save"
            onClick={() => {
              saved.save(name.trim());
              setName("");
            }}>Save</button>
        </div>
        {saved.list.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1" data-testid="preset-list">
            {saved.list.map((p) => (
              <li key={p.name} className="flex items-center gap-2 text-[12.5px]">
                <button type="button" className="min-w-0 flex-1 truncate text-left underline-offset-4 hover:underline" onClick={() => saved.apply(p.name)}>{p.name}</button>
                <span className="text-[11px] text-faint">{p.quality}</span>
                <button type="button" className="text-[11.5px] text-muted underline underline-offset-4" onClick={() => saved.remove(p.name)}>Delete</button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-[11px] text-muted">Saved in this browser only. They never include your models.</p>
      </div>
    </section>
  );
}
