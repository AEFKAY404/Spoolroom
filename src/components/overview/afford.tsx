"use client";

import { Check, X } from "lucide-react";
import { useState } from "react";
import { UnitInput } from "@/components/ui/field";
import { grams } from "@/lib/format";

/** "Can I afford my next print?" — instant answer against the current available quota. */
export function AffordCheck({ availableMg }: { availableMg: number }) {
  const [value, setValue] = useState("");
  const g = Number(value.replace(",", "."));
  const mg = Number.isFinite(g) && g > 0 ? Math.round(g * 1000) : null;
  const after = mg === null ? null : availableMg - mg;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <label htmlFor="afford" className="label shrink-0 sm:w-28">Next print</label>
      <UnitInput id="afford" unit="g" placeholder="42.6" value={value} onChange={(e) => setValue(e.target.value)} className="sm:w-36" aria-describedby="afford-result" />
      <p id="afford-result" aria-live="polite" className="flex min-h-6 items-center gap-1.5 text-sm">
        {after === null ? (
          <span className="text-muted">Type a weight to check.</span>
        ) : after >= 0 ? (
          <>
            <Check size={16} className="text-ok" aria-hidden />
            <span><span className="num font-medium">{grams(after)}</span> <span className="text-muted">left afterwards</span></span>
          </>
        ) : (
          <>
            <X size={16} className="text-danger" aria-hidden />
            <span><span className="num font-medium text-danger">{grams(-after)}</span> <span className="text-muted">short</span></span>
          </>
        )}
      </p>
    </div>
  );
}
