import type { Metadata } from "next";
import { JsonLd } from "@/components/landing/site-chrome";
import { LESSONS } from "@/studio/learn/lessons";
import { LearnWorld } from "@/components/learn/learn-world";
import { absolute } from "@/lib/site";

export const metadata: Metadata = {
  title: "Learn 3D printing — little lessons, big things to make",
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
      <JsonLd data={{ "@context": "https://schema.org", "@type": "Course", name: "Spoolroom Learn", description: "Hands-on 3D printing lessons in Spoolroom Studio", provider: { "@type": "Organization", name: "Spoolroom" }, url: absolute("/learn"), isAccessibleForFree: true,
        hasPart: LESSONS.map((l) => ({ "@type": "Course", name: l.title, description: l.objective, url: absolute(`/slice#learn=${l.id}`), timeRequired: `PT${l.minutes}M`, isAccessibleForFree: true })) }} />
      <LearnWorld />
    </>
  );
}
