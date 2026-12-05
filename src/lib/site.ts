/**
 * The site's public origin for canonical URLs, the sitemap and social cards. Configured per
 * deployment (NEXT_PUBLIC_SITE_URL, else the Vercel production domain the platform provides at
 * build time); no hostname is written in the source.
 */
const raw = process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "") || "http://localhost:3000";

export const SITE_URL = raw.replace(/\/+$/, "");
export const SITE_NAME = "Spoolroom";
export const SITE_DESCRIPTION = "Prepare 3D models, slice them on your own device, and inspect every layer of the G-code. Free, open source, no installation and no account.";
export const GITHUB_URL = "https://github.com/AEFKAY404/Spoolroom";

export const absolute = (path: string) => `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
