"use client";

import { Clock3, Home, Layers, Menu, Plus, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cn } from "@/components/ui/cn";
import { NAV, isActive } from "./nav";
import { NavLink } from "./nav-link";

const PRIMARY = [
  { href: "/", label: "Overview", icon: Home },
  { href: "/filament", label: "Filament", icon: Layers },
  { href: "/queue", label: "Queue", icon: Clock3 },
];

/** Mobile navigation: four destinations, a raised upload action, and a sheet for the rest. */
export function BottomNav({ sheetFooter }: { sheetFooter: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const item = (href: string, label: string, Icon: typeof Home) => {
    const active = isActive(pathname, href);
    return (
      <NavLink key={href} href={href} aria-current={active ? "page" : undefined} className={cn("flex flex-1 flex-col items-center justify-center gap-1 text-[10.5px] font-medium tracking-wide", active ? "text-ink" : "text-muted")}>
        <Icon size={21} strokeWidth={active ? 2.2 : 1.7} aria-hidden />
        {label}
      </NavLink>
    );
  };
  const secondary = NAV.filter((n) => !["/dashboard", "/filament", "/queue", "/register"].includes(n.href));

  return (
    <>
      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
        <div className="mx-auto flex h-16 max-w-lg items-stretch px-2">
          {item(PRIMARY[0].href, PRIMARY[0].label, PRIMARY[0].icon)}
          {item(PRIMARY[1].href, PRIMARY[1].label, PRIMARY[1].icon)}
          <div className="flex flex-1 items-start justify-center">
            <Link href="/register" aria-label="Analyze G-code" className={cn("-mt-5 flex size-14 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-[0_10px_24px_-8px_var(--accent)] transition-transform active:scale-95", isActive(pathname, "/register") && "ring-2 ring-ink ring-offset-2 ring-offset-bg")}>
              <Plus size={26} strokeWidth={2.2} />
            </Link>
          </div>
          {item(PRIMARY[2].href, PRIMARY[2].label, PRIMARY[2].icon)}
          <button type="button" onClick={() => setOpen(true)} aria-expanded={open} aria-controls="more-sheet" className={cn("flex flex-1 flex-col items-center justify-center gap-1 text-[10.5px] font-medium tracking-wide", secondary.some((s) => isActive(pathname, s.href)) ? "text-ink" : "text-muted")}>
            <Menu size={21} strokeWidth={1.7} aria-hidden />
            More
          </button>
        </div>
      </nav>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="More" id="more-sheet">
          <button type="button" className="absolute inset-0 bg-black/40 animate-[var(--animate-fade)]" onClick={() => setOpen(false)} aria-label="Close menu" />
          <div className="absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] animate-[var(--animate-rise)]">
            <div className="mb-3 flex items-center justify-between px-2">
              <span className="label">More</span>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-2 text-muted" aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="grid gap-1">
              {secondary.map(({ href, label, icon: Icon }) => (
                <NavLink key={href} href={href} onClick={() => setOpen(false)} className={cn("flex h-12 items-center gap-3 rounded-xl px-3 text-[15px] font-medium", isActive(pathname, href) ? "bg-ink text-bg" : "hover:bg-surface-2")}>
                  <Icon size={19} strokeWidth={1.8} aria-hidden />
                  {label}
                </NavLink>
              ))}
            </div>
            <div className="mt-3 border-t border-line pt-3">{sheetFooter}</div>
          </div>
        </div>
      )}
    </>
  );
}
