import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, expectError } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

describe("printer profiles", () => {
  it("new printers default to the Sovol SV06's nominal 220 × 220 × 250 mm, 0.4 mm, front-left origin", async () => {
    const h = await db.household("Ada", ["Ben"], "Sovol SV06");
    const [p] = await db.sql<{ build_volume_mm: number[]; nozzle_diameter_mm: string; bed_origin: string }>(
      `select build_volume_mm, nozzle_diameter_mm, bed_origin from public.printers where id = $1`, [h.printerId]);
    expect(p.build_volume_mm).toEqual([220, 220, 250]);
    expect(Number(p.nozzle_diameter_mm)).toBe(0.4);
    expect(p.bed_origin).toBe("front_left");
  });

  it("administrators edit the profile; members and outsiders can't", async () => {
    const h = await db.household("Cleo", ["Dev"]);
    const other = await db.household("Mallory");
    const args = { p_printer: h.printerId, p_name: "SV06 Plus", p_model: "Sovol SV06 Plus", p_bed_x: 300, p_bed_y: 300, p_max_z: 340, p_nozzle_mm: 0.6, p_origin: "center" };
    await expectError(db.rpc(h.members.Dev, "update_printer_profile", args), "Administrator");
    await expectError(db.rpc(other.owner, "update_printer_profile", args), "Administrator");
    await db.rpc(h.owner, "update_printer_profile", args);
    const [p] = await db.sql<{ name: string; build_volume_mm: number[]; nozzle_diameter_mm: string; bed_origin: string }>(
      `select name, build_volume_mm, nozzle_diameter_mm, bed_origin from public.printers where id = $1`, [h.printerId]);
    expect(p).toMatchObject({ name: "SV06 Plus", build_volume_mm: [300, 300, 340], bed_origin: "center" });
    expect(Number(p.nozzle_diameter_mm)).toBe(0.6);
    // Members still can't write these columns directly.
    await expectError(db.as(h.members.Dev, (c) => c.query(`update public.printers set build_volume_mm = '{10,10,10}' where id = $1`, [h.printerId])), "permission denied");
  });

  it("rejects impossible profiles", async () => {
    const h = await db.household("Eve");
    const base = { p_printer: h.printerId, p_name: "P", p_model: null, p_bed_x: 220, p_bed_y: 220, p_max_z: 250, p_nozzle_mm: 0.4, p_origin: "front_left" };
    await expectError(db.rpc(h.owner, "update_printer_profile", { ...base, p_bed_x: 10 }), "Build volume");
    await expectError(db.rpc(h.owner, "update_printer_profile", { ...base, p_max_z: 5000 }), "Build volume");
    await expectError(db.rpc(h.owner, "update_printer_profile", { ...base, p_nozzle_mm: 3 }), "Nozzle");
    await expectError(db.rpc(h.owner, "update_printer_profile", { ...base, p_origin: "rear_right" }), "origin");
    await expectError(db.rpc(h.owner, "update_printer_profile", { ...base, p_name: "  " }), "name");
  });

  it("table constraints hold even for direct (service-level) writes, and the profile change is logged", async () => {
    const h = await db.household("Finn");
    for (const bad of ["{220,NULL,250}", "{220,220}", "{220,220,250,1}", "{{220,220,250}}", "{10,220,250}"]) {
      await expectError(db.sql(`update public.printers set build_volume_mm = $1 where id = $2`, [bad, h.printerId]), "printers_build_volume_valid");
    }
    await expectError(db.sql(`update public.printers set bed_origin = 'rear' where id = $1`, [h.printerId]), "check");
    await expectError(db.sql(`update public.printers set nozzle_diameter_mm = 0 where id = $1`, [h.printerId]), "printers_nozzle_valid");
    // NULLs (a printer without a stored size) stay allowed: Studio falls back to the SV06 default.
    await db.sql(`update public.printers set build_volume_mm = null, nozzle_diameter_mm = null where id = $1`, [h.printerId]);
    await db.rpc(h.owner, "update_printer_profile", { p_printer: h.printerId, p_name: "P", p_model: null, p_bed_x: 250, p_bed_y: 210, p_max_z: 220, p_nozzle_mm: 0.4, p_origin: "front_left" });
    const log = await db.sql<{ verb: string }>(`select verb from public.activity_log where household_id = $1 and verb = 'printer.profile_changed'`, [h.householdId]);
    expect(log).toHaveLength(1);
  });

  it("anonymous callers can't run the profile RPC", async () => {
    const h = await db.household("Gus");
    await expectError(db.as(null, (c) => c.query(`select public.update_printer_profile($1, 'x', null, 220, 220, 250, 0.4, 'front_left')`, [h.printerId])), "permission denied");
  });
});
