"use client";

/**
 * Printer selector for the public slicer (docs/PRINTER_REGISTRY.md). Desktop: manufacturers on
 * the left, printers on the right; phones: one list with the manufacturer as a filter. Search and
 * filters run locally over the catalog index; nothing is sent anywhere.
 */
import { createPortal } from "react-dom";
import { AlertTriangle, Check, Clock, FlaskConical, Loader2, Search, Star, X } from "lucide-react";
import { useMemo, useRef, useState, useEffect } from "react";
import { cn } from "@/components/ui/cn";
import type { CatalogEntry, CatalogIndex } from "@/lib/printers/registry/types";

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

export function PrinterSelector({ open, onClose, index, error, selected, recent, onChoose }: {
  open: boolean;
  onClose: () => void;
  index: CatalogIndex | null;
  error: string | null;
  selected: string | null;
  recent: string[];
  onChoose: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const [vendor, setVendor] = useState<string | null>(null);
  const [popular, setPopular] = useState(false);
  const [onlyRecent, setOnlyRecent] = useState(false);
  const [nozzle, setNozzle] = useState<string>("any");
  const [size, setSize] = useState(0);
  const [firmware, setFirmware] = useState<keyof typeof FIRMWARE>("any");
  const [status, setStatus] = useState<Status>("available");
  const filtered = vendor !== null || popular || onlyRecent || nozzle !== "any" || size !== 0 || firmware !== "any";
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
  const rows = useMemo(() => base.filter((e) => !vendor || e.vendor === vendor), [base, vendor]);
  const recentRows = useMemo(() => (index && !q && !vendor && !onlyRecent ? recent.map((id) => index.entries.find((e) => e.id === id)).filter((e): e is CatalogEntry => !!e && e.status !== "unsupported") : []), [index, recent, q, vendor, onlyRecent]);

  if (!open) return null;
  const choose = (e: CatalogEntry) => {
    if (e.status === "unsupported") return;
    onChoose(e.id);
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
            <p className="truncate text-[11.5px] text-muted">{c ? `${c.experimentalVariants} printer + nozzle combinations from ${c.experimentalModels} models can slice here (experimental). Profiles from OrcaSlicer ${index!.upstream.tag}.` : "Loading the printer list…"}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Close printer selector" data-testid="printer-selector-close"><X size={18} /></button>
        </div>

        <div className="flex flex-col gap-2 border-b border-line px-4 py-2.5">
          <label className="flex items-center gap-2 rounded-lg border border-line bg-sunken px-2.5 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
            <Search size={14} className="text-muted" aria-hidden />
            <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search printers, e.g. “K1 Max” or “Prusa MK4”" className="h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none ring-on-wrapper" aria-label="Search printers" data-testid="printer-search" />
            {q && <button type="button" onClick={() => setQ("")} className="text-muted" aria-label="Clear search"><X size={14} /></button>}
          </label>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="Printer filters">
            <Chip on={popular} onClick={() => setPopular((x) => !x)} testid="filter-popular"><Star size={12} /> Popular</Chip>
            <Chip on={onlyRecent} onClick={() => setOnlyRecent((x) => !x)} disabled={!recent.length} testid="filter-recent"><Clock size={12} /> Recent</Chip>
            <select value={vendor ?? ""} onChange={(e) => setVendor(e.target.value || null)} className="h-7 shrink-0 rounded-full border border-line bg-surface px-2 text-[12px] sm:hidden" aria-label="Manufacturer" data-testid="filter-vendor-mobile">
              <option value="">All manufacturers</option>
              {vendors.map((x) => <option key={x.v} value={x.v}>{x.v} ({x.n})</option>)}
            </select>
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
        </div>

        <div className="flex min-h-0 flex-1">
          <nav className="hidden w-52 shrink-0 overflow-y-auto border-r border-line py-1.5 sm:block" aria-label="Manufacturers" data-testid="vendor-list">
            <VendorButton on={!vendor} onClick={() => setVendor(null)} n={base.length}>All manufacturers</VendorButton>
            {vendors.map((x) => <VendorButton key={x.v} on={vendor === x.v} onClick={() => setVendor(x.v)} n={x.n}>{x.v}</VendorButton>)}
          </nav>
          <div className="min-w-0 flex-1 overflow-y-auto" data-testid="printer-list">
            {error ? <p className="flex gap-1.5 p-4 text-danger" role="alert"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{error}</p>
              : !index ? <p className="flex items-center gap-2 p-4 text-muted"><Loader2 size={14} className="animate-spin" /> Loading the printer list…</p>
              : <>
                {recentRows.length > 0 && <>
                  <h3 className="px-4 pt-3 pb-1 font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Recently used</h3>
                  {recentRows.map((e) => <Row key={`r-${e.id}`} e={e} selected={selected === e.id} onChoose={choose} />)}
                  <h3 className="px-4 pt-3 pb-1 font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">{vendor ?? "All printers"}</h3>
                </>}
                {rows.slice(0, MAX_ROWS).map((e) => <Row key={e.id} e={e} selected={selected === e.id} onChoose={choose} />)}
                {rows.length > MAX_ROWS && <p className="px-4 py-3 text-muted">{rows.length - MAX_ROWS} more — search or filter to narrow the list.</p>}
                {rows.length === 0 && (
                  <div className="px-4 py-6 text-muted" data-testid="printer-none">
                    <p>No printer matches{filtered ? " these filters" : ""}. {status === "available" ? "Try “Include unsupported” to see printers that can't slice here yet, and why." : ""}</p>
                    {filtered && <button type="button" onClick={clearFilters} className="mt-2 rounded-full border border-line px-3 py-1 text-[12px] text-ink hover:bg-surface" data-testid="clear-filters">Clear filters</button>}
                  </div>
                )}
              </>}
          </div>
        </div>
        <p className="border-t border-line px-4 py-2 text-[11px] text-faint">Experimental: every listed printer passed Spoolroom&apos;s automatic test slices and safety checks, but none has been test-printed. Your choice is remembered in this browser only.</p>
      </div>
    </div>,
    document.body,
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

function Row({ e, selected, onChoose }: { e: CatalogEntry; selected: boolean; onChoose: (e: CatalogEntry) => void }) {
  const off = e.status === "unsupported";
  return (
    <button type="button" onClick={() => onChoose(e)} disabled={off} aria-current={selected ? "true" : undefined} data-testid="printer-row" data-printer={e.id} data-status={e.status}
      className={cn("flex w-full items-start gap-3 border-b border-line/60 px-4 py-2.5 text-left", off ? "cursor-not-allowed" : "hover:bg-surface-2", selected && "bg-surface-2")}>
      <div className="min-w-0 flex-1">
        <p className={cn("flex items-center gap-1.5 font-medium", off && "text-muted")}>
          <span className="truncate">{e.displayName}</span>
          {selected && <Check size={13} className="shrink-0 text-accent" aria-label="Selected" />}
        </p>
        <p className="num mt-0.5 text-[11.5px] text-muted">{e.vendor} · {e.nozzle} mm nozzle · {e.volume[0]} × {e.volume[1]} × {e.volume[2]} mm · {e.firmware === "klipper" ? "Klipper" : e.firmware === "other" ? "Other firmware" : "Marlin"}</p>
        {off ? <p className="mt-0.5 text-[11.5px] text-faint">{e.reasons[0] ?? "Not supported."}</p>
          : <p className="mt-0.5 text-[11.5px] text-faint">{e.materials.join(" · ")}</p>}
      </div>
      {off
        ? <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[10.5px] text-muted">Unsupported</span>
        : <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-warn/50 px-2 py-0.5 text-[10.5px] font-medium text-warn"><FlaskConical size={10} /> Experimental</span>}
    </button>
  );
}
