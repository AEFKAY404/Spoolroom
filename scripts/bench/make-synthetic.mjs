#!/usr/bin/env node
// Writes the synthetic benchmark G-code files (NOT slicer output) for hardware testing:
//   node scripts/bench/make-synthetic.mjs 25 100     → prints the paths
import { copyFileSync } from "node:fs";
import { basename } from "node:path";
import { synth } from "./synth.mjs";
const out = process.env.OUT_DIR;
for (const mb of process.argv.slice(2).map(Number)) {
  const p = await synth(mb);
  if (out) copyFileSync(p, `${out}/${basename(p)}`);
  console.log(out ? `${out}/${basename(p)}` : p);
}
