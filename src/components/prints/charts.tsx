import { grams } from "@/lib/format";

/** Horizontal ranked bars with direct labels (name + value). Text stays in text inks. */
export function BarList({ rows, unit = "g" }: { rows: { label: string; value: number; color: string; hint?: string }[]; unit?: "g" | "count" }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  if (rows.length === 0) return <p className="text-sm text-muted">No data yet.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.label} className="group">
          <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
            <span className="flex min-w-0 items-center gap-2 truncate"><span className="size-2 shrink-0 rounded-full" style={{ background: r.color }} />{r.label}</span>
            <span className="num shrink-0">{unit === "g" ? grams(r.value) : r.value}{r.hint && <span className="ml-1.5 text-[12px] text-muted">{r.hint}</span>}</span>
          </div>
          <div className="h-2 rounded-[3px] bg-sunken" title={`${r.label}: ${unit === "g" ? grams(r.value) : r.value}`}>
            <div className="h-full rounded-r-[4px] rounded-l-[2px] transition-[width] duration-700" style={{ width: `${(r.value / max) * 100}%`, background: r.color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Usage over time: single-series columns (consumed) with failed waste stacked on top in texture. */
export function UsageColumns({ buckets }: { buckets: { label: string; consumed: number; waste: number }[] }) {
  const max = Math.max(...buckets.map((b) => b.consumed + b.waste), 1);
  return (
    <div>
      <div className="flex h-40 items-end gap-[2px]" role="img" aria-label="Filament used per period">
        {buckets.map((b) => {
          const total = b.consumed + b.waste;
          return (
            <div key={b.label} className="group relative flex h-full flex-1 flex-col justify-end" tabIndex={0} aria-label={`${b.label}: ${grams(b.consumed)} printed, ${grams(b.waste)} failed`}>
              <div className="pointer-events-none absolute -top-1 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12px] whitespace-nowrap shadow-[var(--shadow)] group-hover:block group-focus:block">
                <p className="font-medium">{b.label}</p>
                <p className="num">{grams(b.consumed)} printed</p>
                {b.waste > 0 && <p className="num text-muted">{grams(b.waste)} failed</p>}
              </div>
              {b.waste > 0 && <div className="hatch rounded-t-[4px] text-danger" style={{ height: `${(b.waste / max) * 100}%` }} />}
              <div className={`bg-ink-2 ${b.waste > 0 ? "mt-[2px]" : "rounded-t-[4px]"} group-hover:bg-accent`} style={{ height: `${(b.consumed / max) * 100}%`, minHeight: total > 0 ? 2 : 0 }} />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between font-mono text-[10.5px] text-muted">
        <span>{buckets[0]?.label}</span>
        <span>{buckets[buckets.length - 1]?.label}</span>
      </div>
      <div className="mt-3 flex gap-4 text-[12px] text-muted">
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-ink-2" />Printed</span>
        <span className="flex items-center gap-1.5"><span className="hatch size-2 rounded-sm text-danger" />Failed / cancelled</span>
      </div>
    </div>
  );
}
