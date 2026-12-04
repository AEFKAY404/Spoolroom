import type { Viewport } from "next";
import { cookies } from "next/headers";
import { PublicNav } from "@/components/public/public-nav";
import { PublicWorkspace } from "@/components/public/public-studio";

export const viewport: Viewport = { viewportFit: "cover", themeColor: "#0b0b0a" };

/**
 * The public tools' frame: one navigation bar and the workspace under it. No Supabase call:
 * "signed in" only decides which link the bar shows, from the presence of a session cookie
 * (a stale one just leads to the sign-in page), so these pages work when auth is down.
 */
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const signedIn = (await cookies()).getAll().some((c) => /^sb-[^-]+-auth-token(\.\d+)?$/.test(c.name) && c.value.length > 0);
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg text-ink">
      <PublicNav signedIn={signedIn} />
      <div className="min-h-0 flex-1">
        <PublicWorkspace />
        {children}
      </div>
    </div>
  );
}
