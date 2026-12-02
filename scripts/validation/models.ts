/**
 * Reference models for the physical validation protocol (docs/PRINTER_VALIDATION.md), built from
 * axis-aligned boxes (closed, outward-facing). Written to tests/fixtures/models/validation/.
 *
 *   node --import tsx scripts/validation/models.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeBinaryStl } from "../../src/lib/mesh/stl";

type Box = [number, number, number, number, number, number]; // x0 y0 z0 x1 y1 z1

function boxes(list: Box[]): Float32Array {
  const out: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of list) {
    const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    for (const t of f) for (const i of t) out.push(...v[i]);
  }
  return new Float32Array(out);
}

export const VALIDATION_MODELS: Record<string, { boxes: Box[]; note: string }> = {
  "first-layer-60x60": { boxes: [[0, 0, 0, 60, 60, 0.24]], note: "One 0.24 mm layer, 60 × 60 mm" },
  "thin-walls": {
    // A 40 × 20 × 15 mm box divided by walls of 0.8, 1.2 and 2.0 mm (separate solids, touching the base).
    boxes: [[0, 0, 0, 40, 20, 1], [0, 0, 1, 0.8, 20, 15], [13, 0, 1, 14.2, 20, 15], [26, 0, 1, 28, 20, 15], [39.2, 0, 1, 40, 20, 15]],
    note: "Base plate with 0.8, 1.2, 2.0 and 0.8 mm walls, 15 mm tall",
  },
  "retraction-towers": { boxes: [[0, 0, 0, 5, 5, 30], [45, 0, 0, 50, 5, 30], [0, 0, 0, 50, 5, 0.6]], note: "Two 5 × 5 × 30 mm towers 40 mm apart on a thin base strip" },
  "bridge-30mm": { boxes: [[0, 0, 0, 10, 10, 15], [40, 0, 0, 50, 10, 15], [0, 0, 15, 50, 10, 17]], note: "Two 10 mm pillars with a 30 mm bridge, 2 mm thick" },
};

if (process.argv[1]?.endsWith("models.ts")) {
  const dir = join(process.cwd(), "tests/fixtures/models/validation");
  mkdirSync(dir, { recursive: true });
  for (const [name, m] of Object.entries(VALIDATION_MODELS)) {
    writeFileSync(join(dir, `${name}.stl`), writeBinaryStl(boxes(m.boxes), `spoolroom validation ${name}`));
    console.log(`wrote ${name}.stl — ${m.note}`);
  }
}
