/**
 * The public Studio tools (v1.3.0): Analyze G-code and Slice STL, for anyone, without an
 * account. They run entirely in the browser and never touch Supabase. Like /studio, they are
 * cross-origin isolated (next.config.ts) because they start Studio's workers and the engine.
 */
export const PUBLIC_TOOLS = ["/", "/analyze", "/slice"] as const;
export type PublicTool = "analyze" | "slice";

export function isPublicTool(path: string) {
  return (PUBLIC_TOOLS as readonly string[]).includes(path);
}
