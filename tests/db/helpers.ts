import { createHash, randomUUID } from "node:crypto";
import pg from "pg";

// Return BIGINT as JS numbers: milligram values in tests stay far below 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

const ADMIN_URL =
  process.env.SPOOLROOM_TEST_DATABASE_URL ?? "postgres://postgres@127.0.0.1:54329/postgres";

export type Json = Record<string, unknown>;

/** A fresh database cloned from the migrated template, plus helpers that act as Supabase roles. */
export class TestDb {
  private constructor(
    readonly name: string,
    readonly pool: pg.Pool,
  ) {}

  static async create(): Promise<TestDb> {
    const name = `spoolroom_t_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`create database ${name} template spoolroom_template`);
    await admin.end();
    const url = new URL(ADMIN_URL);
    url.pathname = `/${name}`;
    return new TestDb(name, new pg.Pool({ connectionString: url.toString(), max: 8 }));
  }

  async destroy() {
    await this.pool.end();
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`drop database if exists ${this.name} with (force)`);
    await admin.end();
  }

  /** Runs SQL as the database owner (bypasses RLS) — for fixtures and assertions only. */
  async sql<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []) {
    const res = await this.pool.query<T>(text, params);
    return res.rows;
  }

  async createUser(displayName: string): Promise<string> {
    const [row] = await this.sql<{ id: string }>(
      `insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`,
      [`${displayName.toLowerCase().replace(/\W+/g, ".")}.${randomUUID().slice(0, 6)}@example.test`, { display_name: displayName }],
    );
    return row.id;
  }

  /** Runs `fn` inside a transaction as the `authenticated` role for `userId` (or `anon`). */
  async as<T>(userId: string | null, fn: (c: pg.PoolClient) => Promise<T>, client?: pg.PoolClient): Promise<T> {
    const c = client ?? (await this.pool.connect());
    try {
      await c.query("begin");
      if (userId) {
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: "authenticated" })]);
        await c.query("set local role authenticated");
      } else {
        await c.query("set local role anon");
      }
      const out = await fn(c);
      await c.query("commit");
      return out;
    } catch (e) {
      await c.query("rollback").catch(() => undefined);
      throw e;
    } finally {
      if (!client) c.release();
    }
  }

  /** Calls a public RPC with named arguments, the way PostgREST does. */
  async rpc<T = unknown>(userId: string | null, fn: string, args: Record<string, unknown> = {}, client?: pg.PoolClient): Promise<T> {
    const keys = Object.keys(args);
    const params = keys.map((k) => {
      const v = args[k];
      if (v !== null && typeof v === "object" && !Array.isArray(v)) return JSON.stringify(v);
      return v;
    });
    const call = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as result`;
    return this.as(userId, async (c) => (await c.query(call, params)).rows[0]?.result as T, client);
  }

  async select<T extends pg.QueryResultRow>(userId: string | null, text: string, params: unknown[] = []) {
    return this.as(userId, async (c) => (await c.query<T>(text, params)).rows);
  }

  // ----- domain helpers ---------------------------------------------------

  async household(ownerName: string, memberNames: string[] = [], printer = "Workshop printer") {
    const owner = await this.createUser(ownerName);
    const householdId = await this.rpc<string>(owner, "create_household", { p_name: `${ownerName}'s flat`, p_printer_name: printer });
    const members: Record<string, string> = { [ownerName]: owner };
    for (const name of memberNames) {
      members[name] = await this.join(householdId, owner, name);
    }
    const [{ id: printerId }] = await this.sql<{ id: string }>(`select id from public.printers where household_id = $1`, [householdId]);
    return { householdId, owner, members, printerId };
  }

  async join(householdId: string, adminId: string, name: string, opts: { excluded?: string[] } = {}) {
    const user = await this.createUser(name);
    const inv = await this.rpc<{ token: string }>(adminId, "create_invitation", {
      p_household: householdId,
      p_excluded_spool_ids: opts.excluded ?? [],
    });
    await this.rpc(user, "accept_invitation", { p_token: inv.token });
    return user;
  }

  async spool(householdId: string, userId: string, spool: Json = {}) {
    const res = await this.rpc<{ spool_id: string }>(userId, "create_spool", {
      p_household: householdId,
      p_spool: { name: "Galaxy Black", material_name: "PLA", color_hex: "#1A1A1A", net_weight_g: 1000, density_g_cm3: 1.24, ...spool },
    });
    return res.spool_id;
  }

  async quotas(spoolId: string) {
    const rows = await this.sql<{ user_id: string; available_mg: number; reserved_mg: number; consumed_mg: number; waste_mg: number; loss_mg: number }>(
      `select user_id, available_mg, reserved_mg, consumed_mg, waste_mg, loss_mg from public.member_spool_quotas where spool_id = $1`,
      [spoolId],
    );
    return Object.fromEntries(rows.map((r) => [r.user_id, r]));
  }

