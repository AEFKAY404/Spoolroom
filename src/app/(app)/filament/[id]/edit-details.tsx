"use client";

import { useActionState, useState } from "react";
import { updateSpoolDetails } from "@/app/actions/spools";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea, UnitInput } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit";
import type { SpoolRow } from "@/lib/data";

export function EditSpoolDetails({ spool }: { spool: SpoolRow }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(updateSpoolDetails.bind(null, spool.id), null);
  if (!open) return <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>Edit details</Button>;
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      {state && <Notice tone={state.ok ? "ok" : "danger"} className="sm:col-span-2">{state.ok ? state.message : state.error}</Notice>}
      <Field label="Name" htmlFor="e-name"><Input id="e-name" name="name" defaultValue={spool.name} maxLength={80} required /></Field>
      <Field label="Brand" htmlFor="e-brand"><Input id="e-brand" name="brand" defaultValue={spool.brand ?? ""} /></Field>
      <Field label="Colour name" htmlFor="e-cn"><Input id="e-cn" name="color_name" defaultValue={spool.color_name ?? ""} /></Field>
      <Field label="Colour" htmlFor="e-hex"><Input id="e-hex" name="color_hex" type="color" defaultValue={spool.color_hex} className="h-11 p-1" /></Field>
      <Field label="Location" htmlFor="e-loc"><Input id="e-loc" name="storage_location" defaultValue={spool.storage_location ?? ""} /></Field>
      <Field label="Empty spool" htmlFor="e-empty"><UnitInput id="e-empty" name="empty_spool_weight_g" unit="g" defaultValue={spool.empty_spool_mg != null ? spool.empty_spool_mg / 1000 : ""} /></Field>
      <Field label="Purchase date" htmlFor="e-date"><Input id="e-date" name="purchase_date" type="date" defaultValue={spool.purchase_date ?? ""} /></Field>
      <Field label="Price" htmlFor="e-price"><UnitInput id="e-price" name="purchase_price" unit="" defaultValue={spool.purchase_price_cents != null ? spool.purchase_price_cents / 100 : ""} /></Field>
      <Field label="Notes" htmlFor="e-notes" className="sm:col-span-2"><Textarea id="e-notes" name="notes" defaultValue={spool.notes ?? ""} /></Field>
      <div className="flex gap-2 sm:col-span-2">
        <SubmitButton size="sm">Save</SubmitButton>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Close</Button>
      </div>
    </form>
  );
}
