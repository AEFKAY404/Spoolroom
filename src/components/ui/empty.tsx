import type { ReactNode } from "react";

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="ticks flex flex-col items-center justify-center rounded-[var(--radius-panel)] border border-dashed border-line-strong px-6 py-12 text-center">
      {icon && <div className="mb-4 text-faint">{icon}</div>}
      <p className="text-lg font-medium tracking-tight">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-muted">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-surface-2 ${className}`} />;
}
