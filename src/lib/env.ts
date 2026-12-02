/**
 * Environment access. All three values are public and inlined into the browser bundle
 * by Next.js. Spoolroom uses no server-side secret key.
 */
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_PUBLISHABLE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
}

/**
 * Largest G-code file analysed in the browser. Files never leave the device; this bound
 * only protects slow devices from multi-minute analyses. Chosen from measured throughput
 * (see docs/TEST_RESULTS.md): ~1 GB analyses in well under a minute on a laptop and the
 * worker's memory stays flat because the file is streamed.
 */
export const MAX_LOCAL_ANALYSIS_BYTES = 1024 * 1024 * 1024;
/** Above this size, warn that analysis may take a while on phones. */
export const LARGE_FILE_WARNING_BYTES = 200 * 1024 * 1024;
