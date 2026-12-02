/**
 * FUTURE (Phase 3): connected printer contract. Phase 1 only has the "manual"
 * provider — printers.provider = 'manual' and status is set by hand. The UI must
 * never present a manual printer as online.
 *
 * Planned providers: OctoPrint (REST + websocket), Moonraker/Klipper (JSON-RPC),
 * and a small local agent for networks where the cloud cannot reach the printer
 * (the agent dials out to Spoolroom; nothing is exposed to the internet).
 *
 * Files: G-code goes from the user's device (or a freshly sliced Blob) straight to the
 * local printer server. The cloud never stores it; Spoolroom keeps only metadata, the
 * printer's job reference, status and the filament accounting.
 *
 * Automatic settlement: when a provider reports a job finished/failed, Spoolroom
 * calls complete_print_job / fail_print_job with the provider's filament-used
 * figure as a "measured" or "estimate" settlement — the same audited RPCs a person
 * uses today, with the same idempotency keys (provider job id).
 */

export type PrinterState = "offline" | "idle" | "printing" | "paused" | "error" | "maintenance";

export interface PrinterSnapshot {
  state: PrinterState;
  nozzleTempC?: number;
  bedTempC?: number;
  progress?: number;
  filamentUsedMm?: number;
  jobRef?: string;
  webcamUrl?: string;
  observedAt: string;
}

export interface PrinterProvider {
  readonly kind: "manual" | "octoprint" | "moonraker" | "agent";
  /** True only when a live connection exists. Manual providers always return false. */
  isConnected(): boolean;
  snapshot(): Promise<PrinterSnapshot>;
  /** Sends locally held G-code to the printer server; nothing is stored in the cloud. */
  upload?(gcode: Blob, filename: string): Promise<{ remotePath: string }>;
  start?(remotePath: string): Promise<{ jobRef: string }>;
  pause?(jobRef: string): Promise<void>;
  cancel?(jobRef: string): Promise<void>;
}

/** The only provider in Phase 1. */
export const manualPrinterProvider: PrinterProvider = {
  kind: "manual",
  isConnected: () => false,
  snapshot: async () => ({ state: "idle", observedAt: new Date().toISOString() }),
};
