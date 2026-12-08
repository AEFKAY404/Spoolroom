import type { MetadataRoute } from "next";
import { DIRECTORY } from "@/lib/printers/directory";
import { absolute } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: absolute("/"), changeFrequency: "weekly", priority: 1 },
    { url: absolute("/slice"), changeFrequency: "weekly", priority: 0.9 },
    { url: absolute("/printers"), changeFrequency: "weekly", priority: 0.8 },
    { url: absolute("/learn"), changeFrequency: "monthly", priority: 0.7 },
    { url: absolute("/learn/awards"), changeFrequency: "monthly", priority: 0.5 },
    { url: absolute("/open-source"), changeFrequency: "monthly", priority: 0.4 },
    ...DIRECTORY.map((v) => ({ url: absolute(`/printers/${v.slug}`), changeFrequency: "monthly" as const, priority: 0.6 })),
    ...DIRECTORY.flatMap((v) => v.models.map((m) => ({ url: absolute(`/printers/${v.slug}/${m.slug}`), changeFrequency: "monthly" as const, priority: m.supported ? 0.6 : 0.3 }))),
  ];
}
