/**
 * Client-side mirror of private.apportion() / private.plan_allocation() used for
 * live previews while an administrator edits allocations. The database remains
 * authoritative and re-computes everything on apply.
 *
 * Largest-remainder method: parts sum exactly to `amount`; residual milligrams go
 * to the largest fractional remainders, ties broken by position (members are
 * ordered by join time, then id).
 */
export function apportion(amount: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  if (weights.some((w) => w < 0 || !Number.isInteger(w))) throw new Error("Weights must be non-negative integers");
  if (!Number.isInteger(amount)) throw new Error("Amount must be an integer number of milligrams");
  const total = weights.reduce((a, b) => a + b, 0);
  if (total === 0 || amount <= 0) return weights.map(() => 0);
  const A = BigInt(amount);
  const T = BigInt(total);
  const parts: bigint[] = [];
  const rems: bigint[] = [];
  let assigned = 0n;
  for (const w of weights) {
    const prod = A * BigInt(w);
    const p = prod / T;
    parts.push(p);
    rems.push(prod - p * T);
    assigned += p;
  }
  let residual = A - assigned;
  const used = new Set<number>();
  while (residual > 0n) {
    let best = -1;
    for (let i = 0; i < n; i++) {
      if (weights[i] > 0 && !used.has(i) && (best === -1 || rems[i] > rems[best])) best = i;
    }
    parts[best] += 1n;
    used.add(best);
    residual -= 1n;
  }
  return parts.map(Number);
}

export type AllocationMode = "equal" | "custom" | "percentage";

export interface PlanMember {
  userId: string;
  currentMg: number;
}

/** Target available balances for the eligible members (in join order). */
export function planAllocation(
  mode: AllocationMode,
  poolMg: number,
  members: PlanMember[],
  targets: Record<string, number>,
  holdbackMg = 0,
): { targets: Record<string, number>; unallocatedAfterMg: number; error?: string } {
  let parts: number[];
  if (mode === "equal") {
    parts = apportion(Math.max(poolMg - holdbackMg, 0), members.map(() => 1));
  } else if (mode === "custom") {
    parts = members.map((m) => Math.max(0, Math.round(targets[m.userId] ?? 0)));
    const total = parts.reduce((a, b) => a + b, 0);
    if (total > poolMg) {
      return { targets: {}, unallocatedAfterMg: poolMg - total, error: `Allocations exceed the ${(poolMg / 1000).toFixed(1)} g available to share` };
    }
  } else {
    const bp = members.map((m) => Math.max(0, Math.round(targets[m.userId] ?? 0)));
    const sumBp = bp.reduce((a, b) => a + b, 0);
    if (sumBp > 10000) return { targets: {}, unallocatedAfterMg: 0, error: "Percentages add up to more than 100%" };
    parts = apportion(Math.floor((poolMg * sumBp) / 10000), bp);
  }
  const out: Record<string, number> = {};
  members.forEach((m, i) => (out[m.userId] = parts[i]));
  return { targets: out, unallocatedAfterMg: poolMg - parts.reduce((a, b) => a + b, 0) };
}
