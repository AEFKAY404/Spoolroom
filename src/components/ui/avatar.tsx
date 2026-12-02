import { contrastOn, initials } from "@/lib/format";
import { cn } from "./cn";

export function Avatar({ name, color, url, size = 32, className, faded }: { name: string; color?: string; url?: string | null; size?: number; className?: string; faded?: boolean }) {
  const bg = color ?? "#6e6c64";
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-mono font-medium", faded && "opacity-50 grayscale", className)}
      style={{ width: size, height: size, background: bg, color: contrastOn(bg), fontSize: Math.max(10, size * 0.36) }}
      aria-hidden
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        initials(name) || "?"
      )}
    </span>
  );
}
