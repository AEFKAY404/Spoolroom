import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/landing/site-chrome";
import { CATALOG_INFO, DIRECTORY } from "@/lib/printers/directory";
import { absolute } from "@/lib/site";
import { PrinterSearch, type SearchItem } from "./printer-search";

const supportedModels = DIRECTORY.reduce((n, v) => n + v.supportedModels, 0);
const supportedVariants = DIRECTORY.reduce((n, v) => n + v.supportedVariants, 0);
const vendorsWithSupport = DIRECTORY.filter((v) => v.supportedModels > 0).length;

export const metadata: Metadata = {
  title: "3D printer compatibility",
  description: `Which 3D printers Spoolroom can slice for in the browser: ${supportedModels} models from ${vendorsWithSupport} manufacturers, with nozzles, build volume, firmware and materials for each.`,
  alternates: { canonical: "/printers" },
};

export default function PrintersPage() {
  const items: SearchItem[] = DIRECTORY.flatMap((v) => v.models.map((m) => ({
    href: `/printers/${v.slug}/${m.slug}`, name: m.name, vendor: v.name, supported: m.supported,
    nozzles: m.variants.filter((x) => !m.supported || x.status !== "unsupported").map((x) => x.nozzle).join(" · ") + " mm",
  })));
  return (
    <>
      <JsonLd data={{ "@context": "https://schema.org", "@type": "CollectionPage", name: "3D printer compatibility", url: absolute("/printers"), about: "3D printer profiles supported by Spoolroom's in-browser slicer" }} />
      <section className="mx-auto max-w-6xl px-5 pt-14 pb-16 sm:px-8 md:pt-20">
        <p className="text-[13px] text-accent">Printer compatibility</p>
        <h1 className="mt-3 max-w-3xl text-[44px] leading-[1] font-semibold tracking-[-0.035em] sm:text-[64px]">Does Spoolroom work with my printer?</h1>
        <p className="mt-6 max-w-2xl text-[17px] leading-relaxed text-ink-2">
          Studio slices for <b className="font-semibold text-ink">{supportedModels} printer models</b> from {vendorsWithSupport} manufacturers — {supportedVariants} printer and nozzle combinations — using OrcaSlicer {CATALOG_INFO.upstreamTag}&apos;s open profiles.
        </p>
        <div className="mt-9 max-w-2xl"><PrinterSearch items={items} /></div>
        <p className="mt-6 max-w-2xl text-[13.5px] leading-relaxed text-muted">
          Every listed configuration passed Spoolroom&apos;s automatic test slices and G-code safety checks. None has been validated on a physical printer yet, so all are marked experimental. Printer not listed? Create a custom printer in Studio or import your OrcaSlicer presets.
        </p>
      </section>
      <section className="border-t border-line" aria-labelledby="manufacturers">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
          <h2 id="manufacturers" className="text-[26px] font-semibold tracking-[-0.02em]">Manufacturers</h2>
          <ul className="mt-8 grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3" data-testid="directory-vendors">
            {DIRECTORY.map((v) => (
              <li key={v.slug} className="border-t border-line">
                <Link href={`/printers/${v.slug}`} className="flex items-baseline justify-between gap-4 py-3.5 hover:text-accent">
                  <span className="text-[15.5px] font-medium">{v.name}</span>
                  <span className="num text-[12.5px] text-muted">{v.supportedModels ? `${v.supportedModels} of ${v.models.length} models` : `${v.models.length} not yet supported`}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}
