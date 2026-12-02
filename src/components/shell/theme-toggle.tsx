"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "@/components/ui/cn";

type Mode = "light" | "dark" | "system";

export function applyTheme(mode: Mode) {
  try {
    if (mode === "system") localStorage.removeItem("sr-theme");
    else localStorage.setItem("sr-theme", mode);
  } catch {}
  const dark = mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

const listeners = new Set<() => void>();
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
function readMode(): Mode {
  try {
    const t = localStorage.getItem("sr-theme");
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

export function ThemeToggle({ className }: { className?: string }) {
  const mode = useSyncExternalStore(subscribe, readMode, () => "system" as Mode);
  const opts: { m: Mode; icon: typeof Sun; label: string }[] = [
    { m: "light", icon: Sun, label: "Light theme" },
    { m: "dark", icon: Moon, label: "Dark theme" },
    { m: "system", icon: Monitor, label: "System theme" },
  ];
  return (
    <div role="radiogroup" aria-label="Theme" className={cn("inline-flex rounded-xl border border-line bg-sunken p-0.5", className)}>
      {opts.map(({ m, icon: Icon, label }) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          aria-label={label}
          onClick={() => {
            applyTheme(m);
            listeners.forEach((l) => l());
          }}
          className={cn("rounded-[10px] p-1.5 transition-colors", mode === m ? "bg-surface text-ink" : "text-muted hover:text-ink")}
        >
          <Icon size={15} />
        </button>
      ))}
    </div>
  );
}
