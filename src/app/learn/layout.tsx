import { SiteFooter, SiteHeader } from "@/components/landing/site-chrome";

/** Spoolroom Learn's library: a static page in the landing page's style. Lessons run in Studio. */
export default function LearnLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="learn-world min-h-dvh" data-testid="learn-site">
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
    </div>
  );
}
