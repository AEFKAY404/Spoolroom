import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import catalog from "../../../profiles/catalog/index.json";
import { LayerHero } from "@/components/landing/layer-hero";
import { JsonLd, SiteFooter, SiteHeader } from "@/components/landing/site-chrome";
import { DIRECTORY } from "@/lib/printers/directory";
import { CATALOG_PIN } from "@/lib/printers/registry/pinned";
import { absolute, GITHUB_URL, SITE_DESCRIPTION } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: "Spoolroom — from model to print, in your browser" },
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
};

// The printer catalog, counted from the pinned index (experimental: passed Spoolroom's automatic
// test slices and safety checks; none is physically validated yet).
const experimental = (catalog as { entries: { vendor: string; status: string }[] }).entries.filter((e) => e.status !== "unsupported");
const COUNTS = {
  models: CATALOG_PIN.counts.experimentalModels,
  manufacturers: new Set(experimental.map((e) => e.vendor)).size,
  configurations: CATALOG_PIN.counts.experimentalVariants,
};

const STAGES = [
  { n: "01", title: "Prepare", text: "Drop in an STL, OBJ or 3MF and place it on a plate sized to your printer. See overhangs, let Auto orient suggest a better way up, and repair common mesh defects." },
  { n: "02", title: "Slice", text: "The slicing engine runs on your own device. Pick your printer — or add your own, or import your OrcaSlicer presets — then set quality, infill and supports." },
  { n: "03", title: "Inspect", text: "Walk through every layer and play the toolpath back. Colour it by feature, speed or flow." },
  { n: "04", title: "Analyze", text: "Open G-code from any slicer: print time, filament and layers, read from the file itself." },
  { n: "05", title: "Export", text: "Download G-code that has passed Spoolroom's safety checks, with clear notes on what's still experimental." },
];

const GITHUB = GITHUB_URL;

// A few well-known printers that slice here, linking into the directory.
const POPULAR = DIRECTORY.flatMap((v) => v.models.filter((m) => m.supported && m.popular).map((m) => ({ href: `/printers/${v.slug}/${m.slug}`, name: m.name }))).slice(0, 10);

const FAQ = [
  { q: "Is Spoolroom really free?", a: "Yes. Studio is free to use and open source. There's no account, no upload limit and no paid tier for slicing." },
  { q: "Are my models uploaded anywhere?", a: "No. Models are prepared, sliced and analyzed on your own device, in the browser. Nothing is uploaded — not your models and not your G-code." },
  { q: "Which printers does it support?", a: `${COUNTS.models} printer models from ${COUNTS.manufacturers} manufacturers, from OrcaSlicer's open profiles. Single-extruder Marlin and Klipper printers that aren't listed can be added as custom printers.` },
  { q: "Is the G-code safe to print?", a: "Every file passes Spoolroom's safety checks for your printer's build volume, firmware and temperatures. The printer profiles haven't been validated on physical printers yet, so downloads are marked experimental and you confirm before you print." },
  { q: "Can I open G-code from another slicer?", a: "Yes. Drop any G-code file into Studio to see print time, filament use and every layer, colour-coded by feature, speed or flow." },
];

