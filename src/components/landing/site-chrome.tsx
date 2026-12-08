import Link from "next/link";
import { GITHUB_URL } from "@/lib/site";

/** Header of the public site pages (landing, printer directory). */
export function SiteHeader({ signedIn = false }: { signedIn?: boolean }) {
  return (
    <header className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5 sm:px-8">
      <Link href="/" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight" aria-label="Spoolroom home">
        <span className="size-2.5 rounded-full bg-accent" aria-hidden />Spoolroom
      </Link>
      <nav className="ml-auto flex items-center gap-1 text-[13.5px]" aria-label="Site">
        <Link href="/printers" className="hidden rounded-full px-3 py-1.5 text-muted transition-colors hover:text-ink sm:inline" data-testid="nav-printers">Printers</Link>
        <Link href="/learn" className="hidden rounded-full px-3 py-1.5 text-muted transition-colors hover:text-ink sm:inline" data-testid="nav-learn">Learn</Link>
        <a href="/open-source" className="hidden rounded-full px-3 py-1.5 text-muted transition-colors hover:text-ink md:inline">Open source</a>
        <a href={signedIn ? "/dashboard" : "/login"} className="rounded-full px-3 py-1.5 text-muted transition-colors hover:text-ink">{signedIn ? "My Spoolroom" : "Sign in"}</a>
        <Link href="/slice" prefetch={false} className="ml-2 rounded-full bg-ink px-4 py-1.5 font-medium text-bg transition-opacity hover:opacity-90" data-testid="landing-launch-nav">Launch Studio</Link>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-8 text-[12.5px] text-muted sm:px-8">
        <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-accent" aria-hidden />Spoolroom</span>
        <Link href="/slice" prefetch={false} className="hover:text-ink">Studio</Link>
        <Link href="/printers" className="hover:text-ink">Printer compatibility</Link>
        <Link href="/learn" className="hover:text-ink">Learn</Link>
        <a href="/open-source" className="hover:text-ink">Open source</a>
        <a href={GITHUB_URL} className="hover:text-ink" rel="noreferrer">GitHub</a>
        <span className="ml-auto">Runs on your device.</span>
      </div>
    </footer>
  );
}

/** JSON-LD for search engines (static data only; never user input). */
export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
