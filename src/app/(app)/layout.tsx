import type { Metadata } from "next";
import { AccountFooter } from "@/components/shell/account-menu";
import { BottomNav } from "@/components/shell/bottom-nav";
import { Brand } from "@/components/shell/brand";
import { Sidebar } from "@/components/shell/sidebar";
import { avatarUrl, getHouseholdContext } from "@/lib/context";

/** Account and household pages are private: never in search results. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getHouseholdContext();
  const footer = (
    <AccountFooter
      name={ctx.profile.display_name}
      avatar={avatarUrl(ctx.userId, ctx.profile.avatar_path)}
      household={ctx.household}
      households={ctx.households}
    />
  );
  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-3 focus:py-2 focus:text-bg">
        Skip to content
      </a>
      <Sidebar footer={footer} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-bg/90 px-4 backdrop-blur-md lg:hidden">
          <Brand />
          <span className="max-w-[45vw] truncate font-mono text-[11px] tracking-wider text-muted uppercase">{ctx.household.name}</span>
        </header>
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-28 sm:px-6 lg:px-10 lg:pt-10 lg:pb-16">
          {children}
        </main>
      </div>
      <BottomNav sheetFooter={footer} />
    </div>
  );
}
