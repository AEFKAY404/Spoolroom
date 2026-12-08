"use client";

/**
 * Printer selector for the public slicer (docs/PRINTER_REGISTRY.md). Desktop: manufacturers on
 * the left, printers on the right; phones: one list with the manufacturer as a filter. Search and
 * filters run locally over the catalog index; nothing is sent anywhere.
 */
import { createPortal } from "react-dom";
import { portalTarget } from "../ui/portal";
import { AlertTriangle, Check, Clock, Copy, Download, FileUp, Loader2, Pencil, Plus, Search, SlidersHorizontal, Star, Trash2, X } from "lucide-react";
import { useMemo, useRef, useState, useEffect } from "react";
import { cn } from "@/components/ui/cn";
import type { CatalogEntry, CatalogIndex } from "@/lib/printers/registry/types";
import { profileAsCatalog, USER_PREFIX, type UserProfile } from "@/lib/printers/user/profile";
import type { UserPrinter } from "./catalog-printer";
import { downloadProfile, duplicateProfile, ImportDialog, ProfileEditor } from "./custom-printer";

/** Custom and imported printers on this device. */
export interface CustomPrinters {
  users: UserPrinter[];
  save: (p: UserProfile) => void;
  remove: (id: string) => void;
  storageError: boolean;
}

type Status = "available" | "all";
const NOZZLES = ["any", "0.2", "0.4", "0.6", "0.8"] as const;
const SIZES = [
  { v: 0, label: "Any size" },
  { v: 200, label: "≥ 200 mm" },
  { v: 250, label: "≥ 250 mm" },
  { v: 300, label: "≥ 300 mm" },
  { v: 350, label: "≥ 350 mm" },
];
const FIRMWARE = { any: "Any firmware", klipper: "Klipper", marlin: "Marlin" } as const;
const MAX_ROWS = 250;

