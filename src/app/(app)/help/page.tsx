import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, Panel } from "@/components/ui/panel";

export const metadata: Metadata = { title: "How it works" };

const SECTIONS: { title: string; body: React.ReactNode }[] = [
  {
    title: "Your filament",
    body: (
      <>
        Every spool is shared out between the people using it. The big number on the Overview is how much of the spool in the printer is
        yours to use right now. &ldquo;Set aside&rdquo; is filament held for prints you&apos;ve queued. Nobody can go below zero.
      </>
    ),
  },
  {
    title: "Printing something",
    body: (
      <>
        Tap <strong>Analyze G-code</strong> and drop in the <code>.gcode</code> file from your slicer. Spoolroom reads how much filament it
        needs, shows what you&apos;ll have left, and lets you pick the spool. <strong>Print soon</strong> adds it to the queue and sets the
        filament aside. When you actually start, tap <strong>Start</strong> in the queue; when it&apos;s done, tap <strong>Finished</strong>.
        If you weighed the print, enter the real weight.
      </>
    ),
  },
  {
    title: "When a print fails",
    body: (
      <>
        In the queue, tap <strong>Failed</strong> and say roughly how far it got (or weigh the spaghetti for an exact figure). Only the
        filament actually used is taken off your share; the rest goes back to you.
      </>
    ),
  },
  {
    title: "Not enough filament?",
    body: (
      <>
        Pick another spool, ask a flatmate to give you some (they approve it on the Household page), or ask an admin to change the split.
        If a print used more than planned and you can&apos;t cover it, use <strong>Ask an admin to settle it</strong>.
      </>
    ),
  },
  {
    title: "Giving filament to someone",
    body: (
      <>
        Open the spool on the <Link href="/filament" className="underline">Filament</Link> page and tap <strong>Give filament</strong>. It moves
        part of your share to them; the spool itself doesn&apos;t change.
      </>
    ),
  },
  {
    title: "Bought a new spool",
    body: (
      <>
        Go to <Link href="/filament/new" className="underline">Filament → Add spool</Link>. It&apos;s shared using the household&apos;s
        usual split. If it&apos;s the same as one you already have, open that spool and tap <strong>Bought another</strong>. To split the cost,
        record it under Household → Purchases — paying doesn&apos;t change who gets filament.
      </>
    ),
  },
  {
    title: "When someone joins or leaves",
    body: (
      <>
        The filament nobody has used yet is shared out again. What people already printed is never changed. Depending on the spool&apos;s
        setting, filament people gave each other is either kept or evened out.
      </>
    ),
  },
  {
    title: "Weighing a spool",
    body: (
      <>
        Admins can put a spool on the kitchen scale and tap <strong>Weigh spool</strong>. If the real weight differs from what Spoolroom
        expected, they choose how to account for the difference — nothing changes silently.
      </>
    ),
  },
];

export default function HelpPage() {
  return (
    <div className="animate-[var(--animate-rise)]">
      <PageHeader eyebrow="Help" title="How Spoolroom works">Short answers for everyday printing.</PageHeader>
      <div className="grid gap-4 md:grid-cols-2">
        {SECTIONS.map((s) => (
          <Panel key={s.title} title={s.title}>
            <p className="text-[15px] leading-relaxed text-ink-2">{s.body}</p>
          </Panel>
        ))}
      </div>
    </div>
  );
}
