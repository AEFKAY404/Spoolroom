import { chromium } from "playwright"; import fs from "node:fs";
const [, , model, out] = process.argv; fs.copyFileSync(model, "model.stl");
const config = JSON.parse(fs.readFileSync("config.json", "utf8"));
const b = await chromium.launch(); const p = await b.newPage(); const logs = [];
p.on("console", (m) => logs.push(m.text())); p.on("pageerror", (e) => logs.push("PAGEERROR " + e.message));
await p.goto("http://localhost:8788/poc/page.html"); await p.waitForFunction(() => window.ready);
const r = await p.evaluate((c) => window.slice("/poc/model.stl", c), config);
if (r.ok) { fs.writeFileSync(out, r.gcode); delete r.gcode; console.log(JSON.stringify({ ...r, isolated: await p.evaluate(() => crossOriginIsolated), cores: await p.evaluate(() => navigator.hardwareConcurrency) })); }
else console.log(JSON.stringify(r), logs.slice(-15));
await b.close();
