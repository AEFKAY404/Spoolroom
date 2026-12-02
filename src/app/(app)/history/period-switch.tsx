"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Segmented } from "@/components/ui/segmented";

export function PeriodSwitch({ value }: { value: "day" | "week" | "month" }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <Segmented
      name="Period"
      value={value}
      onChange={(v) => {
        const p = new URLSearchParams(params);
        p.set("period", v);
        router.replace(`${pathname}?${p}`, { scroll: false });
      }}
      options={[{ value: "day", label: "Daily" }, { value: "week", label: "Weekly" }, { value: "month", label: "Monthly" }]}
    />
  );
}
