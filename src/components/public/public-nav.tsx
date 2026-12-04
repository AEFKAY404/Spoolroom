"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { isWorkspaceBusy, usePlateCount } from "./workspace";

const TOOLS = [
  { href: "/analyze", label: "Analyze G-code", short: "Analyze", match: ["/", "/analyze"] },
  { href: "/slice", label: "Slice STL", short: "Slice", match: ["/slice"] },
] as const;

function GithubMark({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/**
 * The public navigation: wordmark, the two tools, open source and sign in (or the household
 * dashboard when signed in). Account pages aren't cross-origin isolated, so links to them are
 * full page loads; switching tools stays in the isolated document.
 */
export function PublicNav({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();
  const plate = usePlateCount();
  const leave = (e: React.MouseEvent) => {
    if (isWorkspaceBusy() && !window.confirm("This opens a new page and closes the files in your workspace. They stay on your device — you can open them again. Continue?")) e.preventDefault();
  };
  return (
    <nav aria-label="Spoolroom" className="relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-bg px-3 pt-[env(safe-area-inset-top)] sm:px-4" style={{ height: "calc(3rem + env(safe-area-inset-top))" }} data-testid="public-nav">
      <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight" aria-label="Spoolroom home">
        <span className="size-2.5 rounded-full bg-accent" aria-hidden />
        <span className="hidden text-[15px] sm:inline">Spoolroom</span>
      </Link>
      <div className="flex flex-1 justify-center">
        <div className="flex items-center gap-0.5 rounded-lg border border-line bg-sunken p-0.5" role="tablist" aria-label="Tools">
          {TOOLS.map((t) => {
            const active = (t.match as readonly string[]).includes(pathname);
            return (
              <Link key={t.href} href={t.href} role="tab" aria-selected={active} data-testid={`tool-${t.short.toLowerCase()}`}
                className={cn("rounded-md px-3 py-1 text-[13px] font-medium transition-colors", active ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}>
                <span className="hidden sm:inline">{t.label}</span><span className="sm:hidden">{t.short}</span>
                {t.href === "/slice" && plate > 0 && <span className="num ml-1.5 text-muted" aria-label={`, ${plate} object${plate === 1 ? "" : "s"} on the plate`} data-testid="plate-count">· {plate}</span>}
              </Link>
            );
          })}
        </div>
      </div>
      <a href="/open-source" onClick={leave} className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] text-muted hover:text-ink" aria-label="Open source: licence and source code" data-testid="nav-open-source">
        <GithubMark /> <span className="hidden md:inline">Open source</span>
      </a>
      {signedIn ? (
        <a href="/dashboard" onClick={leave} className="flex h-8 items-center rounded-lg border border-line px-2.5 text-[12.5px] font-medium hover:bg-surface-2" data-testid="nav-dashboard">
          <span className="hidden sm:inline">My Spoolroom</span><span className="sm:hidden">Mine</span>
        </a>
      ) : (
        <a href="/login" onClick={leave} title="Accounts add shared filament inventory and print management. The tools don't need one." className="flex h-8 items-center rounded-lg px-2.5 text-[12.5px] font-medium text-muted hover:text-ink" data-testid="nav-sign-in">
          Sign in
        </a>
      )}
    </nav>
  );
}
