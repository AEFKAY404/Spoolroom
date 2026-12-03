"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { Brand } from "./brand";
import { NAV, isActive } from "./nav";
import { NavLink } from "./nav-link";

export function Sidebar({ footer }: { footer: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line px-3 py-5 lg:flex">
      <Link href="/dashboard" className="mb-8 px-3" aria-label="Spoolroom home">
        <Brand />
      </Link>
      <nav aria-label="Primary" className="flex flex-col gap-0.5">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = isActive(pathname, href);
          const upload = href === "/register";
          return (
            <NavLink
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group flex h-10 items-center gap-3 rounded-xl px-3 text-[14px] font-medium transition-colors",
                upload && !active && "my-2 bg-accent text-accent-ink hover:brightness-110",
                active ? "bg-ink text-bg" : !upload && "text-ink-2 hover:bg-surface-2 hover:text-ink",
              )}
            >
              <Icon size={17} strokeWidth={1.8} aria-hidden />
              {label}
            </NavLink>
          );
        })}
      </nav>
      <div className="mt-auto">{footer}</div>
    </aside>
  );
}
