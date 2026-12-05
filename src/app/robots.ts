import type { MetadataRoute } from "next";
import { absolute } from "@/lib/site";

/** Public pages are indexable; the household app, account pages and internals are not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/slice", "/printers", "/open-source"],
      disallow: ["/api/", "/auth/", "/dashboard", "/studio", "/register", "/filament", "/queue", "/history", "/household", "/settings", "/onboarding", "/upload", "/help", "/join", "/setup", "/lab/", "/login", "/signup"],
    },
    sitemap: absolute("/sitemap.xml"),
  };
}
