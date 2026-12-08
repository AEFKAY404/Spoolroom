import type { Metadata } from "next";
import { AwardsCabinet } from "@/components/learn/awards";

export const metadata: Metadata = {
  title: "Award cabinet — Spoolroom Learn",
  description: "Machined collectible awards earned by finishing hands-on 3D printing lessons in Spoolroom Studio. Inspect them in 3D and make a card to share — all in your browser.",
  alternates: { canonical: "/learn/awards" },
};

/** The award cabinet: what this browser has earned in Learn. Static page; no Studio, no engine. */
export default function AwardsPage() {
  return <AwardsCabinet />;
}
