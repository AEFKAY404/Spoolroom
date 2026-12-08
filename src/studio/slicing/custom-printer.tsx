"use client";

/**
 * Custom and imported printers (docs/PRINTER_REGISTRY.md): the editor for a printer that isn't in
 * the catalog, and the OrcaSlicer import with its report. Everything stays in this browser.
 * Profiles are checked by the same rules as catalog printers and are always experimental.
 */
import { createPortal } from "react-dom";
import { portalTarget } from "../ui/portal";
import { AlertTriangle, Check, FileUp, Loader2, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { cn } from "@/components/ui/cn";
import type { CatalogIndex } from "@/lib/printers/registry/types";
import { importProfile, profileFromCatalog, type ImportReport } from "@/lib/printers/user/orca-import";
import { applyFields, checkProfile, fieldsOf, newId, USER_PREFIX, type MachineFields, type UserProfile } from "@/lib/printers/user/profile";
import { exportProfile } from "@/lib/printers/user/store";

export function Modal({ title, onClose, children, footer, testid }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode; testid: string }) {
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title} data-testid={testid}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="flex h-full w-full flex-col overflow-hidden border-line bg-surface text-[12.5px] shadow-[var(--shadow)] sm:h-auto sm:max-h-[92vh] sm:max-w-2xl sm:rounded-2xl sm:border">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{children}</div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-2.5">{footer}</div>
      </div>
    </div>,
    portalTarget(),
  );
}

const btn = "h-8 rounded-lg border border-line bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2 disabled:opacity-40";
const primary = "h-8 rounded-lg bg-ink px-3 text-[12.5px] font-medium text-bg disabled:opacity-40";
const input = "h-8 w-full min-w-0 rounded-lg border border-line bg-sunken px-2 text-[12.5px] outline-none focus:border-accent";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[11.5px] font-medium text-ink-2">{label}{hint && <span className="font-normal text-faint"> · {hint}</span>}</span>
      {children}
    </label>
  );
}

function NumberField({ label, hint, value, onChange, step = 1, testid }: { label: string; hint?: string; value: number; onChange: (v: number) => void; step?: number; testid?: string }) {
  // Text while typing ("0." is fine); follows the value when it changes from outside (a template).
  const [s, setS] = useState({ text: String(value), value });
  if (s.value !== value && Number(s.text) !== value) setS({ text: String(value), value });
  return (
    <Field label={label} hint={hint}>
      <input inputMode="decimal" className={cn(input, "num")} value={s.text} step={step} data-testid={testid}
        onChange={(e) => { const n0 = Number(e.target.value); setS({ text: e.target.value, value: Number.isFinite(n0) ? n0 : value }); const n = Number(e.target.value); if (e.target.value.trim() !== "" && Number.isFinite(n)) onChange(n); }} />
    </Field>
  );
}

export function CheckList({ errors, warnings }: { errors: string[]; warnings: string[] }) {
  if (!errors.length && !warnings.length) return <p className="flex items-center gap-1.5 text-[12px] text-ink-2" data-testid="profile-ok"><Check size={13} className="text-accent" /> Passes Spoolroom&apos;s checks. It stays experimental until you&apos;ve test-printed with it.</p>;
  return (
    <ul className="flex flex-col gap-1 text-[12px]" data-testid="profile-issues">
      {errors.map((e) => <li key={e} className="flex gap-1.5 text-danger"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{e}</li>)}
      {warnings.map((w) => <li key={w} className="flex gap-1.5 text-muted"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{w}</li>)}
    </ul>
  );
}

