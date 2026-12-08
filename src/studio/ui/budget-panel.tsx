"use client";

/**
 * Spoolroom Budget (v2.4) in Preview: where the filament goes (grams, shares, cost), how it fits
 * what's on hand, and the project's plates together. Prices, stock and budgets are typed by the
 * person and kept in this browser only. Estimates from the G-code: actual use differs, and
 * nothing here deducts filament or records a print.
 */
import { localGet, localSet } from "@/lib/local-store";
import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/components/ui/cn";
import { budgetParts, budgetResult, cleanInputs, CURRENCIES, DEFAULT_INPUTS, gramsOf, money, PART_COLOR, PART_LABEL, type BudgetInputs } from "@/lib/budget/budget";
import type { ToolpathSummary } from "@/lib/toolpath/types";
import type { MaterialUse } from "@/lib/slicing/multi-material";
import { MATERIAL_PRESETS } from "@/lib/slicing/settings/presets";
import type { MaterialType } from "@/lib/slicing/settings/schema";
import type { StudioSpool } from "./inspector";

const KEY = "spoolroom.budget.v1";
function load(): BudgetInputs {
  try {
    return cleanInputs(JSON.parse(localGet(KEY) ?? "null"));
  } catch {
    return DEFAULT_INPUTS;
  }
}

export interface PlateTotal { name: string; grams: number | null; current: boolean; active: boolean }

const g1 = (g: number) => (Math.abs(g) >= 100 ? `${Math.round(g)} g` : `${g.toFixed(1)} g`);

