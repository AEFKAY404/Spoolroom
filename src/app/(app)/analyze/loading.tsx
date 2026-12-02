import { Skeleton } from "@/components/ui/empty";

export default function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-12 w-72" />
      <Skeleton className="h-72 w-full rounded-[var(--radius-panel)]" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20 rounded-[var(--radius-panel)]" />)}
      </div>
    </div>
  );
}
