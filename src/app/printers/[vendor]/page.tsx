import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/landing/site-chrome";
import { DIRECTORY, findVendor, firmwareName } from "@/lib/printers/directory";
import { absolute } from "@/lib/site";

export const dynamicParams = false;
export function generateStaticParams() {
  return DIRECTORY.map((v) => ({ vendor: v.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ vendor: string }> }): Promise<Metadata> {
  const v = findVendor((await params).vendor);
  if (!v) return {};
  return {
    title: `${v.name} 3D printers`,
    description: v.supportedModels
      ? `${v.supportedModels} ${v.name} printer models Spoolroom slices for in the browser, with nozzle sizes, build volume, firmware and materials.`
      : `${v.name} printers in Spoolroom's catalog and why they can't slice in the browser yet.`,
    alternates: { canonical: `/printers/${v.slug}` },
  };
}

export default async function VendorPage({ params }: { params: Promise<{ vendor: string }> }) {
  const v = findVendor((await params).vendor);
  if (!v) notFound();
  return (
    <>
      <JsonLd data={{ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "Printers", item: absolute("/printers") },
        { "@type": "ListItem", position: 2, name: v.name, item: absolute(`/printers/${v.slug}`) },
      ] }} />
      <section className="mx-auto max-w-6xl px-5 pt-12 pb-10 sm:px-8 md:pt-16">
        <nav className="text-[13px] text-muted" aria-label="Breadcrumb"><Link href="/printers" className="hover:text-ink">Printers</Link> <span aria-hidden>/</span> {v.name}</nav>
        <h1 className="mt-4 text-[40px] leading-[1.02] font-semibold tracking-[-0.03em] sm:text-[56px]">{v.name} printers</h1>
        <p className="mt-4 max-w-2xl text-[16px] text-ink-2">
          {v.supportedModels ? <>{v.supportedModels} of {v.models.length} models can slice in Studio ({v.supportedVariants} printer + nozzle combinations, all experimental).</> : <>None of these {v.models.length} models can slice in Studio yet; each one says why.</>}
        </p>
      </section>
      <section className="mx-auto max-w-6xl px-5 pb-20 sm:px-8">
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[640px] text-left text-[14px]" data-testid="vendor-models">
            <thead className="bg-surface text-[12px] text-muted">
              <tr><th className="px-5 py-3 font-medium">Model</th><th className="px-3 py-3 font-medium">Build volume</th><th className="px-3 py-3 font-medium">Nozzles</th><th className="px-3 py-3 font-medium">Firmware</th><th className="px-5 py-3 font-medium">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {v.models.map((m) => (
                <tr key={m.slug} className="hover:bg-surface/60">
                  <td className="px-5 py-3"><Link href={`/printers/${v.slug}/${m.slug}`} className="font-medium hover:text-accent">{m.name}</Link></td>
                  <td className="num px-3 py-3 text-ink-2">{m.volume.join(" × ")} mm</td>
                  <td className="num px-3 py-3 text-ink-2">{m.variants.filter((x) => !m.supported || x.status !== "unsupported").map((x) => x.nozzle).join(" · ")} mm</td>
                  <td className="px-3 py-3 text-ink-2">{firmwareName(m.firmware)}</td>
                  <td className="px-5 py-3">{m.supported ? <span className="rounded-full border border-line px-2 py-0.5 text-[12px] text-ink-2">Experimental</span> : <span className="text-[12.5px] text-muted">Not supported yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
