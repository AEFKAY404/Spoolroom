import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";

const map = {
  info: { icon: Info, cls: "bg-info-soft text-info" },
  ok: { icon: CheckCircle2, cls: "bg-ok-soft text-ok" },
  warn: { icon: AlertTriangle, cls: "bg-warn-soft text-warn" },
  danger: { icon: XCircle, cls: "bg-danger-soft text-danger" },
};

export function Notice({ tone = "info", title, children, className }: { tone?: keyof typeof map; title?: ReactNode; children?: ReactNode; className?: string }) {
  const { icon: Icon, cls } = map[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex gap-3 rounded-xl px-4 py-3 text-sm", cls, className)}>
      <Icon size={18} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 text-ink-2">
        {title && <p className="font-medium text-ink">{title}</p>}
        {children}
      </div>
    </div>
  );
}
