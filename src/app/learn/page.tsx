import type { Metadata } from "next";
import { JsonLd } from "@/components/landing/site-chrome";
import { LESSONS, LESSON_PATHS } from "@/studio/learn/lessons";
import { absolute } from "@/lib/site";

export const metadata: Metadata = {
  title: "Learn 3D printing",
  description: "Short, hands-on lessons in Spoolroom Studio: from your first slice to supports, calibration, multi-material printing and real slicing experiments. Free, in your browser, no account.",
  alternates: { canonical: "/learn" },
};

/**
 * The lesson library. Each lesson opens in Studio (a full page load, so Studio is cross-origin
 * isolated) in a practice workspace that never changes the visitor's own plate, projects or
 * settings. Progress is kept in their browser only.
 */
export default function LearnPage() {
  return (
    <>
      <JsonLd data={{ "@context": "https://schema.org", "@type": "Course", name: "Spoolroom Learn", description: "Hands-on 3D printing lessons in Spoolroom Studio", provider: { "@type": "Organization", name: "Spoolroom" }, url: absolute("/learn"), isAccessibleForFree: true }} />
      <section className="mx-auto max-w-6xl px-5 pt-14 pb-10 sm:px-8 md:pt-20">
        <p className="text-[13px] text-accent">Spoolroom Learn</p>
        <h1 className="mt-3 max-w-3xl text-[44px] leading-[1] font-semibold tracking-[-0.035em] sm:text-[60px]">Learn 3D printing by doing it.</h1>
        <p className="mt-6 max-w-2xl text-[17px] leading-relaxed text-ink-2">
          Short lessons that run in the real Studio, on practice models, with the real slicing engine. Each step finishes when you actually do it. Your own plate, projects and settings stay exactly as they are.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <a href="/slice#learn=studio-tour" className="inline-flex h-11 items-center rounded-xl bg-accent px-5 text-[14px] font-semibold text-accent-ink" data-testid="learn-start-tour">Start with the Studio tour</a>
          <a href="/slice" className="inline-flex h-11 items-center rounded-xl border border-line px-5 text-[14px] font-medium">Open Studio</a>
        </div>
        <p className="mt-4 text-[13px] text-muted">Free, in your browser, no account. Progress is saved on this device only.</p>
      </section>
      {LESSON_PATHS.map((path) => {
        const list = LESSONS.filter((l) => l.path === path.id && l.id !== "studio-tour");
        return (
          <section key={path.id} className="border-t border-line" aria-labelledby={`path-${path.id}`}>
            <div className="mx-auto max-w-6xl px-5 py-12 sm:px-8">
              <h2 id={`path-${path.id}`} className="text-[26px] font-semibold tracking-[-0.02em]">{path.title}</h2>
              <p className="mt-2 text-[15px] text-ink-2">{path.summary}</p>
              <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid={`learn-path-${path.id}`}>
                {list.map((l, i) => (
                  <li key={l.id}>
                    <a href={`/slice#learn=${l.id}`} className="block h-full rounded-2xl border border-line p-4 hover:bg-surface-2" data-testid={`learn-lesson-${l.id}`}>
                      <span className="num text-[12px] text-muted">{i + 1} · {l.minutes} min</span>
                      <span className="mt-1 block text-[16px] font-semibold">{l.title}</span>
                      <span className="mt-1 block text-[13.5px] text-ink-2">{l.objective}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        );
      })}
    </>
  );
}