export function filterEntries(entries: CatalogEntry[], f: { q: string; vendor: string | null; popular: boolean; recent: string[] | null; nozzle: string; size: number; firmware: keyof typeof FIRMWARE; status: Status }) {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (f.status === "available" && e.status === "unsupported") return false;
    if (f.vendor && e.vendor !== f.vendor) return false;
    if (f.popular && !e.popular) return false;
    if (f.recent && !f.recent.includes(e.id)) return false;
    if (f.nozzle !== "any" && Math.abs(e.nozzle - Number(f.nozzle)) > 0.001) return false;
    if (f.size && Math.min(e.volume[0], e.volume[1]) < f.size) return false;
    if (f.firmware === "klipper" && e.firmware !== "klipper") return false;
    if (f.firmware === "marlin" && e.firmware !== "marlin" && e.firmware !== "marlin2") return false;
    if (words.length) {
      const hay = `${e.vendor} ${e.name} ${e.displayName} ${e.model}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

/** One printer model (same name, plate and firmware) with its nozzle variants. */
export interface PrinterGroup { key: string; vendor: string; name: string; volume: [number, number, number]; firmware: CatalogEntry["firmware"]; variants: CatalogEntry[] }

export function groupEntries(entries: CatalogEntry[]): PrinterGroup[] {
  const m = new Map<string, PrinterGroup>();
  for (const e of entries) {
    const key = `${e.vendor}|${e.displayName}|${e.volume.join("x")}|${e.firmware}`;
    let g = m.get(key);
    if (!g) m.set(key, (g = { key, vendor: e.vendor, name: e.displayName, volume: e.volume, firmware: e.firmware, variants: [] }));
    g.variants.push(e);
  }
  for (const g of m.values()) g.variants.sort((a, b) => a.nozzle - b.nozzle);
  return [...m.values()];
}

const firmwareLabel = (f: CatalogEntry["firmware"]) => (f === "klipper" ? "Klipper" : f === "other" ? "Other firmware" : "Marlin");

export function PrinterSelector({ open, onClose, index: merged, error, selected, recent, onChoose, custom }: {
  open: boolean;
  onClose: () => void;
  index: CatalogIndex | null;
  error: string | null;
  selected: string | null;
  recent: string[];
  onChoose: (id: string, known?: CatalogEntry) => void;
  custom?: CustomPrinters;
}) {
  // The catalog lists show catalog printers; custom ones have their own section.
  const index = useMemo(() => (merged ? { ...merged, entries: merged.entries.filter((e) => !e.id.startsWith(USER_PREFIX)) } : null), [merged]);
  const [editing, setEditing] = useState<UserProfile | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [vendor, setVendor] = useState<string | null>(null);
  const [popular, setPopular] = useState(false);
  const [onlyRecent, setOnlyRecent] = useState(false);
  const [nozzle, setNozzle] = useState<string>("any");
  const [size, setSize] = useState(0);
  const [firmware, setFirmware] = useState<keyof typeof FIRMWARE>("any");
  const [status, setStatus] = useState<Status>("available");
  const filtered = vendor !== null || popular || onlyRecent || nozzle !== "any" || size !== 0 || firmware !== "any";
  const activeFilters = [popular, onlyRecent, nozzle !== "any", size !== 0, firmware !== "any", status !== "available"].filter(Boolean).length;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const clearFilters = () => {
    setVendor(null);
    setPopular(false);
    setOnlyRecent(false);
    setNozzle("any");
    setSize(0);
    setFirmware("any");
  };
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  const base = useMemo(() => (index ? filterEntries(index.entries, { q, vendor: null, popular, recent: onlyRecent ? recent : null, nozzle, size, firmware, status }) : []), [index, q, popular, onlyRecent, recent, nozzle, size, firmware, status]);
  const vendors = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of base) m.set(e.vendor, (m.get(e.vendor) ?? 0) + 1);
    return (index?.vendors ?? []).map((v) => ({ v, n: m.get(v) ?? 0 })).filter((x) => x.n > 0 || x.v === vendor);
  }, [base, index, vendor]);
  const rows = useMemo(() => groupEntries(base.filter((e) => !vendor || e.vendor === vendor)), [base, vendor]);
  // Recently used models first (all their nozzles), most recent first.
  const recentRows = useMemo(() => {
    if (!index || q || vendor || onlyRecent) return [];
    const ids = recent.filter((id) => merged!.entries.some((e) => e.id === id && e.status !== "unsupported"));
    const all = groupEntries(merged!.entries.filter((e) => status === "all" || e.status !== "unsupported"));
    const out: PrinterGroup[] = [];
    for (const id of ids) {
      const g = all.find((x) => x.variants.some((v) => v.id === id));
      if (g && !out.includes(g)) out.push(g);
    }
    return out;
  }, [index, merged, recent, q, vendor, onlyRecent, status]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const mine = (custom?.users ?? []).filter((u) => !vendor && words.every((w) => `${u.entry.vendor} ${u.entry.name}`.toLowerCase().includes(w)));

  if (!open) return null;
  /** Selects a just-saved profile (when it passes its checks). */
  const selectSaved = (p: UserProfile) => {
    const c = profileAsCatalog(p);
    if (!c || c.entry.status === "unsupported") return;
    onChoose(c.entry.id, c.entry);
    onClose();
  };
  const choose = (e: CatalogEntry) => {
    if (e.status === "unsupported") return;
    onChoose(e.id, e);
    onClose();
  };
  const c = index?.counts;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="printer-selector-title" data-testid="printer-selector"
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex h-full w-full flex-col overflow-hidden border-line bg-surface text-[12.5px] shadow-[var(--shadow)] sm:h-[min(44rem,92vh)] sm:max-w-4xl sm:rounded-2xl sm:border">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 id="printer-selector-title" className="text-[15px] font-semibold">Choose your printer</h2>
            <p className="truncate text-[11.5px] text-muted">{c ? `${c.experimentalModels} models · ${c.experimentalVariants} printer + nozzle combinations can slice here. All are experimental. Profiles from OrcaSlicer ${index!.upstream.tag}.` : "Loading the printer list…"}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Close printer selector" data-testid="printer-selector-close"><X size={18} /></button>
        </div>

        <div className="flex flex-col gap-2 border-b border-line px-4 py-2.5">
          <label className="flex items-center gap-2 rounded-lg border border-line bg-sunken px-2.5 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
            <Search size={14} className="text-muted" aria-hidden />
            <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search printers, e.g. “K1 Max” or “Prusa MK4”" className="h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none ring-on-wrapper" aria-label="Search printers" data-testid="printer-search" />
            {q && <button type="button" onClick={() => setQ("")} className="text-muted" aria-label="Clear search"><X size={14} /></button>}
          </label>
          <div className="flex items-center gap-1.5">
            <select value={vendor ?? ""} onChange={(e) => setVendor(e.target.value || null)} className="h-7 min-w-0 shrink rounded-full border border-line bg-surface px-2 text-[12px] sm:hidden" aria-label="Manufacturer" data-testid="filter-vendor-mobile">
              <option value="">All manufacturers</option>
              {vendors.map((x) => <option key={x.v} value={x.v}>{x.v} ({x.n})</option>)}
            </select>
            <button type="button" onClick={() => setFiltersOpen((x) => !x)} aria-expanded={filtersOpen} data-testid="printer-filters"
              className={cn("inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium", activeFilters ? "border-ink-2 text-ink" : "border-line text-ink-2 hover:bg-surface-2")}>
              <SlidersHorizontal size={12} aria-hidden /> Filters{activeFilters > 0 && <span className="num rounded-full bg-ink px-1.5 text-[10.5px] text-bg" data-testid="filter-count">{activeFilters}</span>}
            </button>
            {filtered && <button type="button" onClick={clearFilters} className="shrink-0 text-[12px] text-muted underline-offset-4 hover:text-ink hover:underline" data-testid="clear-filters">Clear</button>}
            <span className="num ml-auto shrink-0 text-[11.5px] text-muted">{rows.length} {rows.length === 1 ? "model" : "models"}</span>
          </div>
          {filtersOpen && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Printer filters" data-testid="filter-panel">
            <Chip on={popular} onClick={() => setPopular((x) => !x)} testid="filter-popular"><Star size={12} /> Popular</Chip>
            <Chip on={onlyRecent} onClick={() => setOnlyRecent((x) => !x)} disabled={!recent.length} testid="filter-recent"><Clock size={12} /> Recent</Chip>
            <select value={nozzle} onChange={(e) => setNozzle(e.target.value)} className="h-7 shrink-0 rounded-full border border-line bg-surface px-2 text-[12px]" aria-label="Nozzle" data-testid="filter-nozzle">
              {NOZZLES.map((n) => <option key={n} value={n}>{n === "any" ? "Any nozzle" : `${n} mm nozzle`}</option>)}
            </select>
            <select value={size} onChange={(e) => setSize(Number(e.target.value))} className="h-7 shrink-0 rounded-full border border-line bg-surface px-2 text-[12px]" aria-label="Build volume" data-testid="filter-size">
              {SIZES.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
            </select>
            <select value={firmware} onChange={(e) => setFirmware(e.target.value as keyof typeof FIRMWARE)} className="h-7 shrink-0 rounded-full border border-line bg-surface px-2 text-[12px]" aria-label="Firmware" data-testid="filter-firmware">
              {Object.entries(FIRMWARE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value as Status)} className="h-7 shrink-0 rounded-full border border-line bg-surface px-2 text-[12px]" aria-label="Compatibility" data-testid="filter-status">
              <option value="available">Can slice</option>
              <option value="all">Include unsupported</option>
            </select>
            </div>
          )}
        </div>

        <div className="flex min-h-0 flex-1">
          <nav className="hidden w-52 shrink-0 overflow-y-auto border-r border-line py-1.5 sm:block" aria-label="Manufacturers" data-testid="vendor-list">
            <VendorButton on={!vendor} onClick={() => setVendor(null)} n={base.length}>All manufacturers</VendorButton>
            {vendors.map((x) => <VendorButton key={x.v} on={vendor === x.v} onClick={() => setVendor(x.v)} n={x.n}>{x.v}</VendorButton>)}
          </nav>
          <div className="min-w-0 flex-1 overflow-y-auto" data-testid="printer-list">
            {error ? <p className="flex gap-1.5 p-4 text-danger" role="alert"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{error}</p>
              : <>
                {custom && (mine.length > 0 || (!q && !vendor)) && (
                  <section data-testid="custom-printers" aria-label="Your printers">
                    <div className="flex flex-wrap items-center gap-1.5 px-4 pt-3 pb-1">
                      <h3 className="mr-auto text-[12px] font-medium text-muted">Your printers</h3>
                      <button type="button" onClick={() => setEditing("new")} className="inline-flex h-7 items-center gap-1 rounded-full border border-line px-2.5 text-[12px] font-medium text-ink-2 hover:bg-surface-2" data-testid="custom-new"><Plus size={12} /> New custom printer</button>
                      <button type="button" onClick={() => setImporting(true)} className="inline-flex h-7 items-center gap-1 rounded-full border border-line px-2.5 text-[12px] font-medium text-ink-2 hover:bg-surface-2" data-testid="custom-import"><FileUp size={12} /> Import profile</button>
                    </div>
                    {custom.storageError && <p className="px-4 pb-1 text-[11.5px] text-danger" role="alert">This browser didn&apos;t save your printers (storage is full or blocked). Export them to keep a copy.</p>}
                    {mine.length === 0 && <p className="px-4 pb-2 text-[11.5px] text-muted">Printer not listed? Create one from a similar printer, or import your OrcaSlicer presets. Saved in this browser only.</p>}
                    {mine.map((u) => {
                      const ok = u.entry.status !== "unsupported";
                      const cur = u.entry.id === selected;
                      const f = u.check.facts;
                      return (
                        <div key={u.profile.id} data-testid="custom-row" data-status={u.entry.status} className={cn("flex items-start gap-3 border-b border-line/60 px-4 py-2.5", cur && "bg-surface-2")}>
                          <div className="min-w-0 flex-1">
                            <p className="flex items-center gap-1.5 font-medium"><span className="truncate">{u.profile.name}</span>{cur && <Check size={13} className="shrink-0 text-accent" aria-label="Selected" />}
                              <span className="shrink-0 rounded-full border border-line px-1.5 text-[10.5px] font-normal text-muted">{u.profile.source.kind === "imported" ? "Imported" : "Custom"}</span></p>
                            <p className="mt-0.5 text-[11.5px] text-muted">{u.entry.vendor}{f ? <> · <span className="num">{u.entry.volume.join(" × ")} mm</span> · {f.nozzle} mm nozzle · {firmwareLabel(f.firmware)}</> : null}</p>
                            {ok ? <p className="mt-0.5 text-[11.5px] text-muted">{u.entry.materials.join(" · ")}</p>
                              : <p className="mt-0.5 text-[11.5px] text-danger">{u.check.errors[0] ?? "Needs attention."}</p>}
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                            {confirmDelete === u.profile.id ? <>
                              <button type="button" className="h-7 rounded-md bg-danger px-2 text-[12px] font-medium text-white" onClick={() => { custom.remove(u.profile.id); setConfirmDelete(null); }} data-testid="custom-delete-confirm">Delete</button>
                              <button type="button" className="h-7 rounded-md px-2 text-[12px] text-muted" onClick={() => setConfirmDelete(null)}>Keep</button>
                            </> : <>
                              <IconButton label={`Edit ${u.profile.name}`} onClick={() => setEditing(u.profile)} testid="custom-edit"><Pencil size={13} /></IconButton>
                              <IconButton label={`Duplicate ${u.profile.name}`} onClick={() => custom.save(duplicateProfile(u.profile))} testid="custom-duplicate"><Copy size={13} /></IconButton>
                              <IconButton label={`Export ${u.profile.name}`} onClick={() => downloadProfile(u.profile)} testid="custom-export"><Download size={13} /></IconButton>
                              <IconButton label={`Delete ${u.profile.name}`} onClick={() => setConfirmDelete(u.profile.id)} testid="custom-delete"><Trash2 size={13} /></IconButton>
                              <button type="button" disabled={!ok} onClick={() => choose(u.entry)} data-printer={u.entry.id} aria-current={cur ? "true" : undefined}
                                className={cn("ml-1 h-7 rounded-md border px-2 text-[12px] font-medium", !ok ? "cursor-not-allowed border-line text-faint" : cur ? "border-accent bg-accent/10" : "border-line text-ink-2 hover:bg-surface-2")} data-testid="custom-choose">Choose</button>
                            </>}
                          </div>
                        </div>
                      );
                    })}
                  </section>
                )}
                {!index ? <p className="flex items-center gap-2 p-4 text-muted"><Loader2 size={14} className="animate-spin" /> Loading the printer list…</p>
              : <>
                {recentRows.length > 0 && <>
                  <h3 className="px-4 pt-3 pb-1 text-[12px] font-medium text-muted">Recently used</h3>
                  {recentRows.map((g) => <GroupRow key={`r-${g.key}`} g={g} selected={selected} onChoose={choose} />)}
                  <h3 className="px-4 pt-3 pb-1 text-[12px] font-medium text-muted">{vendor ?? "All printers"}</h3>
                </>}
                {rows.slice(0, MAX_ROWS).map((g) => <GroupRow key={g.key} g={g} selected={selected} onChoose={choose} />)}
                {rows.length > MAX_ROWS && <p className="px-4 py-3 text-muted">{rows.length - MAX_ROWS} more models — search or filter to narrow the list.</p>}
                {rows.length === 0 && (
                  <div className="px-4 py-6 text-muted" data-testid="printer-none">
                    <p>No printer matches{filtered ? " these filters" : ""}. {status === "available" ? "Try “Include unsupported” to see printers that can't slice here yet, and why." : ""}{custom ? " Or create a custom printer above." : ""}</p>
                  </div>
                )}
              </>}
              </>}
          </div>
        </div>
        <p className="border-t border-line px-4 py-2 text-[11px] text-muted">Every listed printer passed Spoolroom&apos;s automatic test slices and safety checks, but none has been test-printed. Your choice is remembered in this browser only.</p>
      </div>
      {custom && editing && <ProfileEditor index={index} initial={editing === "new" ? null : editing} onClose={() => setEditing(null)}
        onSave={(p, isNew) => { custom.save(p); setEditing(null); if (isNew) selectSaved(p); }} />}
      {custom && importing && <ImportDialog onClose={() => setImporting(false)}
        onSave={(p, use) => { custom.save(p); setImporting(false); if (use) selectSaved(p); }} />}
    </div>,
    portalTarget(),
  );
}

function Chip({ on, onClick, disabled, testid, children }: { on: boolean; onClick: () => void; disabled?: boolean; testid: string; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} disabled={disabled} data-testid={testid}
      className={cn("inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[12px] font-medium disabled:opacity-40", on ? "border-ink bg-ink text-bg" : "border-line bg-surface text-ink-2 hover:bg-surface-2")}>{children}</button>
  );
}

function VendorButton({ on, onClick, n, children }: { on: boolean; onClick: () => void; n: number; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-current={on ? "true" : undefined}
      className={cn("flex w-full items-center justify-between gap-2 px-4 py-1.5 text-left text-[12.5px]", on ? "bg-surface-2 font-medium text-ink" : "text-ink-2 hover:bg-surface-2")}>
      <span className="truncate">{children}</span><span className="num shrink-0 text-[11px] text-faint">{n}</span>
    </button>
  );
}

function GroupRow({ g, selected, onChoose }: { g: PrinterGroup; selected: string | null; onChoose: (e: CatalogEntry) => void }) {
  const on = g.variants.some((v) => v.id === selected);
  const ok = g.variants.filter((v) => v.status !== "unsupported");
  const off = ok.length === 0;
  const single = g.variants.length === 1;
  const v0 = ok[0] ?? g.variants[0];
  return (
    <div data-testid="printer-row" data-group-status={off ? "unsupported" : "experimental"} className={cn("flex items-start gap-3 border-b border-line/60 px-4 py-2.5", on && "bg-surface-2")}>
      <div className="min-w-0 flex-1">
        <p className={cn("flex items-center gap-1.5 font-medium", off && "text-muted")}>
          <span className="truncate">{g.name}</span>
          {on && <Check size={13} className="shrink-0 text-accent" aria-label="Selected" />}
        </p>
        <p className="mt-0.5 text-[11.5px] text-muted">{g.vendor} · <span className="num">{g.volume[0]} × {g.volume[1]} × {g.volume[2]} mm</span> · {firmwareLabel(g.firmware)}</p>
        {off ? <p className="mt-0.5 text-[11.5px] text-muted">{v0.reasons[0] ?? "Not supported."}</p>
          : <p className="mt-0.5 text-[11.5px] text-muted">{v0.materials.join(" · ")}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 pt-0.5" role="group" aria-label={`${g.name} nozzles`}>
        {g.variants.map((v) => {
          const bad = v.status === "unsupported";
          const cur = v.id === selected;
          return (
            <button key={v.id} type="button" onClick={() => onChoose(v)} disabled={bad} data-printer={v.id} data-status={v.status} aria-current={cur ? "true" : undefined}
              aria-label={`${g.name}, ${v.nozzle} mm nozzle${bad ? " (unsupported)" : ""}`} title={bad ? (v.reasons[0] ?? "Not supported.") : `${v.nozzle} mm nozzle`}
              className={cn("num h-7 rounded-md border px-2 text-[12px] font-medium", bad ? "cursor-not-allowed border-line text-faint line-through" : cur ? "border-accent bg-accent/10 text-ink" : "border-line text-ink-2 hover:border-line-strong hover:bg-surface-2")}>
              {single && !bad ? `${v.nozzle} mm · Choose` : `${v.nozzle}`}
            </button>
          );
        })}
        {off && <span className="ml-1 rounded-full border border-line px-2 py-0.5 text-[10.5px] text-muted">Unsupported</span>}
      </div>
    </div>
  );
}

function IconButton({ label, onClick, testid, children }: { label: string; onClick: () => void; testid: string; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} aria-label={label} title={label} data-testid={testid} className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink">{children}</button>;
}
