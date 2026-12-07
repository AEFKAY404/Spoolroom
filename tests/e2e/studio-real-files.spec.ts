/**
 * Real files through the real path: the file input → the real worker → the real parser → the
 * real renderer, asserting geometry (not just that a file was chosen):
 *  - STL/3MF/OBJ written by real exporters (Blender, OpenSCAD, PrusaSlicer;
 *    tests/fixtures/models/realworld/manifest.json) land on the plate with the exact triangle
 *    count and size, are drawn, and models that need repair are imported with warnings;
 *  - STL variants that real tools produce (binary header starting with "solid", a zero header,
 *    trailing bytes, BOM, upper-case ASCII, CRLF, degenerate triangles, wrong normals) and a
 *    file name with spaces and Unicode;
 *  - unreadable files are refused with a specific category, never a generic message;
 *  - real PrusaSlicer and OrcaSlicer G-code produces visible toolpaths, layer controls work and
 *    the slicer's metadata is extracted.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { type Page, expect, test } from "@playwright/test";
import { login, showLayers } from "./helpers";

type Snap = { meshes: { name: string; assetId: string }[]; jobs: { error: string | null; failure?: { category: string } | null }[] };
type PrepWin = {
  __spoolroomPrepare?: { getSnapshot(): Snap; assets: Map<string, { analysis: { triangles: number; size: number[]; openEdges: number }; warnings: string[] }> };
  __spoolroomStudio?: { engine: { diagnostics(): { triangles: number; extrudeSegments: number; visibleSegments: number; visibleLayers: [number, number] } } };
};

const manifest = JSON.parse(readFileSync("tests/fixtures/models/realworld/manifest.json", "utf8")) as { models: { file: string; format: string; triangles: number; sizeMm: number[]; needsRepair: boolean }[] };

async function openPrepare(page: Page) {
  await page.goto("/studio?mode=prepare");
  await page.waitForFunction(() => !!(window as unknown as PrepWin).__spoolroomPrepare);
}

/** Imports one file through the real file input and returns what landed on the plate. */
async function importFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  const before = await page.evaluate(() => (window as unknown as PrepWin).__spoolroomPrepare!.getSnapshot().meshes.length);
  await page.getByTestId("model-file-input").setInputFiles(file);
  // Studio first identifies the file (model or G-code) and only then starts the import, so "no
  // jobs" alone can also mean "not started yet": wait for a new object or a failed job.
  await expect.poll(() => page.evaluate((n) => {
    const s = (window as unknown as PrepWin).__spoolroomPrepare!.getSnapshot();
    return s.jobs.some((j) => j.error) ? "error" : s.jobs.length === 0 && s.meshes.length > n ? "done" : "busy";
  }, before), { timeout: 60_000 }).not.toBe("busy");
  return page.evaluate((n) => {
    const p = (window as unknown as PrepWin).__spoolroomPrepare!;
    const s = p.getSnapshot();
    const job = s.jobs.find((j) => j.error);
    const added = s.meshes.slice(n).map((m) => {
      const a = p.assets.get(m.assetId)!;
      return { name: m.name, triangles: a.analysis.triangles, size: a.analysis.size, openEdges: a.analysis.openEdges, warnings: a.warnings };
    });
    return { added, error: job?.error ?? null, category: job?.failure?.category ?? null };
  }, before);
}

const drawnTriangles = (page: Page) => page.evaluate(() => (window as unknown as PrepWin).__spoolroomStudio?.engine.diagnostics().triangles ?? 0);

