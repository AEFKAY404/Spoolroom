"use server";

import { callRpc } from "@/lib/rpc";

export async function createExpense(householdId: string, input: { description: string; amountCents: number; paidBy: string; spoolId: string | null; date: string; mode: "equal" | "custom"; participants: string[]; shares: Record<string, number> }) {
  if (!input.description.trim()) return { ok: false as const, error: "Describe the purchase." };
  if (!(input.amountCents > 0)) return { ok: false as const, error: "Enter an amount." };
  return callRpc("create_expense", {
    p_household: householdId,
    p_expense: {
      description: input.description,
      amount_cents: input.amountCents,
      paid_by: input.paidBy,
      spool_id: input.spoolId,
      purchased_on: input.date,
      split_mode: input.mode,
      participants: input.participants,
      shares: input.shares,
    } as never,
  }, { revalidate: ["/household/expenses"] });
}

export async function setSettled(expenseId: string, userId: string, settled: boolean) {
  return callRpc("set_expense_settled", { p_expense: expenseId, p_user: userId, p_settled: settled }, { revalidate: ["/household/expenses"] });
}

export async function deleteExpense(expenseId: string) {
  return callRpc("delete_expense", { p_expense: expenseId }, { revalidate: ["/household/expenses"] });
}
