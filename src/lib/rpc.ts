import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { type ActionResult, friendlyError } from "@/lib/errors";
import type { Database } from "@/lib/supabase/database.types";
import { supabaseServer } from "@/lib/supabase/server";

type Fns = Database["public"]["Functions"];

/**
 * Calls an RPC as the signed-in user and converts errors to friendly messages.
 * Mutating RPCs get an idempotency key so a retried request cannot apply twice.
 */
export async function callRpc<F extends keyof Fns>(
  fn: F,
  args: Fns[F]["Args"],
  opts: { revalidate?: string[]; idempotent?: boolean } = {},
): Promise<ActionResult<Fns[F]["Returns"]>> {
  const supabase = await supabaseServer();
  const withKey =
    opts.idempotent && args && typeof args === "object" && !("p_idempotency_key" in (args as object))
      ? { ...(args as object), p_idempotency_key: (args as { p_idempotency_key?: string }).p_idempotency_key ?? randomUUID() }
      : args;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.rpc as any)(fn, withKey);
  if (error) return { ok: false, error: friendlyError(error) };
  for (const p of opts.revalidate ?? ["/"]) revalidatePath(p, "layout");
  return { ok: true, data: data as Fns[F]["Returns"] };
}

export const gToMg = (g: number) => Math.round(g * 1000);

export function num(form: FormData, key: string): number | null {
  const raw = form.get(key);
  if (raw == null || raw === "") return null;
  const n = Number(String(raw).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
export function str(form: FormData, key: string): string | null {
  const raw = form.get(key);
  if (raw == null) return null;
  const s = String(raw).trim();
  return s === "" ? null : s;
}
