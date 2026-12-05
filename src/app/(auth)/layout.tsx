import type { Metadata } from "next";
import { Brand } from "@/components/shell/brand";

/** Account and household pages are private: never in search results. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="dot-field relative hidden overflow-hidden border-r border-line lg:flex lg:flex-col lg:justify-between lg:p-12">
        <Brand />
        <div>
          <p className="label mb-4">Shared 3D printing workspace</p>
          <p className="max-w-md text-[44px] leading-[1.02] font-semibold tracking-[-0.04em]">
            One printer.
            <br />
            Many makers.
            <br />
            <span className="text-accent">Every gram accounted for.</span>
          </p>
        </div>
        <div className="flex gap-10">
          {[
            ["1,000", "g per spool"],
            ["0.001", "g precision"],
            ["∞", "spools"],
          ].map(([v, l]) => (
            <div key={l}>
              <p className="num text-3xl">{v}</p>
              <p className="label mt-1">{l}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="flex flex-col justify-center px-5 py-10 sm:px-10">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-10 lg:hidden">
            <Brand />
          </div>
          {children}
          <p className="mt-10 text-center text-[12px] text-faint">
            {/* Document loads: the tools are cross-origin isolated. No account needed for them. */}
            <a href="/analyze" className="underline underline-offset-4" data-testid="auth-tools-link">Analyze G-code</a> · <a href="/slice" className="underline underline-offset-4">Slice STL</a> — no account needed
          </p>
          <p className="mt-2 text-center text-[12px] text-faint"><a href="/open-source" className="underline underline-offset-4">Open source</a> · AGPL-3.0</p>
        </div>
      </section>
    </main>
  );
}
