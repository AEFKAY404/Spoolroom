"use client";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <EmptyState title="Something went wrong" action={<Button onClick={reset}>Try again</Button>}>
      {error.digest ? `Reference ${error.digest}. ` : ""}Your filament balances are safe — every change is transactional.
    </EmptyState>
  );
}
