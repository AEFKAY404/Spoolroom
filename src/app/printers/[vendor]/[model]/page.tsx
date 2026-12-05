import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/landing/site-chrome";
import { DIRECTORY, findModel, firmwareName } from "@/lib/printers/directory";
import { absolute } from "@/lib/site";

export const dynamicParams = false;
export function generateStaticParams() {
  return DIRECTORY.flatMap((v) => v.models.map((m) => ({ vendor: v.slug, model: m.slug })));
}

type P = { params: Promise<{ vendor: string; model: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const p = await params;
  const f = findModel(p.vendor, p.model);
  if (!f) return {};
  const { model: m } = f;
  const nozzles = m.variants.filter((x) => x.status !== "unsupported").map((x) => x.nozzle);
  return {
    title: `${m.name} — slicer profile and compatibility`,
    description: m.supported
      ? `Slice for the ${m.name} in your browser: ${nozzles.join(", ")} mm nozzles, ${m.volume.join(" × ")} mm build volume, ${firmwareName(m.firmware)}, ${m.materials.join(", ")}. Free, no installation.`
      : `The ${m.name} can't slice in Spoolroom's browser slicer yet: ${m.reasons[0] ?? "not supported"}.`,
    alternates: { canonical: `/printers/${p.vendor}/${p.model}` },
  };
}

export default async function ModelPage({ params }: P) {
  const p = await params;
  const f = findModel(p.vendor, p.model);
  if (!f) notFound();
  const { vendor: v, model: m } = f;
  const ok = m.variants.filter((x) => x.status !== "unsupported");
  const bad = m.variants.filter((x) => x.status === "unsupported");
  const open = ok.find((x) => Math.abs(x.nozzle - 0.4) < 1e-6) ?? ok[0];
  const others = v.models.filter((x) => x !== m && x.supported).slice(0, 6);
  return (
    <>
      <JsonLd data={{ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "Printers", item: absolute("/printers") },
        { "@type": "ListItem", position: 2, name: v.name, item: absolute(`/printers/${v.slug}`) },
        { "@type": "ListItem", position: 3, name: m.name, item: absolute(`/printers/${v.slug}/${m.slug}`) },
      ] }} />
      <section className="mx-auto max-w-6xl px-5 pt-12 pb-12 sm:px-8 md:pt-16">
        <nav className="text-[13px] text-muted" aria-label="Breadcrumb"><Link href="/printers" className="hover:text-ink">Printers</Link> <span aria-hidden>/</span> <Link href={`/printers/${v.slug}`} className="hover:text-ink">{v.name}</Link></nav>
        <h1 className="mt-4 text-[40px] leading-[1.02] font-semibold tracking-[-0.03em] sm:text-[60px]" data-testid="model-title">{m.name}</h1>
        <p className="mt-4 flex flex-wrap items-center gap-3 text-[15px]" data-testid="model-status">
          {m.supported
            ? <><span className="rounded-full border border-accent/50 px-2.5 py-0.5 text-[13px] text-ink">Experimental</span><span className="text-ink-2">Slices in Studio in your browser. Passed automatic test slices and safety checks; not yet validated on a physical printer.</span></>
            : <><span className="rounded-full border border-line px-2.5 py-0.5 text-[13px] text-muted">Not supported yet</span><span className="text-ink-2">{m.reasons[0] ?? "This printer can't slice in Studio yet."}</span></>}
        </p>
        {open && (
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href={`/slice?printer=${encodeURIComponent(open.id)}`} prefetch={false} className="inline-flex h-11 items-center rounded-full bg-accent px-6 text-[14.5px] font-semibold text-accent-ink" data-testid="model-open-studio">Slice for the {m.name}</Link>
            <span className="text-[13px] text-muted">Opens Studio with this printer ({open.nozzle} mm nozzle) selected.</span>
          </div>
        )}
      </section>
      <section className="border-t border-line">
        <div className="mx-auto grid max-w-6xl gap-12 px-5 py-14 sm:px-8 md:grid-cols-2">
          <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-[15px]" data-testid="model-specs">
            <dt className="text-muted">Manufacturer</dt><dd>{v.name}</dd>
            <dt className="text-muted">Build volume</dt><dd className="num">{m.volume[0]} × {m.volume[1]} × {m.volume[2]} mm</dd>
            <dt className="text-muted">Firmware</dt><dd>{firmwareName(m.firmware)}</dd>
            <dt className="text-muted">Nozzles</dt><dd className="num">{(ok.length ? ok : m.variants).map((x) => `${x.nozzle} mm`).join(", ")}</dd>
            {m.supported && <><dt className="text-muted">Materials</dt><dd>{m.materials.join(", ")}</dd></>}
            <dt className="text-muted">Profile source</dt><dd>OrcaSlicer&apos;s open printer profiles</dd>
          </dl>
          <div className="text-[14.5px] leading-relaxed text-ink-2">
            {m.supported ? (
              <>
                <h2 className="text-[18px] font-semibold text-ink">What works</h2>
                <p className="mt-2">Prepare models on a plate sized to this printer, choose its print profiles and materials, slice on your own device and preview every layer. Generated G-code is checked against this printer&apos;s build volume, firmware and start code before you can download it.</p>
                <p className="mt-3 text-muted">Experimental means no one has confirmed a print on this machine with Spoolroom yet: check the first layers when you try it.</p>
              </>
            ) : (
              <>
                <h2 className="text-[18px] font-semibold text-ink">Why not yet</h2>
                <ul className="mt-2 list-disc pl-5">{m.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                <p className="mt-3 text-muted">You can still preview G-code from your usual slicer in Studio, or set the printer up as a custom printer if it&apos;s a single-extruder Marlin or Klipper machine.</p>
              </>
            )}
            {m.supported && bad.length > 0 && (
              <p className="mt-3 text-muted">Not supported: {bad.map((x) => `${x.nozzle} mm`).join(", ")} nozzle{bad.length === 1 ? "" : "s"} ({bad[0].reasons[0] ?? "see the selector in Studio"}).</p>
            )}
          </div>
        </div>
      </section>
      {others.length > 0 && (
        <section className="border-t border-line">
          <div className="mx-auto max-w-6xl px-5 py-12 sm:px-8">
            <h2 className="text-[18px] font-semibold">More {v.name} printers</h2>
            <ul className="mt-4 flex flex-wrap gap-2">
              {others.map((o) => <li key={o.slug}><Link href={`/printers/${v.slug}/${o.slug}`} className="inline-flex rounded-full border border-line px-3 py-1.5 text-[13.5px] hover:border-accent">{o.name}</Link></li>)}
            </ul>
          </div>
        </section>
      )}
    </>
  );
}
