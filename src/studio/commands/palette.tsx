"use client";

/**
 * Command palette (Cmd/Ctrl+K): search every registered Studio command, see its shortcut, run it
 * with Enter or a tap. Unavailable commands stay listed, greyed out, with the reason.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Search } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { searchCommands, shortcutLabel, useCommands, type Command } from "./registry";

let opened = false;
const listeners = new Set<() => void>();
const setOpened = (v: boolean | ((o: boolean) => boolean)) => { opened = typeof v === "function" ? v(opened) : v; for (const l of listeners) l(); };
/** Opens the palette from anywhere (the header button, the Learn layer). */
export const openCommandPalette = () => setOpened(true);

export function useCommandPalette(active: boolean) {
  const open = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => opened, () => false);
  const setOpen = setOpened;
  useEffect(() => {
    if (!active) return;
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpened((o) => !o);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [active]);
  return { open, setOpen, node: open && active ? <Palette onClose={() => setOpen(false)} /> : null };
}

function Palette({ onClose }: { onClose: () => void }) {
  const all = useCommands();
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const list = useMemo(() => searchCommands(all, q).slice(0, 60), [all, q]);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { listRef.current?.querySelector(`[data-index="${i}"]`)?.scrollIntoView({ block: "nearest" }); }, [i]);
  const run = (c: Command | undefined) => {
    if (!c || c.unavailable) return;
    onClose();
    // After the palette closes, so dialogs a command opens get focus.
    setTimeout(() => c.run(), 0);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(list.length - 1, x + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); run(list[i]); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/30 px-4 pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-testid="command-palette">
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-line bg-surface shadow-[var(--shadow)]" role="dialog" aria-label="Commands">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search size={15} className="text-muted" aria-hidden />
          <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={onKey} placeholder="Search commands, settings and lessons…"
            className="h-11 min-w-0 flex-1 bg-transparent text-[14px] outline-none" role="combobox" aria-expanded="true" aria-controls="command-list" aria-activedescendant={list[i] ? `cmd-${list[i].id}` : undefined} data-testid="command-input" />
          <kbd className="rounded border border-line px-1.5 text-[11px] text-muted">Esc</kbd>
        </div>
        <ul ref={listRef} id="command-list" role="listbox" className="max-h-[50vh] overflow-y-auto py-1">
          {list.length === 0 && <li className="px-3 py-3 text-[13px] text-muted">No matching command.</li>}
          {list.map((c, k) => {
            const head = k === 0 || list[k - 1].group !== c.group ? c.group : null;
            return (
              <li key={c.id} role="presentation">
                {head && <p className="px-3 pt-2 pb-1 text-[10.5px] font-semibold tracking-wide text-faint uppercase">{head}</p>}
                <div id={`cmd-${c.id}`} role="option" aria-selected={k === i} aria-disabled={!!c.unavailable} data-index={k} data-testid={`command-${c.id}`}
                  onMouseEnter={() => setI(k)} onClick={() => run(c)}
                  className={cn("mx-1 flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-[13px]", k === i && "bg-surface-2", c.unavailable && "cursor-default text-muted")}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{c.title}</span>
                    {c.unavailable && <span className="block truncate text-[11.5px] text-faint">{c.unavailable}</span>}
                  </span>
                  {c.shortcut && <kbd className="shrink-0 rounded border border-line px-1.5 text-[11px] text-muted">{shortcutLabel(c.shortcut)}</kbd>}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
