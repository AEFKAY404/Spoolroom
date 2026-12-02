/** Maps database error codes raised by RPCs to short, human messages. */
const CODES: Record<string, string> = {
  INSUFFICIENT_QUOTA: "You don't have enough filament left on this spool.",
  TRANSFER_PRESERVATION_INFEASIBLE: "Some gifts between members can't all be kept. Choose \"keep as much as possible\" or \"even everyone out\".",
  STORAGE_FULL: "The household's G-code storage is full. Delete old files from History.",
  NOT_ELIGIBLE_SENDER: "You're not part of this spool.",
  INSUFFICIENT_QUOTA_FOR_OVERAGE: "This print used more than planned and your remaining filament can't cover the difference. Ask someone for filament or ask an admin to settle it.",
  INSUFFICIENT_FILAMENT_FOR_OVERAGE: "There isn't enough filament on the books to settle this.",
  INVALID_TRANSITION: "That action isn't possible for this print any more.",
  NOT_ELIGIBLE: "You're not part of this spool's allocation.",
  PRINTER_BUSY: "The printer is already printing something.",
  PRINTER_REQUIRED: "Choose a printer first.",
  SETTLEMENT_REQUIRED: "This print already started — record how much filament it used.",
  MANUAL_ESTIMATE_REQUIRED: "We couldn't calculate usage automatically. Enter the weight manually.",
  STALE_PREVIEW: "Balances changed while you were reviewing. Check the preview again.",
  ALLOCATION_EXCEEDS_POOL: "Those allocations add up to more filament than is unspent.",
  PERCENTAGES_EXCEED_100: "Percentages add up to more than 100%.",
  LOSS_EXCEEDS_UNRESERVED: "The loss is larger than the unreserved filament. Settle or cancel reservations first.",
  OWNER_MUST_TRANSFER: "Transfer ownership of the household first.",
  LAST_ADMIN: "A household needs at least one administrator.",
  ACTIVE_PRINT: "Settle or reassign their active print first.",
  INVITATION_INVALID: "This invitation link has expired or was already used.",
  RATE_LIMITED: "Slow down a little — you've hit a limit. Try again later.",
  UNSUPPORTED_FILE: "Only .gcode, .gco and .gc files are supported for now.",
  FILE_TOO_LARGE: "That file is too large.",
  SPOOL_UNAVAILABLE: "That spool is empty or archived.",
};

/** Database messages speak milligrams; people read grams. */
function mgToGrams(text: string) {
  return text.replace(/(-?\d+) mg\b/g, (_, n: string) => `${(Number(n) / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })} g`);
}

export function friendlyError(err: unknown): string {
  return mgToGrams(friendlyErrorRaw(err));
}

function friendlyErrorRaw(err: unknown): string {
  const message = typeof err === "string" ? err : err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : "Something went wrong.";
  const code = /^([A-Z_]{4,}):\s*(.*)$/.exec(message);
  if (code) {
    const base = CODES[code[1]];
    if (base) return code[2] && /\d/.test(code[2]) ? `${base} (${code[2]})` : base;
    return code[2] || message;
  }
  if (/JWT|not authenticated/i.test(message)) return "Your session expired. Sign in again.";
  return message;
}

export type ActionResult<T = undefined> = { ok: true; data?: T; message?: string } | { ok: false; error: string };
