"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { createHousehold } from "@/app/actions/household";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Panel } from "@/components/ui/panel";
import { SubmitButton } from "@/components/ui/submit";

export function CreateHouseholdForm() {
  const [state, action] = useActionState(createHousehold, null);
  return (
    <Panel title="Create a household">
      <form action={action} className="flex flex-col gap-4">
        {state && !state.ok && <Notice tone="danger">{state.error}</Notice>}
        <Field label="Household name" htmlFor="hh-name">
          <Input id="hh-name" name="name" placeholder="e.g. Flat 4B" required maxLength={80} />
        </Field>
        <Field label="Your printer" htmlFor="hh-printer" hint="Optional — you can add printers later.">
          <Input id="hh-printer" name="printer" placeholder="e.g. Sovol SV06" maxLength={60} />
        </Field>
        <SubmitButton size="lg" pendingText="Creating…">Create household</SubmitButton>
      </form>
    </Panel>
  );
}

export function JoinWithLink() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Panel title="Join with an invitation">
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          const m = /join(?:\/|#)([A-Za-z0-9_-]{20,})/.exec(value) ?? /^([A-Za-z0-9_-]{20,})$/.exec(value.trim());
          if (!m) return setError("Paste the full invitation link.");
          router.push(`/join#${m[1]}`);
        }}
      >
        <Field label="Invitation link" htmlFor="invite" className="flex-1" error={error}>
          <Input id="invite" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://…/join/…" />
        </Field>
        <Button type="submit" variant="secondary" size="lg">Continue</Button>
      </form>
    </Panel>
  );
}