test.describe("Studio imports real-world models", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "cleo@spoolroom.test");
    await openPrepare(page);
  });

  for (const m of manifest.models) {
    test(`${m.file} (${m.format}, ${m.triangles} triangles)`, async ({ page }) => {
      const r = await importFile(page, `tests/fixtures/models/realworld/${m.file}`);
      expect(r.error).toBeNull();
      expect(r.added).toHaveLength(1);
      const [a] = r.added;
      expect(a.triangles).toBe(m.triangles);
      a.size.forEach((v, i) => {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeCloseTo(m.sizeMm[i], 2); // never silently resized
      });
      if (m.needsRepair) {
        expect(a.openEdges).toBeGreaterThan(0);
        expect(a.warnings.join(" ")).toMatch(/not watertight/);
      }
      await expect(page.getByTestId("object-list").locator("li")).toHaveCount(1);
      await expect.poll(() => drawnTriangles(page), { timeout: 15_000 }).toBeGreaterThan(0);
    });
  }

  test("STL variants real tools produce, and a name with spaces and Unicode", async ({ page }) => {
    const tri = [0, 0, 0, 20, 0, 0, 0, 20, 0, 0, 0, 0, 0, 20, 0, 0, 0, 20, 0, 0, 0, 20, 0, 0, 0, 0, 20, 20, 0, 0, 0, 20, 0, 0, 0, 20];
    const binary = (header: Buffer, extra = 0, tris = tri, normal = [0, 0, 0]) => {
      const n = tris.length / 9;
      const b = Buffer.alloc(84 + n * 50 + extra);
      header.copy(b, 0, 0, Math.min(80, header.length));
      b.writeUInt32LE(n, 80);
      for (let t = 0; t < n; t++) {
        normal.forEach((v, k) => b.writeFloatLE(v, 84 + t * 50 + k * 4));
        for (let k = 0; k < 9; k++) b.writeFloatLE(tris[t * 9 + k], 84 + t * 50 + 12 + k * 4);
      }
      return b;
    };
    const ascii = (solid: string, eol = "\n") =>
      [`${solid} part`, ...Array.from({ length: tri.length / 9 }, (_, t) => [`  facet normal 0 0 0`, "    outer loop", ...[0, 1, 2].map((v) => `      vertex ${tri.slice(t * 9 + v * 3, t * 9 + v * 3 + 3).map((x) => x.toExponential(6)).join(" ")}`), "    endloop", "  endfacet"].join(eol)), `end${solid} part`].join(eol);
    const cases: [string, Buffer][] = [
      ["binary with a 'solid … facet' header.stl", binary(Buffer.from("solid exported by CAD facet normal header"))],
      ["binary with a zero header.stl", binary(Buffer.alloc(80))],
      ["binary with trailing bytes.stl", binary(Buffer.from("solid part"), 7)],
      ["ascii with BOM.stl", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ascii("solid"))])],
      ["ASCII UPPER CASE.stl", Buffer.from(ascii("SOLID").replace(/facet/g, "FACET").replace(/vertex/g, "VERTEX"))],
      ["ascii CRLF.stl", Buffer.from(ascii("solid", "\r\n"))],
      ["Bracket – piñata 🦇 v2.stl", binary(Buffer.alloc(80), 0, tri, [1, 1, 1])],
    ];
    for (const [name, buffer] of cases) {
      const r = await importFile(page, { name, mimeType: "model/stl", buffer });
      expect(r.error, name).toBeNull();
      expect(r.added, name).toHaveLength(1);
      expect(r.added[0].triangles, name).toBe(4);
      r.added[0].size.forEach((v) => expect(v, name).toBeCloseTo(20, 4));
    }
    const names = await page.evaluate(() => (window as unknown as PrepWin).__spoolroomPrepare!.getSnapshot().meshes.map((m) => m.name));
    expect(names).toContain("Bracket – piñata 🦇 v2");

    // Degenerate triangles are reported, not dropped silently, and the size is unchanged.
    const r = await importFile(page, { name: "degenerate.stl", mimeType: "model/stl", buffer: binary(Buffer.alloc(80), 0, [...tri, 5, 5, 0, 5, 5, 0, 5, 5, 0]) });
    expect(r.error).toBeNull();
    expect(r.added[0].triangles).toBe(5);
    expect(r.added[0].warnings.join(" ")).toMatch(/degenerate/);
    r.added[0].size.forEach((v) => expect(v).toBeCloseTo(20, 4));
  });

  test("unreadable files get a specific category and a diagnostic report without file data", async ({ page }) => {
    const cases: [string, Buffer, string][] = [
      ["zq-sample-1.stl", Buffer.alloc(0), "invalid-file"],
      ["zq-sample-2.stl", Buffer.concat([Buffer.alloc(80), Buffer.from([10, 0, 0, 0]), Buffer.alloc(20)]), "invalid-file"],
      ["zq-sample-3.stl", Buffer.from("these are my private notes, not a model ".repeat(20)), "invalid-file"],
    ];
    for (const [name, buffer, category] of cases) {
      const r = await importFile(page, { name, mimeType: "application/octet-stream", buffer });
      expect(r.category, name).toBe(category);
      const card = page.getByTestId("processing-failure").last();
      await expect(card).toHaveAttribute("data-category", category);
      await card.getByText("Technical details").click();
      const report = await card.getByTestId("diagnostic-report").textContent();
      expect(report).toContain(`category: ${category}`);
      expect(report).toContain(`${buffer.length} bytes`);
      expect(report).not.toContain(name.replace(/\.[^.]+$/, ""));
      expect(report).not.toContain("private notes");
      await page.getByRole("button", { name: "Dismiss" }).first().click();
    }
    // An unsupported format is refused before reading, with the category named.
    await page.getByTestId("model-file-input").setInputFiles({ name: "zq-sample-4.dxf", mimeType: "application/dxf", buffer: Buffer.from("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n") });
    // Since v1.5 Studio routes picked files itself (models to Prepare, G-code to Preview).
    await expect(page.getByTestId("import-notice")).toContainText("Unsupported file format");
    await expect(page.getByTestId("import-notice")).toContainText("Studio opens STL, OBJ and 3MF models and G-code");
    await expect.poll(() => page.evaluate(() => (window as unknown as PrepWin).__spoolroomPrepare!.getSnapshot().jobs.length)).toBe(0);
  });
});

