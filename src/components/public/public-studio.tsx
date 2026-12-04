"use client";

import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { guestStudio } from "@/studio/capabilities";
import { PUBLIC_PRINTERS } from "@/lib/printers/catalog";
import { StudioShell } from "@/studio/ui/studio-shell";
import { setPlateCount, setWorkspaceBusy } from "./workspace";

const printers = [...PUBLIC_PRINTERS];

/**
 * The public tools: the one Studio, in guest mode (no spools, no registration, no accounts).
 * Mounted by the (public) layout, so both workspaces live for the whole tab: switching between
 * Analyze G-code and Slice STL keeps the opened file, the plate, its settings and the generated
 * G-code. Only the visible one renders; the other keeps its state with rendering paused.
 * Nothing is stored anywhere — closing or reloading the tab clears both.
 */

const noop = () => () => {};
/**
 * Keeps a workspace mounted while it's hidden: its DOM lives in a node that is detached from
 * the document when inactive (so it's out of the page, the accessibility tree and layout), and
 * attached again when active. React state, the WebGL context and the parsed data survive.
 */
function Parked({ active, children }: { active: boolean; children: ReactNode }) {
  const client = useSyncExternalStore(noop, () => true, () => false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const slot = useRef<HTMLDivElement>(null);
  // A workspace is created the first time it's shown (the home page never starts the slicer).
  const [shown, setShown] = useState(active);
  if (active && !shown) setShown(true);
  useLayoutEffect(() => {
    if (!client || host) return;
    const el = document.createElement("div");
    el.style.display = "contents";
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the host node is created once, on the client
    setHost(el);
  }, [client, host]);
  useLayoutEffect(() => {
    if (!active || !host || !slot.current) return;
    slot.current.appendChild(host);
    return () => host.remove();
  }, [active, host]);
  return <div ref={slot} className="contents">{host && shown && createPortal(children, host)}</div>;
}

export function PublicWorkspace() {
  const pathname = usePathname();
  const router = useRouter();
  const tool: "home" | "analyze" | "slice" = pathname === "/slice" ? "slice" : pathname === "/analyze" ? "analyze" : "home";
  const onTool = pathname === "/" || pathname === "/analyze" || pathname === "/slice";
  const [incoming, setIncoming] = useState<File[] | null>(null);
  const analyzeBusy = useCallback((v: boolean) => setWorkspaceBusy("analyze", v), []);
  const sliceBusy = useCallback((v: boolean) => setWorkspaceBusy("slice", v), []);
  // A model dropped or chosen in Analyze G-code (or on the home page) is opened in Slice STL.
  const onModelFiles = useCallback((files: File[]) => {
    setIncoming(files);
    router.push("/slice");
  }, [router]);
  if (!onTool) return null;
  return (
    <>
      <Parked active={tool === "slice"}>
        <StudioShell caps={guestStudio("slice")} printers={printers} spools={[]} defaultSpoolId={null} job={null} from={null} initialMode="prepare"
          active={tool === "slice"} onBusyChange={sliceBusy} onPlateCount={setPlateCount} incomingModels={incoming} onIncomingTaken={() => setIncoming(null)} />
      </Parked>
      <Parked active={tool !== "slice"}>
        <StudioShell caps={guestStudio(tool === "home" ? "home" : "analyze")} printers={printers} spools={[]} defaultSpoolId={null} job={null} from={null} initialMode="preview"
          active={tool !== "slice"} onBusyChange={analyzeBusy} onModelFiles={onModelFiles} />
      </Parked>
    </>
  );
}
