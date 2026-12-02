"use client";

import { FileUp, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/components/ui/cn";
import { MAX_LOCAL_ANALYSIS_BYTES } from "@/lib/env";
import { isGcodeFilename } from "@/lib/gcode";

export function Dropzone({ onFile }: { onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handled = useRef(false);
  const accept = (f: File | undefined) => {
    if (!f) return;
    if (!isGcodeFilename(f.name)) return setError("That's not a G-code file. Use .gcode, .gco or .gc.");
    if (f.size === 0) return setError("That file is empty.");
    if (f.size > MAX_LOCAL_ANALYSIS_BYTES) return setError(`That file is over ${MAX_LOCAL_ANALYSIS_BYTES / 1073741824} GB — too big to analyse in a browser.`);
    setError(null);
    handled.current = true;
    onFile(f);
  };
  // A file chosen before React hydrated (slow connections) fires no onChange we can see:
  // pick it up from the input on mount so the choice isn't silently lost.
  // Deferred to the next task so it runs after every component has finished mounting
  // (React may mount/unmount/remount in development, which would otherwise stop the worker).
  useEffect(() => {
    const t = setTimeout(() => {
      const f = input.current?.files?.[0];
      if (f && !handled.current) accept(f);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);
  return (
    <div>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          accept(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          "ticks dot-field group flex w-full flex-col items-center justify-center gap-5 rounded-[var(--radius-panel)] border-2 border-dashed px-6 py-16 text-center transition-colors sm:py-24",
          over ? "border-accent bg-accent-soft/50" : "border-line-strong bg-surface hover:border-ink-2",
        )}
      >
        <span className={cn("flex size-16 items-center justify-center rounded-2xl transition-colors", over ? "bg-accent text-accent-ink" : "bg-ink text-bg group-hover:bg-accent group-hover:text-accent-ink")}>
          <FileUp size={28} strokeWidth={1.8} aria-hidden />
        </span>
        <span>
          <span className="block text-2xl font-semibold tracking-tight">Analyze G-code</span>
          <span className="mt-1 block text-muted">Drop a .gcode file here, or tap to choose one</span>
        </span>
        <span className="flex items-center gap-1.5 text-[13px] text-ink-2"><ShieldCheck size={14} className="text-ok" aria-hidden /> Your file stays on your device. Only print details and filament usage are saved.</span>
        <span className="label">Cura · PrusaSlicer · OrcaSlicer · Bambu Studio · Simplify3D</span>
      </button>
      <input ref={input} type="file" accept=".gcode,.gco,.gc,text/x-gcode" className="sr-only" aria-label="Choose a G-code file" onChange={(e) => accept(e.target.files?.[0] ?? undefined)} data-testid="file-input" />
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
    </div>
  );
}
