import type { ReactNode } from "react";
import { cn } from "./cn";

export function Panel({ title, action, children, className, bodyClassName, id }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string; id?: string }) {
  return (
    <section id={id} className={cn("panel", className)} aria-labelledby={title && id ? `${id}-title` : undefined}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 px-5 pt-4">
          {title && <h2 id={id ? `${id}-title` : undefined} className="label">{title}</h2>}
          {action}
        </header>
      )}
      <div className={cn("p-5", title || action ? "pt-3" : "", bodyClassName)}>{children}</div>
    </section>
  );
}

export function PageHeader({ eyebrow, title, children, actions }: { eyebrow?: ReactNode; title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="label mb-2">{eyebrow}</p>}
        <h1 className="text-[34px] leading-[1.02] font-semibold tracking-[-0.035em] sm:text-[44px]">{title}</h1>
        {children && <div className="mt-2 max-w-xl text-[15px] text-muted">{children}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
