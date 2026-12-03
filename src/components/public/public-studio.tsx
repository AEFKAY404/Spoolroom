"use client";

import { guestStudio } from "@/studio/capabilities";
import { PUBLIC_PRINTERS } from "@/lib/printers/catalog";
import { StudioShell } from "@/studio/ui/studio-shell";
import { setWorkspaceBusy } from "./workspace";

/** The public tools: the one Studio, in guest mode — no spools, no registration, no accounts. */
export function PublicStudio({ tool }: { tool: "home" | "analyze" | "slice" }) {
  return (
    <StudioShell
      key={tool === "slice" ? "slice" : "analyze"}
      caps={guestStudio(tool)}
      printers={[...PUBLIC_PRINTERS]}
      spools={[]}
      defaultSpoolId={null}
      job={null}
      from={null}
      initialMode={tool === "slice" ? "prepare" : "preview"}
      onBusyChange={setWorkspaceBusy}
    />
  );
}