export default async function Landing() {
  const signedIn = (await cookies()).getAll().some((c) => /^sb-[^-]+-auth-token(\.\d+)?$/.test(c.name) && c.value.length > 0);
  const launch = "inline-flex h-11 items-center rounded-full bg-accent px-6 text-[14.5px] font-semibold text-accent-ink transition-transform hover:-translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  return (
    <div className="landing min-h-dvh" data-testid="landing">
      <JsonLd data={{ "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Spoolroom", url: absolute("/"), applicationCategory: "DesignApplication", operatingSystem: "Web browser", description: SITE_DESCRIPTION, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }, license: "https://www.gnu.org/licenses/agpl-3.0.html" }} />
      <JsonLd data={{ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) }} />
      <SiteHeader signedIn={signedIn} />

      <main>
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pt-14 pb-20 sm:px-8 md:grid-cols-[1.05fr_1fr] md:pt-24 md:pb-28">
          <div className="landing-rise">
            <h1 className="text-[52px] leading-[0.98] font-semibold tracking-[-0.035em] sm:text-[76px]">From model<br />to print.</h1>
            <p className="mt-6 max-w-md text-[18px] leading-relaxed text-ink-2">A complete 3D printing workspace. Right in your browser.</p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Link href="/slice" prefetch={false} className={launch} data-testid="landing-launch">Launch Studio</Link>
              <a href={GITHUB} className="inline-flex h-11 items-center rounded-full px-5 text-[14.5px] font-medium text-ink-2 transition-colors hover:text-ink" rel="noreferrer">View source →</a>
            </div>
            <p className="mt-7 text-[13px] text-muted">No installation. No account. Free and open source.</p>
          </div>
          <div className="relative aspect-[5/4] w-full md:aspect-square" aria-hidden={false}>
            <div className="pointer-events-none absolute inset-[12%] rounded-full bg-[radial-gradient(closest-side,rgb(255_97_39/0.10),transparent)]" aria-hidden />
            <LayerHero />
          </div>
        </section>

        {/* One workspace */}
        <section className="border-t border-line" aria-labelledby="workflow">
          <div className="mx-auto grid max-w-6xl gap-12 px-5 py-24 sm:px-8 md:grid-cols-[0.8fr_1.2fr] md:py-32">
            <div className="md:sticky md:top-24 md:self-start">
              <h2 id="workflow" className="text-[34px] leading-[1.05] font-semibold tracking-[-0.025em] sm:text-[44px]">One workspace,<br />start to finish.</h2>
              <p className="mt-5 max-w-sm text-[15.5px] leading-relaxed text-muted">Open a file and Studio knows what to do with it: a model goes to Prepare, G-code goes straight to Preview.</p>
            </div>
            <ol className="divide-y divide-line border-y border-line">
              {STAGES.map((s) => (
                <li key={s.n} className="grid grid-cols-[3.5rem_1fr] gap-4 py-7">
                  <span className="num pt-1 text-[13px] text-accent">{s.n}</span>
                  <div>
                    <h3 className="text-[21px] font-semibold tracking-tight">{s.title}</h3>
                    <p className="mt-1.5 max-w-lg text-[15px] leading-relaxed text-muted">{s.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Printers */}
        <section className="border-t border-line" aria-labelledby="printers">
          <div className="mx-auto max-w-6xl px-5 py-24 sm:px-8 md:py-32">
            <h2 id="printers" className="max-w-2xl text-[34px] leading-[1.05] font-semibold tracking-[-0.025em] sm:text-[44px]">Profiles for the printers people actually own.</h2>
            <dl className="mt-14 grid gap-10 sm:grid-cols-3" data-testid="landing-counts">
              {([[COUNTS.models, "printer models"], [COUNTS.manufacturers, "manufacturers"], [COUNTS.configurations, "printer and nozzle configurations"]] as const).map(([n, label]) => (
                <div key={label} className="border-t border-line-strong pt-5">
                  <dt className="sr-only">{label}</dt>
                  <dd className="num text-[56px] leading-none font-medium tracking-[-0.04em] sm:text-[72px]">{n}</dd>
                  <dd className="mt-3 text-[14.5px] text-muted">{label}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-12 flex flex-wrap items-center gap-2" data-testid="landing-popular">
              {POPULAR.map((p) => <Link key={p.href} href={p.href} className="rounded-full border border-line px-3 py-1.5 text-[13.5px] text-ink-2 transition-colors hover:border-accent hover:text-ink">{p.name}</Link>)}
              <Link href="/printers" className="ml-1 px-2 py-1.5 text-[13.5px] font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-accent" data-testid="landing-printers">Find your printer →</Link>
            </div>
            <p className="mt-8 max-w-2xl text-[14px] leading-relaxed text-muted">
              Built from OrcaSlicer&apos;s open printer profiles. Every listed configuration passes Spoolroom&apos;s automatic test slices and safety checks, but none has been validated on a physical printer yet — so they&apos;re marked experimental, and Studio asks you to confirm before you download.
            </p>
          </div>
        </section>

        {/* Privacy */}
        <section className="border-t border-line" aria-labelledby="privacy">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-24 sm:px-8 md:grid-cols-2 md:py-32">
            <h2 id="privacy" className="text-[34px] leading-[1.05] font-semibold tracking-[-0.025em] sm:text-[44px]">Your files<br />stay yours.</h2>
            <div className="space-y-5 text-[16px] leading-relaxed text-ink-2">
              <p>Models are prepared, sliced and analyzed on your own device. Nothing is uploaded — not your models, not your G-code.</p>
              <p className="text-muted">Studio works without an account. Close the tab and your files are gone from the page; they never left your computer.</p>
            </div>
          </div>
        </section>

        {/* Open source */}
        <section className="border-t border-line" aria-labelledby="source">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-24 sm:px-8 md:grid-cols-2 md:py-32">
            <h2 id="source" className="text-[34px] leading-[1.05] font-semibold tracking-[-0.025em] sm:text-[44px]">Open source.<br />Free to use.</h2>
            <div className="space-y-5 text-[16px] leading-relaxed text-ink-2">
              <p>Every line of Spoolroom is public: read it, build it, change it.</p>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-[14.5px]">
                <a href={GITHUB} className="font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-accent" rel="noreferrer">github.com/AEFKAY404/Spoolroom</a>
                <a href="/open-source" className="text-muted underline decoration-line underline-offset-4 hover:text-ink">Licences and corresponding source</a>
              </div>
            </div>
          </div>
        </section>

        {/* Questions */}
        <section className="border-t border-line" aria-labelledby="faq">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-24 sm:px-8 md:grid-cols-[0.8fr_1.2fr] md:py-32">
            <h2 id="faq" className="text-[34px] leading-[1.05] font-semibold tracking-[-0.025em] sm:text-[44px]">Questions</h2>
            <div className="divide-y divide-line border-y border-line" data-testid="landing-faq">
              {FAQ.map((f) => (
                <details key={f.q} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-medium">
                    {f.q}<span className="text-muted transition-transform group-open:rotate-45" aria-hidden>+</span>
                  </summary>
                  <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-muted">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final call */}
        <section className="border-t border-line">
          <div className="mx-auto flex max-w-6xl flex-col items-start gap-8 px-5 py-28 sm:px-8 md:flex-row md:items-end md:justify-between md:py-36">
            <h2 className="text-[44px] leading-[1] font-semibold tracking-[-0.035em] sm:text-[64px]">Open a file.<br /><span className="text-muted">Studio does the rest.</span></h2>
            <Link href="/slice" prefetch={false} className={launch} data-testid="landing-launch-final">Launch Studio</Link>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
