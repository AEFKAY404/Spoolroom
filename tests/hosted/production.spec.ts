/**
 * Hosted verification: runs against a deployed Spoolroom and its hosted Supabase project.
 *
 * It never creates accounts itself (production keeps email confirmation on). Supply five
 * existing, confirmed, *temporary* accounts — four household members and one outsider —
 * and delete them afterwards:
 *
 *   HOSTED_BASE_URL=https://<your-deployment> \
 *   HOSTED_SUPABASE_URL=https://<ref>.supabase.co \
 *   HOSTED_SUPABASE_PUBLISHABLE_KEY=sb_publishable_… \
 *   HOSTED_USERS='[{"email":"…","password":"…"}, … ×5]' \
 *   npx playwright test -c playwright.hosted.config.ts
 *
 * Accounting checks call the same RPCs the app calls, signed in as each member with the
 * publishable key (exactly what a browser can do). Everything happens inside one new
 * household, so real households are never touched.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { type Browser, type Page, type Request, devices, expect, test } from "@playwright/test";
import { type SupabaseClient, createClient } from "@supabase/supabase-js";

const URL_ = process.env.HOSTED_SUPABASE_URL!;
const KEY = process.env.HOSTED_SUPABASE_PUBLISHABLE_KEY!;
const USERS: { email: string; password: string }[] = JSON.parse(process.env.HOSTED_USERS ?? "[]");
const RUN = randomUUID().slice(0, 6);
const REAL = "tests/fixtures/gcode/real/prusaslicer/tee-pla-supports.gcode.gz";

test.describe.configure({ mode: "serial" });
test.skip(!process.env.HOSTED_BASE_URL || !URL_ || !KEY || USERS.length < 5, "hosted environment variables not set");

type Who = "a" | "b" | "c" | "d" | "x";
const idx: Record<Who, number> = { a: 0, b: 1, c: 2, d: 3, x: 4 };
const clients = {} as Record<Who, SupabaseClient>;
const ids = {} as Record<Who, string>;
let household = "";
let spool = "";
let printer = "";

async function rpc<T = unknown>(who: Who, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await clients[who].rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}
async function rpcError(who: Who, fn: string, args: Record<string, unknown>) {
  const { error } = await clients[who].rpc(fn, args);
  return error?.message ?? null;
}
async function quotas() {
  const { data, error } = await clients.a.from("member_spool_quotas").select("user_id, eligible, available_mg, reserved_mg, consumed_mg, waste_mg, loss_mg").eq("spool_id", spool);
  if (error) throw error;
  const by = (w: Who) => data!.find((r) => r.user_id === ids[w]);
  return { by, rows: data! };
}
async function avail(w: Who) {
  return Number((await quotas()).by(w)?.available_mg ?? 0);
}
async function ledgerOk() {
  const r = await rpc<{ ok: boolean }>("a", "verify_spool_ledger", { p_spool: spool });
  expect(r.ok, JSON.stringify(r)).toBe(true);
}
async function uiLogin(page: Page, who: Who) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(USERS[idx[who]].email);
  await page.getByLabel("Password", { exact: true }).fill(USERS[idx[who]].password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
async function newPage(browser: Browser, who: Who, mobile = false) {
  const ctx = await browser.newContext(mobile ? { ...devices["Pixel 7"] } : {});
  const page = await ctx.newPage();
  await uiLogin(page, who);
  // A fresh browser has no "current household" cookie; pick the test household the way
  // the household switcher does, so accounts that belong to several households work.
  if (household) await ctx.addCookies([{ name: "sr_household", value: household, url: process.env.HOSTED_BASE_URL! }]);
  return page;
}

test.beforeAll(async () => {
  for (const w of Object.keys(idx) as Who[]) {
    clients[w] = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await clients[w].auth.signInWithPassword(USERS[idx[w]]);
    if (error) throw new Error(`sign-in ${w}: ${error.message}`);
    ids[w] = data.user.id;
  }
});

test("1. admin creates the household, printer and a 1,000 g spool in the app", async ({ browser }) => {
  const page = await newPage(browser, "a");
  await page.goto("/onboarding?new=1");
  await page.getByLabel("Household name").fill(`Hosted test ${RUN}`);
  await page.getByLabel("Your printer").fill("Sovol SV06 (test)");
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page).toHaveURL(/\/filament\/new/);
  await page.getByLabel("Name", { exact: true }).fill(`Test PLA ${RUN}`);
  await page.getByLabel("Net filament").fill("1000");
  await page.getByRole("button", { name: "Add spool" }).click();
  await expect(page.getByRole("heading", { name: `Test PLA ${RUN}` })).toBeVisible();
  spool = page.url().split("/filament/")[1].split(/[?#]/)[0];
  await page.goto("/dashboard");
  await expect(page.locator("p.num").first()).toContainText("1,000");
  const { data } = await clients.a.from("households").select("id").eq("name", `Hosted test ${RUN}`).single();
  household = data!.id;
  printer = (await clients.a.from("printers").select("id").eq("household_id", household).single()).data!.id;
  await page.context().close();
});

test("2. invitation link → second member joins in the app; 500 g each", async ({ browser }) => {
  const page = await newPage(browser, "a");
  await page.goto("/household");
  await page.getByRole("button", { name: "Invite someone" }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  const link = (await page.getByTestId("invite-link").textContent())!;
  expect(link).toMatch(/^https:\/\/spoolroom\.vercel\.app\/join#[A-Za-z0-9_-]{20,}$/);
  const guest = await newPage(browser, "b");
  await guest.goto(link);
  await guest.getByRole("button", { name: new RegExp(`Join Hosted test ${RUN}`) }).click();
  await expect(guest).toHaveURL(/\/dashboard$/);
  await expect(guest.locator("p.num").first()).toContainText("500");
  await page.context().close();
  await guest.context().close();
});

test("3. four members: 250 g each; invitation tokens are single-use", async () => {
  for (const w of ["c", "d"] as Who[]) {
    const inv = await rpc<{ token: string }>("a", "create_invitation", { p_household: household });
    await rpc(w, "accept_invitation", { p_token: inv.token });
    expect(await rpcError("x", "accept_invitation", { p_token: inv.token })).toMatch(/INVITATION_INVALID/);
  }
  for (const w of ["a", "b", "c", "d"] as Who[]) expect(await avail(w)).toBe(250_000);
  await ledgerOk();
});

test("4. custom grams and percentage allocations (preview, then apply)", async () => {
  const s = (await clients.a.from("filament_spools").select("ledger_version").eq("id", spool).single()).data!;
  const targets = { [ids.a]: 400_000, [ids.b]: 200_000, [ids.c]: 200_000, [ids.d]: 100_000 };
  const preview = await rpc<{ unallocated_after_mg: number }>("a", "preview_allocation", { p_spool: spool, p_mode: "custom", p_targets: targets, p_holdback_mg: 0 });
  expect(preview.unallocated_after_mg).toBe(100_000);
  expect(await rpcError("b", "apply_allocation", { p_spool: spool, p_mode: "custom", p_targets: targets, p_holdback_mg: 0, p_expected_version: s.ledger_version })).toMatch(/Administrator/);
  await rpc("a", "apply_allocation", { p_spool: spool, p_mode: "custom", p_targets: targets, p_holdback_mg: 0, p_expected_version: s.ledger_version });
  expect([await avail("a"), await avail("b"), await avail("c"), await avail("d")]).toEqual([400_000, 200_000, 200_000, 100_000]);
  // A stale preview is rejected.
  expect(await rpcError("a", "apply_allocation", { p_spool: spool, p_mode: "equal", p_targets: null, p_holdback_mg: 0, p_expected_version: s.ledger_version })).toMatch(/STALE_PREVIEW/);

  const bp = { [ids.a]: 4000, [ids.b]: 2000, [ids.c]: 2000, [ids.d]: 2000 };
  await rpc("a", "apply_allocation", { p_spool: spool, p_mode: "percentage", p_targets: bp, p_holdback_mg: 0, p_expected_version: null });
  expect([await avail("a"), await avail("b"), await avail("c"), await avail("d")]).toEqual([400_000, 200_000, 200_000, 200_000]);
  await rpc("a", "apply_allocation", { p_spool: spool, p_mode: "equal", p_targets: null, p_holdback_mg: 0, p_expected_version: null });
  for (const w of ["a", "b", "c", "d"] as Who[]) expect(await avail(w)).toBe(250_000);
  await ledgerOk();
});

test("5. transfers (idempotent), Policy B keeps gifts when a member leaves, Policy A resets", async () => {
  await rpc("a", "set_redistribution_policy", { p_spool: spool, p_policy: "preserve_transfers" });
  const key = `hosted-transfer-${RUN}`;
  await rpc("a", "transfer_quota", { p_spool: spool, p_to: ids.b, p_amount_mg: 50_000, p_note: "gift", p_idempotency_key: key });
  await rpc("a", "transfer_quota", { p_spool: spool, p_to: ids.b, p_amount_mg: 50_000, p_note: "gift", p_idempotency_key: key });
  expect([await avail("a"), await avail("b")]).toEqual([200_000, 300_000]);
  expect(await rpcError("a", "transfer_quota", { p_spool: spool, p_to: ids.b, p_amount_mg: 900_000 })).toMatch(/INSUFFICIENT_QUOTA/);

  // D removed: the 1,000 g pool is re-split three ways, but B keeps the 50 g gift and A the cost of giving it.
  await rpc("a", "remove_member", { p_household: household, p_user: ids.d });
  const [a, b, c] = [await avail("a"), await avail("b"), await avail("c")];
  expect(a + b + c).toBe(1_000_000);
  // Integer milligrams split three ways: the largest-remainder rule gives one member 1 mg more.
  expect(Math.abs(b - c - 50_000)).toBeLessThanOrEqual(1);
  expect(Math.abs(c - a - 50_000)).toBeLessThanOrEqual(1);
  expect((await quotas()).by("d")?.eligible).toBe(false);

  // Policy A: D rejoins and everything is levelled equally.
  await rpc("a", "set_redistribution_policy", { p_spool: spool, p_policy: "reset" });
  const inv = await rpc<{ token: string }>("a", "create_invitation", { p_household: household });
  await rpc("d", "accept_invitation", { p_token: inv.token });
  for (const w of ["a", "b", "c", "d"] as Who[]) expect(await avail(w)).toBe(250_000);
  await ledgerOk();
});

function recordRequests(page: Page) {
  const seen: { url: string; method: string; body: Buffer | null }[] = [];
  page.on("request", (r: Request) => seen.push({ url: r.url(), method: r.method(), body: r.postDataBuffer() }));
  return seen;
}

test("6. local G-code analysis in the browser: only metadata is sent; reservation made", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await newPage(browser, "b");
  const sentinel = `SPOOLROOM-SENTINEL-${randomUUID()}`;
  const buffer = Buffer.concat([gunzipSync(readFileSync(REAL)), Buffer.from(`\n; ${sentinel}\n`)]);
  await page.goto("/register");
  await expect(page.getByText("Your file stays on your device")).toBeVisible();
  const seen = recordRequests(page);
  await page.getByTestId("file-input").setInputFiles({ name: "hosted-tee.gcode", mimeType: "text/plain", buffer });
  await expect(page.getByText("How the estimate is worked out")).toBeVisible();
  await page.getByLabel("Link to the original model (optional)").fill("https://www.printables.com/model/3161-3d-benchy");
  await page.getByRole("button", { name: /Add to queue/ }).click();
  await expect(page).toHaveURL(/\/queue/);
  for (const r of seen) {
    expect(r.url).not.toMatch(/\/storage\/v1\/object/);
    if (!r.body) continue;
    const t = r.body.toString("utf8");
    expect(t, `request to ${r.url}`).not.toContain(sentinel);
    expect(t).not.toMatch(/G1 X\d/);
    expect(r.body.length).toBeLessThan(64 * 1024);
  }
  expect(seen.some((r) => r.body?.toString("utf8").includes("sha256"))).toBe(true);
  const { data: job } = await clients.b.from("print_jobs").select("id, status, estimate_mg, estimate_origin, source_platform, artifact_id, analysis_id").eq("household_id", household).eq("name", "hosted-tee").single();
  expect(job!.status).toBe("queued");
  expect(job!.estimate_origin).toBe("browser_analysis");
  expect(job!.source_platform).toBe("printables");
  expect(Number((await quotas()).by("b")!.reserved_mg)).toBe(Number(job!.estimate_mg));
  const { data: art } = await clients.b.from("print_artifacts").select("file_size_bytes, content_sha256").eq("id", job!.artifact_id).single();
  expect(Number(art!.file_size_bytes)).toBe(buffer.length);
  expect(art!.content_sha256).toMatch(/^[0-9a-f]{64}$/);
  await ledgerOk();
  await page.context().close();
});

test("7. lifecycle: start + complete (measured), failed print, cancellation, retrospective, repeat", async () => {
  const { data: job } = await clients.b.from("print_jobs").select("id, estimate_mg").eq("household_id", household).eq("name", "hosted-tee").single();
  // Start, then a second start on the same printer is refused.
  await rpc("b", "start_print_job", { p_job: job!.id, p_printer: printer });
  const other = await rpc<{ id: string }>("c", "create_print_job", { p_household: household, p_job: { name: "busy check", spool_id: spool, printer_id: printer, manual_weight_g: 1, status: "queued" } });
  expect(await rpcError("c", "start_print_job", { p_job: other.id, p_printer: printer })).toMatch(/PRINTER_BUSY/);
  await rpc("c", "cancel_print_job", { p_job: other.id });
  // Someone else can't finish B's print.
  expect(await rpcError("c", "complete_print_job", { p_job: job!.id, p_actual_weight_g: 10 })).toMatch(/owner or an administrator/);
  const before = await avail("b");
  await rpc("b", "complete_print_job", { p_job: job!.id, p_actual_weight_g: 12.5, p_settlement_method: "measured" });
  const q = (await quotas()).by("b")!;
  expect(Number(q.consumed_mg)).toBe(12_500);
  expect(Number(q.reserved_mg)).toBe(0);
  expect(await avail("b")).toBe(before + Number(job!.estimate_mg) - 12_500);

  // Failed print: 30 g job fails at 50 % → 15 g waste.
  const f = await rpc<{ id: string }>("c", "create_print_job", { p_household: household, p_job: { name: "fails", spool_id: spool, printer_id: printer, manual_weight_g: 30, status: "queued" } });
  await rpc("c", "start_print_job", { p_job: f.id });
  await rpc("c", "fail_print_job", { p_job: f.id, p_mode: "percentage", p_percent: 50, p_reason: "spaghetti" });
  expect(Number((await quotas()).by("c")!.waste_mg)).toBe(15_000);

  // Cancellation releases the whole reservation.
  const cAvail = await avail("c");
  const k = await rpc<{ id: string }>("c", "create_print_job", { p_household: household, p_job: { name: "cancel me", spool_id: spool, manual_weight_g: 20, status: "queued" } });
  expect(await avail("c")).toBe(cAvail - 20_000);
  await rpc("c", "cancel_print_job", { p_job: k.id });
  expect(await avail("c")).toBe(cAvail);

  // Retrospective print.
  const r = await rpc<{ status: string; retrospective: boolean }>("d", "create_print_job", { p_household: household, p_job: { name: "printed last week", spool_id: spool, manual_weight_g: 5, status: "completed" } });
  expect(r.status).toBe("completed");
  expect(r.retrospective).toBe(true);

  // Repeat with previous settings: a new job reusing the analysis, recalculated for the spool.
  const rep = await rpc<{ id: string; repeat_of: string; analysis_id: string; status: string; estimate_mg: number }>("b", "repeat_print_job", { p_job: job!.id, p_status: "queued" });
  expect(rep.repeat_of).toBe(job!.id);
  expect(rep.analysis_id).toBeTruthy();
  expect(rep.status).toBe("queued");
  expect(Number(rep.estimate_mg)).toBe(Number(job!.estimate_mg));
  await rpc("b", "cancel_print_job", { p_job: rep.id });
  await ledgerOk();
});

test("8. insufficient filament is refused; admin settles an overage from the household", async () => {
  expect(await rpcError("d", "create_print_job", { p_household: household, p_job: { name: "too big", spool_id: spool, manual_weight_g: 2000, status: "queued" } })).toMatch(/INSUFFICIENT_QUOTA|between 0 and 20 kg/);
  const dAvail = await avail("d");
  expect(await rpcError("d", "create_print_job", { p_household: household, p_job: { name: "too big", spool_id: spool, manual_weight_g: dAvail / 1000 + 1, status: "queued" } })).toMatch(/INSUFFICIENT_QUOTA/);

  // D prints 200 g, it actually used 280 g (more than D has left): D asks, A approves.
  const j = await rpc<{ id: string }>("d", "create_print_job", { p_household: household, p_job: { name: "overage", spool_id: spool, printer_id: printer, manual_weight_g: 200, status: "queued" } });
  await rpc("d", "start_print_job", { p_job: j.id });
  const left = await avail("d");
  const used = 200_000 + left + 30_000;
  expect(await rpcError("d", "complete_print_job", { p_job: j.id, p_actual_weight_g: used / 1000 })).toMatch(/INSUFFICIENT_QUOTA_FOR_OVERAGE/);
  const req = await rpc<string>("d", "create_quota_request", { p_spool: spool, p_kind: "settlement", p_amount_mg: used, p_print_job: j.id, p_message: "used more than planned" });
  expect(await rpcError("b", "resolve_quota_request", { p_request: req, p_approve: true })).toMatch(/Administrator/);
  await rpc("a", "resolve_quota_request", { p_request: req, p_approve: true });
  const { data: done } = await clients.d.from("print_jobs").select("status, settled_mg").eq("id", j.id).single();
  expect(done!.status).toBe("completed");
  expect(Number(done!.settled_mg)).toBe(used);
  expect(await avail("d")).toBe(0);
  await ledgerOk();
});

test("9. physical weighing: a 4 g shortfall is shared proportionally and the books balance", async () => {
  const { data: s } = await clients.a.from("filament_spools").select("remaining_mg, ledger_version").eq("id", spool).single();
  const measured = (Number(s!.remaining_mg) - 4_000) / 1000;
  expect(await rpcError("b", "reconcile_spool", { p_spool: spool, p_measured_net_g: measured, p_measured_gross_g: null, p_strategy: "proportional" })).toMatch(/Administrator/);
  const r = await rpc<{ discrepancy_mg: number }>("a", "reconcile_spool", { p_spool: spool, p_measured_net_g: measured, p_measured_gross_g: null, p_strategy: "proportional", p_expected_version: s!.ledger_version });
  expect(Number(r.discrepancy_mg)).toBe(-4_000);
  const { rows } = await quotas();
  expect(rows.reduce((t, x) => t + Number(x.loss_mg), 0)).toBeLessThanOrEqual(4_000);
  const { data: s2 } = await clients.a.from("filament_spools").select("remaining_mg").eq("id", spool).single();
  expect(Number(s2!.remaining_mg)).toBe(Number(s!.remaining_mg) - 4_000);
  await ledgerOk();
});

test("10. private avatars: co-members can read, outsiders and anonymous users can't", async ({ browser }) => {
  const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d4944415478da63f8cfc0f01f0005000201" + "5a7f6b8c0000000049454e44ae426082", "hex");
  const path = `${ids.b}/avatar-${RUN}.png`;
  const up = await clients.b.storage.from("avatars").upload(path, png, { contentType: "image/png", upsert: true });
  expect(up.error).toBeNull();
  expect((await clients.c.storage.from("avatars").upload(`${ids.b}/evil.png`, png, { contentType: "image/png" })).error).not.toBeNull();
  await clients.b.from("profiles").update({ avatar_path: path }).eq("id", ids.b);
  expect((await clients.a.storage.from("avatars").createSignedUrl(path, 60)).error).toBeNull();
  expect((await clients.x.storage.from("avatars").createSignedUrl(path, 60)).error).not.toBeNull();
  const anon = createClient(URL_, KEY, { auth: { persistSession: false } });
  expect((await anon.storage.from("avatars").download(path)).error).not.toBeNull();
  const status = (p: Page, url: string) => p.evaluate((u) => fetch(u, { redirect: "manual" }).then((r) => (r.type === "opaqueredirect" ? 302 : r.status)), url);
  const pa = await newPage(browser, "a");
  // A co-member is redirected to a short-lived signed URL that serves the image.
  expect(await status(pa, `/api/avatars/${ids.b}`)).toBe(302);
  expect(await pa.evaluate((u) => fetch(u).then((r) => `${r.status} ${r.headers.get("content-type")}`), `/api/avatars/${ids.b}`)).toBe("200 image/png");
  const px = await newPage(browser, "x");
  expect(await status(px, `/api/avatars/${ids.b}`)).toBe(404);
  await clients.b.storage.from("avatars").remove([path]);
  await clients.b.from("profiles").update({ avatar_path: null }).eq("id", ids.b);
  await pa.context().close();
  await px.context().close();
});

test("11. another household can't see or change anything here", async ({ browser }) => {
  for (const table of ["households", "filament_spools", "print_jobs", "filament_ledger", "print_artifacts", "print_analysis", "household_members"]) {
    const { data, error } = await clients.x.from(table).select("*").eq(table === "households" ? "id" : "household_id", household);
    expect(error).toBeNull();
    expect(data, table).toHaveLength(0);
  }
  expect(await rpcError("x", "transfer_quota", { p_spool: spool, p_to: ids.x, p_amount_mg: 1_000 })).toMatch(/Not a member/);
  expect(await rpcError("x", "create_print_job", { p_household: household, p_job: { name: "x", spool_id: spool, manual_weight_g: 1, status: "queued" } })).toMatch(/Not a member/);
  expect(await rpcError("x", "create_invitation", { p_household: household })).toMatch(/Administrator/);
  // Direct table writes are not granted at all.
  expect((await clients.a.from("filament_ledger").insert({ household_id: household, spool_id: spool })).error).not.toBeNull();
  expect((await clients.a.from("filament_spools").update({ remaining_mg: 999_999_999 }).eq("id", spool)).error).not.toBeNull();
  // Anonymous visitors get nothing.
  const anon = createClient(URL_, KEY, { auth: { persistSession: false } });
  expect((await anon.from("households").select("id")).data ?? []).toHaveLength(0);
  // The outsider runs a household of their own (the realistic case).
  const xHousehold = await rpc<string>("x", "create_household", { p_name: `Outsider flat ${RUN}` });
  const px = await newPage(browser, "x");
  await px.context().addCookies([{ name: "sr_household", value: xHousehold, url: process.env.HOSTED_BASE_URL! }]);
  const res = await px.goto(`/filament/${spool}`);
  expect(res?.status()).toBe(404);
  await expect(px.getByText(`Test PLA ${RUN}`)).toHaveCount(0);
  await px.context().close();
});

test("12. mobile navigation on a phone-sized screen", async ({ browser }) => {
  const page = await newPage(browser, "c", true);
  const nav = page.getByRole("navigation", { name: "Primary" }).last();
  await expect(nav).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await nav.getByRole("link", { name: "Analyze G-code" }).click();
  await expect(page).toHaveURL(/\/register/);
  await nav.getByRole("button", { name: "More" }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("link", { name: "History" }).click();
  await expect(page).toHaveURL(/\/history/);
  await expect(page.getByText("hosted-tee").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await page.context().close();
});

test("13. HTTP basics: no secrets in the page, removed routes are gone", async ({ page }) => {
  const res = await page.goto("/login");
  expect(res?.status()).toBe(200);
  expect(await page.content()).not.toMatch(/sb_secret_|service_role/);
  const status = (u: string) => page.evaluate((x) => fetch(x, { redirect: "manual" }).then((r) => r.status), u);
  expect(await status("/api/maintenance/cleanup")).toBe(404);
  expect(await status("/api/uploads/sign")).toBe(404);
  expect(await status(`/api/files/${randomUUID()}`)).toBe(404);
});

test("14. sign-in: wrong password, session survives reload, password change, logout", async ({ browser }) => {
  const page = await newPage(browser, "c");
  await page.reload();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/settings");
  const pw = USERS[idx.c].password;
  const temp = `${pw}-changed`;
  await page.getByLabel("Current password").fill("definitely-wrong");
  await page.getByLabel("New password", { exact: true }).fill(temp);
  await page.getByLabel("Confirm new password").fill(temp);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your current password isn't right.")).toBeVisible();
  await page.getByLabel("Current password").fill(pw);
  await page.getByLabel("New password", { exact: true }).fill(temp);
  await page.getByLabel("Confirm new password").fill(temp);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed.")).toBeVisible();
  // Change it back so the account stays usable for the rest of the run.
  await page.getByLabel("Current password").fill(temp);
  await page.getByLabel("New password", { exact: true }).fill(pw);
  await page.getByLabel("Confirm new password").fill(pw);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed.")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/queue");
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Email").fill(USERS[idx.c].email);
  await page.getByLabel("Password", { exact: true }).fill("definitely-wrong");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("That email and password don't match.")).toBeVisible();
  await page.context().close();
});

test("15. registration: signed in immediately, straight to onboarding (needs Confirm email off)", async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices["Pixel 7"] });
  const page = await ctx.newPage();
  const email = process.env.HOSTED_SIGNUP_EMAIL ?? `hosted-signup-${RUN}@spoolroom.test`;
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Hosted Signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(`Signup-${randomUUID()}`);
  await page.getByLabel("Confirm password").fill(await page.getByLabel("Password", { exact: true }).inputValue());
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByText("Hi Hosted Signup")).toBeVisible();
  await ctx.close();
});
