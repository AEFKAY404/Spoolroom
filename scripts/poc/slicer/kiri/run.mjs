import { chromium } from "playwright"; import fs from "node:fs";
const [, , model, out] = process.argv;
fs.copyFileSync(model, "model.stl");
const profile = JSON.parse(fs.readFileSync("profile-sv06.json", "utf8"));
const b = await chromium.launch(); const p = await b.newPage();
const logs = []; p.on("console", m => logs.push(m.text())); p.on("pageerror", e => logs.push("PAGEERROR " + e.message));
await p.goto("http://localhost:8787/poc/page.html"); await p.waitForFunction(() => window.ready, null, { timeout: 30000 });
const r = await p.evaluate(async (pr) => window.slice("/poc/model.stl", pr), profile).catch(e => ({ error: String(e) }));
if (r.gcode) { fs.writeFileSync(out, r.gcode); console.log(JSON.stringify({ bytes: r.gcode.length, lines: r.gcode.split("\n").length, ms: r.ms, events: r.events, isolated: await p.evaluate(() => crossOriginIsolated) })); }
else console.log(JSON.stringify(r), logs.slice(-20));
await b.close();