test.describe("Studio previews real slicer G-code", () => {
  const files = [
    ["PrusaSlicer 2.7.2", "tests/fixtures/gcode/real/prusaslicer/cad-bracket-pla.gcode.gz", "prusaslicer"],
    ["OrcaSlicer 2.4.2", "tests/fixtures/gcode/real/orcaslicer/blender-suzanne-pla.gcode.gz", "orcaslicer"],
  ] as const;
  for (const [label, path, slicer] of files) {
    test(`${label}: visible toolpaths, layer controls, metadata`, async ({ page }) => {
      test.setTimeout(120_000);
      await login(page, "cleo@spoolroom.test");
      await page.goto("/studio");
      await page.waitForFunction(() => !!(window as unknown as PrepWin).__spoolroomStudio);
      await page.getByTestId("studio-file-input").setInputFiles({ name: path.split("/").pop()!.replace(/\.gz$/, ""), mimeType: "text/plain", buffer: gunzipSync(readFileSync(path)) });
      await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 90_000 });
      const d = () => page.evaluate(() => (window as unknown as PrepWin).__spoolroomStudio!.engine.diagnostics());
      await expect.poll(async () => (await d()).extrudeSegments).toBeGreaterThan(1000);
      const all = await d();
      expect(all.visibleSegments).toBeGreaterThan(0);
      expect(all.visibleLayers[1]).toBeGreaterThan(10);
      // The layer count from the file is shown; limiting the top layer draws fewer segments.
      const layerCount = Number(await page.getByTestId("inspector-layers").textContent());
      expect(layerCount).toBeGreaterThan(10);
      await showLayers(page, null, 5);
      await expect(page.getByTestId("layer-readout")).toHaveText(new RegExp(`Layer 5 / ${layerCount} · Z \\d+\\.\\d\\d mm`));
      await expect.poll(async () => (await d()).visibleLayers[1]).toBeLessThanOrEqual(5);
      expect((await d()).visibleSegments).toBeLessThan(all.visibleSegments);
      // The slicer and its own estimates are read from the file.
      await expect(page.getByTestId("studio")).toContainText(slicer === "prusaslicer" ? /PrusaSlicer/i : /OrcaSlicer/i);
    });
  }
});
