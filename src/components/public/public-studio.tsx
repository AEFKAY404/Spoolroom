"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect } from "react";
import { registerOffline } from "@/lib/offline";
import { guestStudio } from "@/studio/capabilities";
import { PUBLIC_PRINTERS } from "@/lib/printers/catalog";
import { StudioWithLearn } from "@/studio/learn/studio-learn";
import { setStudioStage, setWorkspaceBusy } from "./workspace";

const printers = [...PUBLIC_PRINTERS];
const caps = guestStudio();

/**
 * The public Studio: one editor for 3D models and G-code, in guest mode (no spools, no
 * registration, no accounts). A model opens in Prepare, G-code in Preview; the navigation bar
 * shows the stage. Nothing is stored anywhere — closing or reloading the tab clears it.
 */
export function PublicWorkspace() {
  const pathname = usePathname();
  const busy = useCallback((v: boolean) => setWorkspaceBusy("studio", v), []);
  // v2.9: the public tools work offline once opened online (public/sw.js).
  useEffect(() => registerOffline(process.env.NEXT_PUBLIC_COMMIT_SHA || process.env.NEXT_PUBLIC_APP_VERSION || "dev"), []);
  if (pathname !== "/slice") return null;
  return (
    <StudioWithLearn caps={caps} printers={printers} spools={[]} defaultSpoolId={null} job={null} from={null} initialMode="prepare"
      onBusyChange={busy} onStage={setStudioStage} />
  );
}