  async balance(spoolId: string, account: string, userId: string | null = null) {
    const [row] = await this.sql<{ b: number }>(
      `select coalesce((select balance_mg from public.spool_balances where spool_id = $1 and account = $2
         and member_key = coalesce($3::uuid, '00000000-0000-0000-0000-000000000000')), 0)::bigint as b`,
      [spoolId, account, userId],
    );
    return row.b;
  }

  async spoolRow(spoolId: string) {
    const [row] = await this.sql<{ remaining_mg: number; ledger_version: number; status: string }>(
      `select remaining_mg, ledger_version, status from public.filament_spools where id = $1`,
      [spoolId],
    );
    return row;
  }

  /** Checks every accounting invariant for a spool; throws with details on failure. */
  async assertInvariants(spoolId: string) {
    const [{ v }] = await this.sql<{ v: Json }>(
      `select private.verify_spool($1) as v`,
      [spoolId],
    );
    if (!v.ok) throw new Error(`Ledger invariants violated: ${JSON.stringify(v)}`);
    const [sums] = await this.sql<{ total: number; held: number; remaining: number }>(
      `select (select coalesce(sum(balance_mg),0) from public.spool_balances where spool_id = $1)::bigint as total,
              (select coalesce(sum(balance_mg),0) from public.spool_balances where spool_id = $1 and account in ('unallocated','available','reserved'))::bigint as held,
              (select remaining_mg from public.filament_spools where id = $1) as remaining`,
      [spoolId],
    );
    if (sums.total !== 0) throw new Error(`Double-entry total is ${sums.total}, expected 0`);
    if (sums.held !== sums.remaining) throw new Error(`held ${sums.held} != remaining ${sums.remaining}`);
    return v;
  }

  async printCompleted(householdId: string, userId: string, spoolId: string, grams: number, name = "Calibration cube") {
    return this.rpc<Json>(userId, "create_print_job", {
      p_household: householdId,
      p_job: { name, spool_id: spoolId, manual_weight_g: grams, status: "completed" },
    });
  }

  async printQueued(householdId: string, userId: string, spoolId: string, grams: number, extra: Json = {}) {
    return this.rpc<Json & { id: string }>(userId, "create_print_job", {
      p_household: householdId,
      p_job: { name: "Benchy", spool_id: spoolId, manual_weight_g: grams, status: "queued", ...extra },
    });
  }
}

export const g = (grams: number) => Math.round(grams * 1000);

export async function expectError(p: Promise<unknown>, pattern: RegExp | string) {
  try {
    await p;
  } catch (e) {
    const msg = (e as Error).message;
    if (typeof pattern === "string" ? msg.includes(pattern) : pattern.test(msg)) return msg;
    throw new Error(`Expected error matching ${pattern}, got: ${msg}`);
  }
  throw new Error(`Expected error matching ${pattern}, but the call succeeded`);
}

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** A realistic browser-analysis payload (PrusaSlicer-style metadata) with overrides. */
export function analysisPayload(over: Json = {}): Json {
  return {
    parser_version: "spoolroom-gcode/1.0.0",
    method: "metadata_mass",
    confidence: "high",
    slicer_name: "PrusaSlicer",
    slicer_version: "2.7.2",
    filament_length_mm: 4157.4,
    length_source: "metadata",
    reported_mass_g: 12.4,
    reported_density_g_cm3: 1.24,
    reported_diameter_mm: 1.75,
    estimated_duration_s: 3600,
    layer_height_mm: 0.2,
    layer_count: 100,
    infill_percent: 15,
    nozzle_temp_c: 215,
    bed_temp_c: 60,
    tool_count: 1,
    requires_review: false,
    warnings: [],
    ...over,
  };
}

export async function submitPrint(
  db: TestDb,
  user: string,
  householdId: string,
  spoolId: string,
  opts: { content?: string; artifact?: Json; analysis?: Json | null; job?: Json; key?: string } = {},
) {
  const content = opts.content ?? `; test file ${randomUUID()}`;
  const submission: Json = {
    artifact: { sha256: sha256(content), original_filename: "benchy.gcode", size_bytes: content.length, format: "gcode", ...opts.artifact },
    job: { name: "Benchy", spool_id: spoolId, status: "queued", ...opts.job },
  };
  if (opts.analysis !== null) submission.analysis = analysisPayload(opts.analysis ?? {});
  return db.rpc<Json & { id: string; artifact_id: string; analysis_id: string; estimate_mg: number }>(user, "submit_print", {
    p_household: householdId,
    p_submission: submission,
    ...(opts.key ? { p_idempotency_key: opts.key } : {}),
  });
}
