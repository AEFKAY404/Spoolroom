"use client";

/**
 * "Available offline" (v2.9): keeps the slicing engine in this browser so Studio can slice
 * without a connection. The rest of the public tools (pages, build files, the printer profiles
 * used) is kept automatically as it's used. Nothing is uploaded.
 */
import { useEffect, useState } from "react";
import { CloudOff, Loader2 } from "lucide-react";
import { dropEngineOffline, keepEngineOffline, offlineState, type OfflineState } from "@/lib/offline";
import { ORCAWASM } from "@/lib/slicing/engines/orcawasm/manifest";
import { warmWorkers } from "../offline-warm";

export function OfflineControl({ prepareEngine }: { prepareEngine: () => Promise<unknown> }) {
  const [state, setState] = useState<OfflineState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const refresh = () => offlineState().then(setState, () => setState({ supported: false }));
  useEffect(() => {
    void refresh();
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", on); };
  }, []);
  if (!state?.supported) return null;
  const mb = Math.round(ORCAWASM.artifacts.wasm.bytes / 1048576);
  const keep = async () => {
    setError(null);
    setBusy("Downloading…");
    try {
      await keepEngineOffline((d, t) => setBusy(`Downloading ${d}/${t}…`));
      // Load the engine and Studio's workers once now, so their scripts are kept too.
      setBusy("Preparing…");
      await Promise.all([prepareEngine().catch(() => {}), warmWorkers()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      void refresh();
    }
  };
  const drop = async () => {
    await dropEngineOffline();
    void refresh();
  };
  return (
    <div className="mb-2 text-[12px]" data-testid="offline-control">
      {!online && <p className="mb-1 flex items-center gap-1.5 text-warn" data-testid="offline-banner"><CloudOff size={13} aria-hidden /> Offline: slicing works only if the engine is kept on this device; printers you haven&apos;t used here can&apos;t load.</p>}
      {state.engine ? (
        <p className="text-muted" data-testid="offline-ready">Slicing is available offline on this device. <button type="button" className="underline underline-offset-4" onClick={drop} data-testid="offline-remove">Remove ({mb} MB)</button></p>
      ) : (
        <button type="button" className="inline-flex items-center gap-1.5 text-muted underline underline-offset-4 disabled:opacity-50" onClick={keep} disabled={!!busy || !online} data-testid="offline-keep"
          title={`Keeps the ${mb} MB slicing engine in this browser so Studio can slice without a connection`}>
          {busy ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <CloudOff size={12} aria-hidden />}{busy ?? `Make slicing available offline (${mb} MB)`}
        </button>
      )}
      {error && <p className="mt-1 text-danger" role="alert">{error}</p>}
    </div>
  );
}
