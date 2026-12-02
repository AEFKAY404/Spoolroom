/**
 * Collects the licence texts of every production dependency (from package-lock.json and
 * node_modules) into public/licenses/THIRD-PARTY-LICENSES.txt, served by the app and linked
 * from Settings → Open source. Runs before every build (npm "prebuild"). Dev-only and
 * optional platform packages that aren't installed are skipped (they aren't distributed).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const out = [];
const seen = new Set();
const entries = Object.entries(lock.packages).filter(([p, i]) => p && !i.dev).sort(([a], [b]) => a.localeCompare(b));
for (const [p] of entries) {
  const dir = join(root, p);
  if (!existsSync(join(dir, "package.json"))) continue; // optional package for another platform
  const pj = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const id = `${pj.name}@${pj.version}`;
  if (seen.has(id)) continue;
  seen.add(id);
  const files = readdirSync(dir).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f)).sort();
  const texts = files.map((f) => readFileSync(join(dir, f), "utf8").trim());
  const repo = typeof pj.repository === "string" ? pj.repository : pj.repository?.url;
  out.push(`${"=".repeat(78)}\n${id}\nLicense: ${pj.license ?? "see below"}${repo ? `\nSource: ${repo}` : ""}\n${"-".repeat(78)}\n${texts.length ? texts.join("\n\n") : "(no licence file in the package; licence field above)"}\n`);
}
const header = `Third-party software in Spoolroom (production dependencies)\nGenerated from package-lock.json by scripts/licenses/generate.mjs. See THIRD_PARTY_NOTICES.md for\nthe slicing engine, fonts, icons and profiles.\n\n`;
mkdirSync(join(root, "public", "licenses"), { recursive: true });
writeFileSync(join(root, "public", "licenses", "THIRD-PARTY-LICENSES.txt"), header + out.join("\n"));
// Spoolroom's own licence and notices, served by every deployment (they don't depend on the
// source repository being reachable).
writeFileSync(join(root, "public", "licenses", "LICENSE.txt"), readFileSync(join(root, "LICENSE"), "utf8"));
writeFileSync(join(root, "public", "licenses", "THIRD_PARTY_NOTICES.md"), readFileSync(join(root, "THIRD_PARTY_NOTICES.md"), "utf8"));
console.log(`licenses: ${out.length} packages → public/licenses/THIRD-PARTY-LICENSES.txt`);
