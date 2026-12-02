import { grams } from "./format";

type Entry = { verb: string; data: unknown; actor_id: string | null };

/** Human sentence for an activity-log entry (actor name prepended by the caller). */
export function describeActivity(e: Entry, nameOf: (id: string | null | undefined) => string): string {
  const d = (e.data ?? {}) as Record<string, unknown>;
  const n = d.name ? `“${d.name}”` : "";
  switch (e.verb) {
    case "print.created": return d.status === "completed" ? `logged ${n} · ${grams(d.estimate_mg as number)}` : `added ${n} to the ${d.status === "queued" ? "queue" : "drafts"}`;
    case "print.queued": return `queued ${n}`;
    case "print.unqueued": return `moved ${n} back to drafts`;
    case "print.started": return `started printing ${n}`;
    case "print.completed": return `finished ${n} · ${grams(d.settled_mg as number)}`;
    case "print.failed": return `recorded a failed print ${n} · ${grams(d.settled_mg as number)} waste`;
    case "print.cancelled": return `cancelled ${n}`;
    case "print.reassigned": return `reassigned a print to ${nameOf(d.to as string)}`;
    case "spool.created": return `added spool ${n}`;
    case "spool.reconciled": return `weighed a spool · ${(d.discrepancy_mg as number) === 0 ? "no difference" : `${grams(Math.abs(d.discrepancy_mg as number))} ${(d.discrepancy_mg as number) < 0 ? "lost" : "found"}`}`;
    case "spool.member_excluded": return `removed ${nameOf(d.user_id as string)} from a spool`;
    case "spool.member_included": return `added ${nameOf(d.user_id as string)} to a spool`;
    case "allocation.changed": return `changed a spool to ${d.mode} allocation`;
    case "quota.transferred": return `gave ${grams(d.amount_mg as number)} to ${nameOf(d.to as string)}`;
    case "quota.requested": return `requested ${grams(d.amount_mg as number)}`;
    case "member.joined": return "joined the household";
    case "member.left": return "left the household";
    case "member.removed": return "was removed from the household";
    case "member.role_changed": return `made ${nameOf((d as { user_id?: string }).user_id)} ${d.role}`;
    case "household.created": return "created the household";
    case "household.ownership_transferred": return "transferred ownership";
    case "invitation.created": return "created an invitation link";
    case "printer.created": return `added printer ${n}`;
    case "printer.spool_loaded": return "loaded a spool";
    case "file.deleted": return `deleted ${n}`;
    case "expense.created": return "recorded a purchase";
    case "expense.deleted": return "deleted a purchase";
    default: return e.verb.replace(/[._]/g, " ");
  }
}
