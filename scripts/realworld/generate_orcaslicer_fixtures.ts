/**
 * REAL OrcaSlicer 2.4.2 output (OrcaWasm wasm-v2.4.2-patch29, the engine Spoolroom serves, run
 * in Node through the same OrcaHost the browser worker uses, with the pinned SHA-256 checked)
 * for tests/fixtures/gcode/real/orcaslicer/. Needs the engine fetched (npm run engine:fetch).
 *   npx tsx scripts/realworld/generate_orcaslicer_fixtures.ts
 */
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import {
  ENGINE_PRESENT,
  model,
  onPlate,
  slice,
} from "../../tests/engine/engine";

const OUT = "tests/fixtures/gcode/real/orcaslicer";
if (!ENGINE_PRESENT)
  throw new Error("engine not fetched: npm run engine:fetch");

const jobs = [
  {
    name: "cad-bracket-pla",
    file: "realworld/openscad-bracket-binary.stl",
    over: { infillDensity: 20 },
    features: ["CAD part", "holes", "fillet"],
  },
  {
    name: "blender-suzanne-pla",
    file: "realworld/blender-suzanne-subsurf2-binary.stl",
    over: { infillDensity: 15 },
    features: ["organic mesh", "open edges"],
  },
];
async function main() {
  for (const j of jobs) {
    const { text } = await slice([onPlate(model(j.file), 110, 110)], j.over);
    writeFileSync(`${OUT}/${j.name}.gcode.gz`, gzipSync(text, { level: 9 }));
    writeFileSync(
      `${OUT}/${j.name}.json`,
      `${JSON.stringify(
        {
          provenance: "real-slicer-ci",
          provenanceNote:
            "Sliced by OrcaSlicer 2.4.2 (OrcaWasm wasm-v2.4.2-patch29-multithreaded, the engine Spoolroom serves) in the Spoolroom CI container, Sovol SV06 settings from Spoolroom's Standard PLA preset.",
          slicer: "OrcaSlicer",
          printer: "Sovol SV06 (0.4 mm nozzle)",
          printProfile: "Spoolroom Standard (0.20 mm)",
          filamentProfile: "Spoolroom PLA",
          material: "PLA",
          diameterMm: 1.75,
          densityGcm3: 1.24,
          features: j.features,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`  ${j.name}: ${(text.length / 1e6).toFixed(1)} MB`);
  }
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