/** Create (from a catalog printer) or edit a custom printer. */
export function ProfileEditor({ index, initial, onClose, onSave }: {
  index: CatalogIndex | null;
  /** Editing an existing profile; null to create one. */
  initial: UserProfile | null;
  onClose: () => void;
  onSave: (p: UserProfile, isNew: boolean) => void;
}) {
  const catalog = useMemo(() => (index?.entries ?? []).filter((e) => !e.id.startsWith(USER_PREFIX) && e.status !== "unsupported" && e.detail), [index]);
  const [base, setBase] = useState<UserProfile | null>(initial);
  const [fields, setFields] = useState<MachineFields | null>(initial ? fieldsOf(initial) : null);
  const [name, setName] = useState(initial?.name ?? "");
  const [maker, setMaker] = useState(initial?.manufacturer ?? "");
  const [nozzleMax, setNozzleMax] = useState<number | "">(initial?.limits?.nozzleC ?? "");
  const [bedMax, setBedMax] = useState<number | "">(initial?.limits?.bedC ?? "");
  const [template, setTemplate] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const start = async (id: string) => {
    setTemplate(id);
    if (!id) return;
    setLoading(true);
    setErr(null);
    try {
      const p = await profileFromCatalog(id);
      setBase(initial ? { ...p, id: initial.id, rev: initial.rev, createdAt: initial.createdAt, name: initial.name, manufacturer: initial.manufacturer } : p);
      setFields(fieldsOf(p));
      if (!initial) setName((n) => n || p.name);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const draft = useMemo(() => {
    if (!base || !fields) return null;
    const limits = { ...(nozzleMax ? { nozzleC: nozzleMax } : {}), ...(bedMax ? { bedC: bedMax } : {}) };
    const p = applyFields(base, fieldsOf(base), fields);
    return { ...p, name: name.trim() || p.name, manufacturer: maker.trim(), ...(Object.keys(limits).length ? { limits } : { limits: undefined }) } as UserProfile;
  }, [base, fields, name, maker, nozzleMax, bedMax]);
  const check = useMemo(() => (draft ? checkProfile(draft) : null), [draft]);
  const set = <K extends keyof MachineFields>(k: K, v: MachineFields[K]) => setFields((f) => (f ? { ...f, [k]: v } : f));
  const fromName = initial?.source.from;
  const fromEntry = fromName ? catalog.find((e) => e.name === fromName) : undefined;

  return (
    <Modal title={initial ? `Edit ${initial.name}` : "New custom printer"} onClose={onClose} testid="profile-editor"
      footer={<>
        {check && check.errors.length > 0 && <span className="mr-auto text-[11.5px] text-danger">Fix the problems above to slice with it.</span>}
        <button type="button" className={btn} onClick={onClose}>Cancel</button>
        <button type="button" className={primary} disabled={!draft || !name.trim()} data-testid="profile-save" onClick={() => draft && onSave({ ...draft, name: name.trim() }, !initial)}>Save printer</button>
      </>}>
      <div className="flex flex-col gap-3">
        {!initial && (
          <Field label="Start from a similar printer" hint="its settings become yours to change">
            <select className={input} value={template} onChange={(e) => start(e.target.value)} data-testid="profile-template">
              <option value="">Choose a printer…</option>
              {catalog.map((e) => <option key={e.id} value={e.id}>{e.vendor} — {e.displayName} · {e.nozzle} mm</option>)}
            </select>
          </Field>
        )}
        {loading && <p className="flex items-center gap-2 text-muted"><Loader2 size={14} className="animate-spin" /> Loading its settings…</p>}
        {err && <p className="text-danger" role="alert">{err}</p>}
        {fields && <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Name"><input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-testid="profile-name" /></Field>
            <Field label="Manufacturer" hint="optional"><input className={input} value={maker} onChange={(e) => setMaker(e.target.value)} maxLength={80} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <NumberField label="Width" hint="X mm" value={fields.width} onChange={(v) => set("width", v)} testid="profile-width" />
            <NumberField label="Depth" hint="Y mm" value={fields.depth} onChange={(v) => set("depth", v)} />
            <NumberField label="Height" hint="Z mm" value={fields.height} onChange={(v) => set("height", v)} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <NumberField label="Nozzle" hint="mm" step={0.1} value={fields.nozzle} onChange={(v) => set("nozzle", v)} testid="profile-nozzle" />
            <Field label="Filament">
              <select className={input} value={fields.filamentDiameter >= 2.5 ? "2.85" : "1.75"} onChange={(e) => set("filamentDiameter", Number(e.target.value))}>
                <option value="1.75">1.75 mm</option><option value="2.85">2.85 mm</option>
              </select>
            </Field>
            <Field label="Firmware">
              <select className={input} value={fields.firmware} onChange={(e) => set("firmware", e.target.value as MachineFields["firmware"])}>
                <option value="marlin2">Marlin 2</option><option value="marlin">Marlin (legacy)</option><option value="klipper">Klipper</option>
              </select>
            </Field>
          </div>
          <details className="rounded-lg border border-line px-3 py-2" data-testid="profile-advanced">
            <summary className="cursor-pointer text-[12px] font-medium text-ink-2">Advanced: bed origin, limits, retraction, G-code</summary>
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-[11.5px] text-muted">Rectangular beds only. The origin is the printable area&apos;s front-left corner in the printer&apos;s coordinates (0, 0 on most printers; centre-origin beds aren&apos;t supported yet).</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <NumberField label="Origin X" hint="mm" value={fields.originX} onChange={(v) => set("originX", v)} />
                <NumberField label="Origin Y" hint="mm" value={fields.originY} onChange={(v) => set("originY", v)} />
                <NumberField label="Max speed" hint="mm/s" value={fields.maxSpeed} onChange={(v) => set("maxSpeed", v)} />
                <NumberField label="Max accel." hint="mm/s²" value={fields.maxAccel} onChange={(v) => set("maxAccel", v)} />
                <NumberField label="Retraction" hint="mm" step={0.1} value={fields.retractLength} onChange={(v) => set("retractLength", v)} />
                <NumberField label="Retract speed" hint="mm/s" value={fields.retractSpeed} onChange={(v) => set("retractSpeed", v)} />
                <Field label="Hot end max" hint="°C"><input inputMode="numeric" className={cn(input, "num")} value={nozzleMax} placeholder="300" onChange={(e) => setNozzleMax(e.target.value ? Number(e.target.value) || "" : "")} data-testid="profile-nozzle-max" /></Field>
                <Field label="Bed max" hint="°C"><input inputMode="numeric" className={cn(input, "num")} value={bedMax} placeholder="120" onChange={(e) => setBedMax(e.target.value ? Number(e.target.value) || "" : "")} /></Field>
              </div>
              <Field label="Start G-code"><textarea className={cn(input, "h-28 py-1.5 font-mono text-[11.5px]")} value={fields.startGcode} onChange={(e) => set("startGcode", e.target.value)} spellCheck={false} data-testid="profile-start-gcode" /></Field>
              <Field label="End G-code"><textarea className={cn(input, "h-20 py-1.5 font-mono text-[11.5px]")} value={fields.endGcode} onChange={(e) => set("endGcode", e.target.value)} spellCheck={false} /></Field>
              {initial && fromEntry && <button type="button" className={cn(btn, "self-start")} onClick={() => start(fromEntry.id)} data-testid="profile-restore">Restore {fromEntry.displayName} settings</button>}
            </div>
          </details>
          {check && <CheckList errors={check.errors} warnings={check.warnings} />}
        </>}
      </div>
    </Modal>
  );
}

function Section({ title, items, tone }: { title: string; items: string[]; tone?: "danger" }) {
  if (!items.length) return null;
  return (
    <div>
      <h3 className="text-[12px] font-medium text-ink-2">{title}</h3>
      <ul className={cn("mt-1 flex list-disc flex-col gap-0.5 pl-5 text-[12px]", tone === "danger" ? "text-danger" : "text-muted")}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  );
}

/** Import OrcaSlicer presets or a Spoolroom profile file, with a report before saving. */
export function ImportDialog({ onClose, onSave }: { onClose: () => void; onSave: (p: UserProfile, use: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const run = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      setReport(await importProfile(await Promise.all([...files].slice(0, 40).map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))));
    } catch (e) {
      setReport({ profile: null, usable: false, imported: [], missing: [], unsupported: [], issues: [(e as Error).message], warnings: [] });
    } finally {
      setBusy(false);
    }
  };
  const r = report;
  const canSave = !!r?.profile && !r.missing.length;
  return (
    <Modal title="Import a printer profile" onClose={onClose} testid="profile-import"
      footer={<>
        <button type="button" className={btn} onClick={onClose}>Cancel</button>
        {r && canSave && !r.usable && <button type="button" className={btn} onClick={() => onSave(r.profile!, false)} data-testid="import-save-fix">Save and fix later</button>}
        {r?.usable && <button type="button" className={primary} onClick={() => onSave(r.profile!, true)} data-testid="import-save">Save and use</button>}
      </>}>
      <div className="flex flex-col gap-3">
        <p className="text-muted">OrcaSlicer presets (machine, process and filament .json files, including your own) or bundles (.orca_printer, .orca_filament, .zip), or a profile exported from Spoolroom. Files are read here in your browser and never uploaded. Inherited settings come from OrcaSlicer 2.4.2&apos;s presets.</p>
        <input ref={inputRef} type="file" multiple accept=".json,.zip,.orca_printer,.orca_filament,application/json,application/zip" className="hidden" onChange={(e) => { void run(e.target.files); e.target.value = ""; }} data-testid="import-file-input" />
        <button type="button" className={cn(btn, "inline-flex items-center gap-1.5 self-start")} onClick={() => inputRef.current?.click()} disabled={busy}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <FileUp size={14} />} Choose files
        </button>
        {r && (
          <div className="flex flex-col gap-2.5 rounded-lg border border-line p-3" data-testid="import-report" data-usable={r.usable ? "yes" : "no"}>
            <p className={cn("font-medium", r.usable ? "text-ink" : "text-danger")}>{r.usable ? `“${r.profile!.name}” can slice here (experimental).` : r.profile ? `“${r.profile.name}” can't slice yet.` : "Nothing could be imported."}</p>
            <Section title="Imported" items={r.imported} />
            <Section title="Missing" items={r.missing} tone="danger" />
            <Section title="Problems" items={r.issues} tone="danger" />
            <Section title="Left out" items={r.unsupported} />
            <Section title="Notes" items={r.warnings} />
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Downloads a profile as a portable file (printer, print and material settings only). */
export function downloadProfile(p: UserProfile) {
  const url = URL.createObjectURL(new Blob([exportProfile(p)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${p.name.replace(/[^\w.-]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "printer"}.spoolroom-printer.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function duplicateProfile(p: UserProfile): UserProfile {
  const now = new Date().toISOString();
  return { ...p, id: newId(), rev: 0, name: `${p.name} (copy)`.slice(0, 120), source: { ...p.source, kind: "copy", from: p.name }, createdAt: now, updatedAt: now };
}
