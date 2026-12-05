import { SiteFooter, SiteHeader } from "@/components/landing/site-chrome";

/** The printer compatibility directory: static pages in the landing page's style. */
export default function PrintersLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="landing min-h-dvh" data-testid="printers-site">
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
    </div>
  );
}
