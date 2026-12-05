/**
 * v1.9.0: the public printer compatibility directory and SEO surface. Static pages, no account,
 * no Supabase; a model page opens Studio with that printer selected.
 */
import { expect, test } from "@playwright/test";

test("directory → model page → Studio with the printer selected; robots, sitemap and metadata", async ({ page, request }) => {
  test.setTimeout(120_000);
  const supabase: string[] = [];
  page.on("request", (r) => { if (/supabase|:54321/.test(r.url())) supabase.push(r.url()); });

  await page.goto("/");
  await expect(page.getByTestId("landing-faq")).toBeVisible();
  await page.getByTestId("landing-printers").click();
  await expect(page).toHaveURL(/\/printers$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Does Spoolroom work with my printer?");
  await page.getByTestId("directory-search").fill("ender 3 v3 se");
  await page.getByTestId("directory-results").getByRole("link", { name: /Ender-3 V3 SE/ }).first().click();
  await expect(page.getByTestId("model-title")).toContainText("Ender-3 V3 SE");
  await expect(page.getByTestId("model-status")).toContainText("Experimental");
  await expect(page.getByTestId("model-specs")).toContainText("220 × 220 × 250 mm");
  expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(/\/printers\/creality\/ender-3-v3-se$/);
  expect(await page.locator('meta[property="og:image"]').getAttribute("content")).toMatch(/opengraph-image/);
  expect(await page.locator('script[type="application/ld+json"]').first().textContent()).toContain("BreadcrumbList");

  await page.getByTestId("model-open-studio").click();
  await expect(page).toHaveURL(/\/slice$/); // the link's parameter is consumed
  await expect(page.getByTestId("machine-button")).toContainText("Ender-3 V3 SE", { timeout: 30_000 });

  // An unsupported model says why and offers no Studio link.
  await page.goto("/printers/bambu-lab");
  const row = page.getByTestId("vendor-models").locator("tr", { hasText: "Not supported yet" }).first();
  await row.getByRole("link").click();
  await expect(page.getByTestId("model-status")).toContainText("Not supported yet");
  await expect(page.getByTestId("model-open-studio")).toHaveCount(0);

  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toMatch(/Disallow: \/dashboard/);
  expect(robots).toMatch(/Sitemap: .*\/sitemap\.xml/);
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/printers/creality/ender-3-v3-se</loc>");
  expect((sitemap.match(/<url>/g) ?? []).length).toBeGreaterThan(400);
  const og = await request.get("/opengraph-image");
  expect(og.headers()["content-type"]).toContain("image/png");
  // Private pages are not indexable.
  const login = await (await request.get("/login")).text();
  expect(login).toMatch(/<meta name="robots" content="noindex, nofollow"/);
  expect(supabase).toEqual([]);
});
