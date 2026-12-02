import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apportion } from "../../src/lib/accounting/apportion";
import { estimateMassMg } from "../../src/lib/gcode/estimate";
import { TestDb } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

describe("TypeScript mirrors match the authoritative SQL", () => {
  it("apportion()", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 20_000_000 }), fc.array(fc.integer({ min: 0, max: 20_000 }), { minLength: 1, maxLength: 8 }), async (amount, weights) => {
        const [row] = await db.sql<{ parts: number[] }>(`select private.apportion($1::bigint, $2::bigint[]) as parts`, [amount, weights]);
        expect(row.parts.map(Number)).toEqual(apportion(amount, weights));
      }),
      { numRuns: 150 },
    );
  });

  it("estimate_mass()", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          length: fc.option(fc.integer({ min: 1, max: 100_000_000 }).map((n) => n / 1000)),
          volume: fc.option(fc.integer({ min: 1, max: 100_000_000 }).map((n) => n / 1000)),
          mass: fc.option(fc.integer({ min: 1, max: 2_000_000 })),
          source: fc.constantFrom("metadata" as const, "extrusion" as const),
          method: fc.constantFrom("metadata_mass", "metadata_length", "metadata_volume", "extrusion"),
          diameter: fc.constantFrom(1.75, 2.85, 1.8),
          density: fc.integer({ min: 900, max: 1600 }).map((n) => n / 1000),
        }),
        async (r) => {
          const analysis = {
            method: r.method,
            filament_length_mm: r.length,
            length_source: r.length === null ? null : r.source,
            filament_volume_mm3: r.volume,
            reported_mass_mg: r.mass,
          };
          const [row] = await db.sql<{ mass_mg: number | null; method: string | null; flags: string[] }>(
            `select e.* from private.estimate_mass(
               jsonb_populate_record(null::public.print_analysis, $1::jsonb), $2::numeric, $3::numeric) e`,
            [JSON.stringify(analysis), r.diameter, r.density],
          );
          const ts = estimateMassMg(analysis, r.diameter, r.density);
          expect({ mass: row.mass_mg, method: row.method, flags: row.flags }).toEqual({ mass: ts.massMg, method: ts.method, flags: ts.flags });
        },
      ),
      { numRuns: 200 },
    );
  });
});