export function BudgetPanel({ summary, totalMm, diameterMm, density, spool, plates, colorUse, materials }: {
  summary: ToolpathSummary;
  /** Spoolroom's filament estimate for the file (mm); the parts are scaled to it. */
  totalMm: number | null;
  diameterMm: number;
  density: number;
  /** Household spool: its weight on hand is used (read-only). */
  spool: StudioSpool | null;
  plates: PlateTotal[];
  /** v2.7.1: filament per colour, parsed from this slice's G-code. */
  colorUse?: { segments: { color: string; label?: string; fromZ: number; lengthMm: number }[]; swaps: number; command: string };
  /** v2.7.2: the slice's materials and what each printed (parsed from its G-code). */
  materials?: { slots: { color: string; label?: string; material: string }[]; use: MaterialUse };
}) {
  const [inputs, setInputs] = useState<BudgetInputs>(DEFAULT_INPUTS);
  const [open, setOpen] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- per-viewer convenience read once from this browser
  useEffect(() => setInputs(load()), []);
  const set = (patch: Partial<BudgetInputs>) => setInputs((i) => {
    const n = { ...i, ...patch };
    try { localSet(KEY, JSON.stringify(n)); } catch { /* not remembered */ }
    return n;
  });
  const eff: BudgetInputs = spool ? { ...inputs, availableG: spool.availableMg / 1000 } : inputs;
  const { parts, totalMm: laid } = budgetParts(summary);
  if (laid <= 0) return <p className="text-[13px] text-muted">No extrusion to break down.</p>;
  const total = totalMm ?? summary.netMm;
  const gramsTotal = (total * Math.PI * (diameterMm / 2) ** 2 * density) / 1000;
  const r = budgetResult(gramsTotal, eff);
  const model = parts.filter((p) => p.id === "walls" || p.id === "infill" || p.id === "surfaces").reduce((a, p) => a + p.share, 0);
  const num = "num h-7 w-full min-w-0 rounded-md border border-line bg-sunken px-1.5 text-right text-[12px] outline-none focus:border-accent";
  const field = (label: string, v: number | null, k: keyof BudgetInputs, unit: string, disabled = false) => (
    <label className="flex flex-col gap-0.5 text-[11px] text-muted">{label}
      <span className="flex items-center gap-1"><input type="number" min={0} className={num} value={v ?? ""} disabled={disabled} placeholder="—" data-testid={`budget-${k}`}
        onChange={(e) => set({ [k]: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) } as Partial<BudgetInputs>)} /><span className="shrink-0">{unit}</span></span>
    </label>
  );
  const projectG = plates.reduce((a, p) => a + (p.grams ?? 0), 0);
  const project = plates.length > 1 ? budgetResult(projectG, eff) : null;
  return (
    <div className="flex flex-col gap-2.5" data-testid="budget">
      <div className="flex items-baseline justify-between">
        <span className="num text-[20px] font-medium" data-testid="budget-total">{g1(gramsTotal)}</span>
        <span className="text-[12px] text-muted">{r.cost !== null ? <span className="num text-ink" data-testid="budget-cost">{money(r.cost, eff.currency)}</span> : "add a price for cost"} · {Math.round(model * 100)}% in the model</span>
      </div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-sunken" role="img" aria-label="Filament by part">
        {parts.map((p) => <span key={p.id} style={{ width: `${p.share * 100}%`, background: PART_COLOR[p.id] }} title={`${PART_LABEL[p.id]} ${Math.round(p.share * 100)}%`} />)}
      </div>
      <dl>
        {parts.map((p) => (
          <div key={p.id} className="flex items-baseline justify-between gap-3 py-[2px] text-[12.5px]" data-testid={`budget-part-${p.id}`}>
            <dt className="flex items-center gap-2 text-muted"><span className="size-2 rounded-full" style={{ background: PART_COLOR[p.id] }} />{PART_LABEL[p.id]}</dt>
            <dd className="num">{g1(gramsTotal * p.share)} <span className="text-faint">{Math.round(p.share * 100)}%</span>{r.cost !== null && <span className="ml-1.5 text-muted">{money(r.cost * p.share, eff.currency)}</span>}</dd>
          </div>
        ))}
      </dl>

      {(r.remainingG !== null || r.budgetUse !== null) && (
        <div className="rounded-lg bg-surface-2 px-2.5 py-2 text-[12.5px]" data-testid="budget-fit">
          {r.remainingG !== null && (
            <p className="flex justify-between"><span className="text-muted">{spool ? `${spool.name} after this print` : "On hand after this print"}</span>
              <span className={cn("num", r.remainingG < 0 && "text-danger")} data-testid="budget-remaining">{g1(r.remainingG)}</span></p>
          )}
          {r.shortfallG !== null && r.shortfallG > 0 && <p className="mt-0.5 text-danger" data-testid="budget-shortfall">About {g1(r.shortfallG)} more filament needed{eff.reserveG ? ` to keep the ${g1(eff.reserveG)} reserve` : ""}.</p>}
          {r.budgetUse !== null && (
            <div className="mt-1.5">
              <p className="flex justify-between"><span className="text-muted">Budget</span><span className={cn("num", r.budgetUse > 1 && "text-danger")} data-testid="budget-use">{Math.round(r.budgetUse * 100)}% of {g1(eff.budgetG!)}</span></p>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken"><span className={cn("block h-full", r.budgetUse > 1 ? "bg-danger" : "bg-accent")} style={{ width: `${Math.min(100, r.budgetUse * 100)}%` }} /></div>
            </div>
          )}
        </div>
      )}

      {colorUse && colorUse.segments.length > 1 && (
        <div className="text-[12.5px]" data-testid="budget-colors">
          <p className="mb-1 font-medium text-ink-2">By colour</p>
          {colorUse.segments.map((s, i) => {
            const g = gramsOf(s.lengthMm, diameterMm, density);
            return (
              <div key={i} className="flex items-center justify-between gap-3 py-[2px]" data-testid="budget-color">
                <span className="flex min-w-0 items-center gap-1.5"><span className="size-3 shrink-0 rounded-[3px] ring-1 ring-black/10" style={{ background: s.color }} />
                  <span className="truncate">{s.label ?? (i === 0 ? "First filament" : `Filament ${i + 1}`)}</span>{i > 0 && <span className="num text-muted">from {s.fromZ.toFixed(2)} mm</span>}</span>
                <span className="num">{g1(g)}{eff.pricePerKg !== null ? ` · ${money((g / 1000) * eff.pricePerKg, eff.currency)}` : ""}</span>
              </div>
            );
          })}
          <p className="mt-1 text-[11.5px] leading-snug text-muted" data-testid="budget-swaps">
            {colorUse.swaps} manual swap{colorUse.swaps === 1 ? "" : "s"} ({colorUse.command}). Each colour needs its own spool with at least its share. Measured from the G-code, before the purge your printer does at each swap. Nothing is deducted from your spools.
          </p>
        </div>
      )}
      {materials && materials.slots.length > 0 && (() => {
        // Each material at its own type's typical density (the plate's for its first material).
        const dens = (i: number) => (i === 0 ? density : MATERIAL_PRESETS[materials.slots[i].material as MaterialType]?.density ?? density);
        const rows = materials.slots.map((sl, i) => {
          const u = materials.use.slots[i] ?? { modelMm: 0, supportMm: 0, towerMm: 0 };
          const g = (mm: number) => gramsOf(mm, diameterMm, dens(i));
          return { sl, model: g(u.modelMm), support: g(u.supportMm), tower: g(u.towerMm) };
        });
        const all = rows.reduce((a, r) => a + r.model + r.support + r.tower, 0);
        const waste = rows.reduce((a, r) => a + r.tower, 0);
        return (
          <div className="text-[12.5px]" data-testid="budget-materials">
            <p className="mb-1 font-medium text-ink-2">By material</p>
            {rows.map((r, i) => {
              const t = r.model + r.support + r.tower;
              return (
                <div key={i} className="py-[2px]" data-testid="budget-material">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-1.5"><span className="size-3 shrink-0 rounded-[3px] ring-1 ring-black/10" style={{ background: r.sl.color }} /><span className="truncate">{r.sl.label || `${i + 1} · ${r.sl.material}`}</span></span>
                    <span className="num">{g1(t)}{eff.pricePerKg !== null ? ` · ${money((t / 1000) * eff.pricePerKg, eff.currency)}` : ""}</span>
                  </div>
                  <p className="num pl-[18px] text-[11.5px] text-muted">model {g1(r.model)}{r.support > 0 ? ` · support ${g1(r.support)}` : ""} · purge {g1(r.tower)}</p>
                </div>
              );
            })}
            <p className="mt-1 flex justify-between border-t border-line pt-1"><span className="text-muted">Prime tower and purge</span>
              <span className={cn("num", all > 0 && waste / all > 0.3 && "text-warn")} data-testid="budget-purge">{g1(waste)} · {all > 0 ? Math.round((waste / all) * 100) : 0}%</span></p>
            <p className="mt-1 text-[11.5px] leading-snug text-muted" data-testid="budget-tool-changes">
              {materials.use.toolChanges} tool change{materials.use.toolChanges === 1 ? "" : "s"}. Each material needs its own spool with at least its share. Measured from the G-code; purge into infill or support counts as that part. Lab can compare purge settings on the real engine. Nothing is deducted from your spools.
            </p>
          </div>
        );
      })()}
      {plates.length > 1 && project && (
        <div className="text-[12.5px]" data-testid="budget-project">
          <p className="mb-1 font-medium text-ink-2">All plates</p>
          {plates.map((p) => (
            <p key={p.name} className="flex justify-between py-[1px]"><span className={cn("truncate", p.active ? "text-ink" : "text-muted")}>{p.name}</span>
              <span className="num text-muted">{p.grams === null ? "not sliced" : `${g1(p.grams)}${p.current ? "" : " (out of date)"}`}</span></p>
          ))}
          <p className="mt-1 flex justify-between border-t border-line pt-1"><span className="text-muted">Project</span>
            <span className="num" data-testid="budget-project-total">{g1(projectG)}{project.cost !== null ? ` · ${money(project.cost, eff.currency)}` : ""}</span></p>
          {project.shortfallG !== null && project.shortfallG > 0 && <p className="text-danger">About {g1(project.shortfallG)} more filament needed for every plate.</p>}
        </div>
      )}

      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex items-center gap-1 self-start text-[12px] text-muted hover:text-ink" data-testid="budget-edit">
        Price, stock and budget <ChevronDown size={12} className={cn("transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="grid grid-cols-2 gap-2" data-testid="budget-inputs">
          <label className="flex flex-col gap-0.5 text-[11px] text-muted">Currency
            <select className="h-7 rounded-md border border-line bg-sunken px-1 text-[12px] text-ink" value={inputs.currency} onChange={(e) => set({ currency: e.target.value })} data-testid="budget-currency">
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          {field("Price", inputs.pricePerKg, "pricePerKg", `${inputs.currency}/kg`)}
          {spool ? <p className="text-[11px] text-muted">On hand: <span className="num text-ink">{g1(spool.availableMg / 1000)}</span> from {spool.name}</p> : field("On hand", inputs.availableG, "availableG", "g")}
          {field("Keep in reserve", inputs.reserveG, "reserveG", "g")}
          {field("Budget", inputs.budgetG, "budgetG", "g")}
        </div>
      )}
      <p className="text-[11px] leading-snug text-muted">Estimated from the G-code{totalMm === null ? " toolpath" : ""}; real use differs (priming, failed prints, waste). Nothing is deducted or recorded here. Prices stay in this browser.</p>
    </div>
  );
}
