"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";

export interface SearchItem { href: string; name: string; vendor: string; supported: boolean; nozzles: string }

/** Instant search over every model in the directory (runs in the page; nothing is sent). */
export function PrinterSearch({ items }: { items: SearchItem[] }) {
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = useMemo(() => (words.length ? items.filter((i) => words.every((w) => `${i.vendor} ${i.name}`.toLowerCase().includes(w))).slice(0, 30) : []), [items, words]);
  return (
    <div className="relative">
      <label className="flex h-12 items-center gap-3 rounded-full border border-line-strong bg-surface px-5 focus-within:border-accent">
        <Search size={17} className="text-muted" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find your printer, e.g. “Ender 3” or “Prusa MK4”" className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none" aria-label="Search printers" data-testid="directory-search" />
      </label>
      {words.length > 0 && (
        <ul className="mt-3 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface" data-testid="directory-results">
          {hits.length === 0 && <li className="px-5 py-4 text-[14px] text-muted">No printer matches. You can still add yours as a custom printer in Studio.</li>}
          {hits.map((h) => (
            <li key={h.href}>
              <Link href={h.href} className="flex items-center gap-3 px-5 py-3 text-[14.5px] hover:bg-surface-2">
                <span className="min-w-0 flex-1 truncate"><span className="text-muted">{h.vendor}</span> {h.name.replace(new RegExp(`^${h.vendor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`, "i"), "")}</span>
                <span className="num shrink-0 text-[12.5px] text-muted">{h.nozzles}</span>
                <span className={h.supported ? "shrink-0 rounded-full border border-line px-2 py-0.5 text-[11.5px] text-ink-2" : "shrink-0 rounded-full border border-line px-2 py-0.5 text-[11.5px] text-muted"}>{h.supported ? "Experimental" : "Not yet"}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
