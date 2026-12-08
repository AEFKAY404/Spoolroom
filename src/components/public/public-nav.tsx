"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { isWorkspaceBusy, requestStudioMode, useStudioStage } from "./workspace";

function GithubMark({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/**
 * Studio's navigation: wordmark (to the landing page), the workflow stages, open source and
 * sign in (or the household dashboard when signed in). Account pages aren't cross-origin
 * isolated, so links to them are full page loads.
 */
export function PublicNav({ signedIn }: { signedIn: boolean }) {
  const stage = useStudioStage();
  const leave = (e: React.MouseEvent) => {
    if (isWorkspaceBusy() && !window.confirm("This opens a new page and closes the files in your workspace. They stay on your device — you can open them again. Continue?")) e.preventDefault();
  };
  return (
    <nav aria-label="Spoolroom" className="relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-bg px-3 pt-[env(safe-area-inset-top)] sm:px-4" style={{ height: "calc(3rem + env(safe-area-inset-top))" }} data-testid="public-nav">
      <Link href="/" onClick={leave} className="flex items-center gap-2 font-semibold tracking-tight" aria-label="Spoolroom home">
        <span className="size-2.5 rounded-full bg-accent" aria-hidden />
        <span className="hidden text-[15px] sm:inline">Spoolroom</span>
      </Link>
      <div className="flex flex-1 justify-center">
        {stage && (
          <div className="flex items-center gap-0.5 rounded-lg border border-line bg-sunken p-0.5" role="tablist" aria-label="Workflow">
            {(["prepare", "preview"] as const).map((id, i) => {
              const ready = id === "prepare" || stage.previewReady;
              const on = stage.mode === id;
              return (
                <span key={id} className="flex items-center">
                  {i > 0 && <ChevronRight size={13} className="mx-0.5 text-faint" aria-hidden />}
                  <button type="button" role="tab" aria-selected={on} aria-label={id === "prepare" ? "Prepare" : "Preview"} disabled={!ready} onClick={() => requestStudioMode(id)}
                    title={ready ? undefined : "Slice the plate or open a G-code file to preview it"} data-testid={`stage-${id}`}
                    className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium transition-colors sm:px-3 disabled:cursor-not-allowed disabled:text-faint", on ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}>
                    <span className="num text-[11.5px] text-muted">{i + 1}</span>{id === "prepare" ? "Prepare" : "Preview"}
                    {id === "prepare" && stage.plate > 0 && <span className="num text-muted" aria-label={`, ${stage.plate} object${stage.plate === 1 ? "" : "s"} on the plate`} data-testid="plate-count">· {stage.plate}</span>}
                  </button>
                </span>
              );
            })}
          </div>
        )}
      </div>
      <a href="/learn" onClick={leave} className="hidden h-8 items-center rounded-lg px-2 text-[12.5px] text-muted hover:text-ink sm:flex" data-testid="nav-learn">Learn</a>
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
