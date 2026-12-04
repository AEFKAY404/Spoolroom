/**
 * The public pages: the landing page (/) and Studio (/slice, v1.5.0: one editor for models and
 * G-code), for anyone, without an account. They never touch Supabase. Like /studio they are
 * cross-origin isolated (next.config.ts): Studio starts workers and the engine, and the landing
 * page shares that context so "Launch Studio" can stay in the same document. /analyze redirects.
 */
export const PUBLIC_TOOLS = ["/", "/analyze", "/slice"] as const;
export type PublicTool = "analyze" | "slice";

export function isPublicTool(path: string) {
  return (PUBLIC_TOOLS as readonly string[]).includes(path);
}
