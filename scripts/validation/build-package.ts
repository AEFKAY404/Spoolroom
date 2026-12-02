/**
 * Builds the physical validation package (docs/PRINTER_VALIDATION.md): slices each stage's model
 * with the pinned engine and the stage's settings, runs Spoolroom's G-code checks and analysis,
 * and writes G-code + a review sheet per stage to dist/printer-validation/. Nothing is sent to a
 * printer — you review each file and print it yourself, supervised.
 *
 *   npm run engine:fetch && node --import tsx scripts/validation/build-package.ts
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyzeText } from "../../src/lib/gcode/analyzer";
import { importModel } from "../../src/lib/mesh/import";
import type { MeshAsset } from "../../src/lib/mesh/types";
import { validateGeneratedGcode } from "../../src/lib/slicing/gcode-validate";
import { defaultSettings, SV06_SLICING } from "../../src/lib/slicing/settings/presets";
import type { PrintSettings } from "../../src/lib/slicing/settings/schema";
import { VALIDATION_STAGES } from "../../src/lib/slicing/validation";
import { ENGINE_PRESENT, engineHost, onPlate, request } from "../../tests/engine/engine";

const out = join(process.cwd(), "dist/printer-validation");
const asset = (file: string): MeshAsset => {
  const path = join(process.cwd(), "tests/fixtures/models", file);
  const r = importModel(new Uint8Array(readFileSync(path)), file, { displayTriangles: 1e7, maxTriangles: 1e7, maxFileBytes: 1e9 });
  return { id: file, fileName: file, sha256: r.sha256, ...r.parts[0] } as MeshAsset;
};

const STAGES: { n: number; name: string; models: [string, number, number][]; over: Partial<PrintSettings> }[] = [
  // Stages 1–2 are the in-app validation prints: same models, same settings (src/lib/slicing/validation.ts).
  { n: 1, name: "first-layer", models: [["validation/first-layer-60x60.stl", 110, 110]], over: VALIDATION_STAGES[0].overrides },
  { n: 2, name: "calibration-cube", models: [["cube20-binary.stl", 110, 110]], over: VALIDATION_STAGES[1].overrides },
  { n: 3, name: "thin-walls", models: [["validation/thin-walls.stl", 110, 110]], over: { wallLoops: 2 } },
  { n: 4, name: "retraction", models: [["validation/retraction-towers.stl", 110, 110]], over: {} },
  { n: 5, name: "bridging", models: [["validation/bridge-30mm.stl", 110, 110]], over: {} },
  { n: 6, name: "supported-model", models: [["tee_overhang.stl", 110, 110]], over: { supportEnabled: true } },
  { n: 7, name: "multi-object-plate", models: [["cube20-binary.stl", 60, 60], ["cylinder30x40.stl", 160, 60], ["plate_60x40x3.stl", 110, 160]], over: {} },
];

async function main() {
  if (!ENGINE_PRESENT) throw new Error("Run `npm run engine:fetch` first.");
  mkdirSync(out, { recursive: true });
  const host = await engineHost();
  const sums: string[] = [];
  const index: string[] = ["# Spoolroom — SV06 validation package", "", `Engine: ${host.capabilities().engine.name} ${host.capabilities().engine.build}`, "", "**Experimental, unvalidated G-code. Review each sheet, then print supervised (docs/PRINTER_VALIDATION.md).**", "", "| # | Stage | File | Checks | Filament | Time | Layers |", "|---|---|---|---|---|---|---|"];
  for (const st of STAGES) {
    const objects = st.models.map(([f, x, y], i) => onPlate(asset(f), x, y, {}, `${st.name}-${i}`));
    const req = request(objects, st.over);
    const r = await host.slice(req);
    const text = new TextDecoder().decode(r.gcode);
    const a = analyzeText(text);
    const v = validateGeneratedGcode(text, SV06_SLICING, { ...defaultSettings(), ...st.over });
    const file = `${st.n}-${st.name}.gcode`;
    writeFileSync(join(out, file), text);
    sums.push(`${createHash("sha256").update(text).digest("hex")}  ${file}`);
    const start = text.split("\n").slice(0, text.split("\n").findIndex((l) => l.startsWith(";LAYER_CHANGE"))).filter((l) => /^[GMT]\d/.test(l)).join("\n");
    const lastLayer = text.lastIndexOf(";LAYER_CHANGE");
    const end = text.slice(text.indexOf("\n", text.indexOf("; EXECUTABLE_BLOCK_END") > 0 ? Math.max(0, text.lastIndexOf("M107", text.indexOf("; EXECUTABLE_BLOCK_END")) - 400) : lastLayer)).split("\n").filter((l) => /^[GMT]\d/.test(l)).slice(-14).join("\n");
    const sheet = [
      `# Stage ${st.n}: ${st.name}`, "",
      `Models: ${st.models.map(([f]) => f).join(", ")}`,
      `Settings changed from SV06 Standard PLA: ${JSON.stringify(st.over)}`,
      `Settings hash: ${r.settingsHash}`, "",
      `Spoolroom analysis: ${(a.filamentLengthMm ?? 0) / 1000} m filament, ${Math.round((a.durationS ?? 0) / 60)} min, ${a.layerCount} layers (slicer: ${a.slicerName} ${a.slicerVersion})`,
      `Engine reported: ${((r.engineReported.filamentLengthMm ?? 0) / 1000).toFixed(2)} m, ${Math.round((r.engineReported.printTimeS ?? 0) / 60)} min`, "",
      "## Automatic checks", ...v.checks.map((c) => `- [${c.status}] ${c.label}: ${c.detail}`), "",
      "## Start G-code (commands before the first layer)", "```", start, "```", "",
      "## End G-code (last commands)", "```", end, "```", "",
      "## Compare with your reference slicer before printing", "- Start/end sequence, temperatures, first-layer path in Studio Preview, layer count, filament and time.", "",
      "## Result (fill in)", "- Date:", "- Outcome:", "- Measurements / photos:", "",
    ].join("\n");
    writeFileSync(join(out, `${st.n}-${st.name}.md`), sheet);
    index.push(`| ${st.n} | ${st.name} | ${file} | ${v.blocking ? "**FAILED**" : v.checks.some((c) => c.status === "warn") ? "warnings" : "all pass"} | ${((a.filamentLengthMm ?? 0) / 1000).toFixed(2)} m | ${Math.round((a.durationS ?? 0) / 60)} min | ${a.layerCount} |`);
    console.log(`stage ${st.n} ${st.name}: ${v.blocking ? "FAILED checks" : "checks ok"}, ${a.layerCount} layers`);
  }
  writeFileSync(join(out, "README.md"), index.join("\n") + "\n");
  writeFileSync(join(out, "SHA256SUMS"), sums.join("\n") + "\n");
  console.log(`package: ${out}`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
