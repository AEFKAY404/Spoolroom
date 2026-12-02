"use client";

import { useActionState, useState } from "react";
import { createSpool } from "@/app/actions/spools";
import { SpoolGraphic } from "@/components/spool/spool-graphic";
import { Field, Input, Select, Textarea, UnitInput } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Panel } from "@/components/ui/panel";
import { SubmitButton } from "@/components/ui/submit";

const SWATCHES = ["#26262B", "#F2F1EC", "#FF5A1F", "#D7263D", "#2F5BD3", "#138A4A", "#F4C430", "#8B46C9", "#9AA0A6", "#6B4226"];

export function SpoolForm({ householdId, isAdmin, userId, materials, members, printers, currency, defaults }: { defaults: { mode: "equal" | "percentage"; policy: string; excluded: string[]; percentages: Record<string, number> } | null; currency: string; householdId: string; isAdmin: boolean; userId: string; materials: { id: string; name: string; density: number }[]; members: { userId: string; displayName: string }[]; printers: { id: string; name: string }[] }) {
  const [state, action] = useActionState(createSpool.bind(null, householdId), null);
  const [color, setColor] = useState("#26262B");
  const [materialId, setMaterialId] = useState(materials.find((m) => m.name === "PLA")?.id ?? materials[0]?.id ?? "");
  const material = materials.find((m) => m.id === materialId);
  const [density, setDensity] = useState(String(material?.density ?? 1.24));
  const [net, setNet] = useState("1000");
  const [remaining, setRemaining] = useState("");
  const [idem] = useState(() => crypto.randomUUID());
  const [override, setOverride] = useState(false);
  const [unticked, setUnticked] = useState<string[]>(defaults?.excluded ?? []);
  const sharingNames = members.filter((m) => !(defaults?.excluded ?? []).includes(m.userId));
  const defaultSummary = !defaults
    ? `Split equally between ${sharingNames.length === 1 ? "you" : `all ${sharingNames.length} members`}.`
    : defaults.mode === "percentage"
      ? `Split by the household percentages: ${sharingNames.map((m) => `${m.displayName.split(" ")[0]} ${((defaults.percentages[m.userId] ?? 0) / 100).toFixed(0)}%`).join(", ")}.`
      : `Split equally between ${sharingNames.map((m) => m.displayName.split(" ")[0]).join(", ")}${defaults.policy === "preserve_transfers" ? "; gifts are kept when people join or leave" : ""}.`;
  const netMg = Number(net) * 1000 || 1;
  const remMg = remaining ? Number(remaining) * 1000 : netMg;

  return (
    <form action={action} className="grid gap-5 lg:grid-cols-[1fr_320px]">
      <input type="hidden" name="idempotency_key" value={idem} />
      <div className="flex flex-col gap-5">
        {state && !state.ok && <Notice tone="danger">{state.error}</Notice>}
        <Panel title="Material">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="name"><Input id="name" name="name" required maxLength={80} placeholder="Galaxy Black" /></Field>
            <Field label="Brand" htmlFor="brand"><Input id="brand" name="brand" maxLength={60} placeholder="Optional" /></Field>
            <Field label="Material" htmlFor="material_id">
              <Select id="material_id" name="material_id" value={materialId} onChange={(e) => { setMaterialId(e.target.value); setDensity(String(materials.find((m) => m.id === e.target.value)?.density ?? density)); }}>
                {materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
            <input type="hidden" name="material_name" value={material?.name ?? "PLA"} />
            <Field label="Density" htmlFor="density" hint="Defaults come from Settings → Materials."><UnitInput id="density" name="density_g_cm3" unit="g/cm³" value={density} onChange={(e) => setDensity(e.target.value)} /></Field>
            <Field label="Diameter" htmlFor="diameter">
              <Select id="diameter" name="diameter_mm" defaultValue="1.75"><option value="1.75">1.75 mm</option><option value="2.85">2.85 mm</option><option value="3">3.00 mm</option></Select>
            </Field>
            <Field label="Colour name" htmlFor="color_name"><Input id="color_name" name="color_name" maxLength={40} placeholder="Black" /></Field>
          </div>
          <div className="mt-4">
            <p className="label mb-2">Colour</p>
            <div className="flex flex-wrap items-center gap-2">
              {SWATCHES.map((c) => (
                <button key={c} type="button" onClick={() => setColor(c)} aria-label={`Colour ${c}`} aria-pressed={color.toLowerCase() === c.toLowerCase()} className="size-8 rounded-full border border-line-strong ring-offset-2 ring-offset-surface aria-pressed:ring-2 aria-pressed:ring-ink" style={{ background: c }} />
              ))}
              <label className="ml-1 flex items-center gap-2 text-sm text-muted">
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="size-8 cursor-pointer rounded-full border-0 bg-transparent p-0" aria-label="Custom colour" />
                <span className="num">{color.toUpperCase()}</span>
              </label>
              <input type="hidden" name="color_hex" value={color} />
            </div>
          </div>
        </Panel>
        <Panel title="Weight">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Net filament" htmlFor="net" hint="As sold, without the spool."><UnitInput id="net" name="net_weight_g" unit="g" required value={net} onChange={(e) => setNet(e.target.value)} /></Field>
            <Field label="Currently remaining" htmlFor="rem" hint="Leave empty for a new spool."><UnitInput id="rem" name="remaining_weight_g" unit="g" value={remaining} onChange={(e) => setRemaining(e.target.value)} placeholder={net} /></Field>
            <Field label="Empty spool" htmlFor="empty" hint="Enables weighing later."><UnitInput id="empty" name="empty_spool_weight_g" unit="g" placeholder="e.g. 180" /></Field>
          </div>
        </Panel>
        <Panel title="Purchase & storage">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Price" htmlFor="price"><UnitInput id="price" name="purchase_price" unit={currency} placeholder="0.00" /></Field>
            <Field label="Purchase date" htmlFor="date"><Input id="date" name="purchase_date" type="date" /></Field>
            <Field label="Bought by" htmlFor="by"><Select id="by" name="purchased_by" defaultValue={userId}>{members.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}</Select></Field>
            <Field label="Storage location" htmlFor="loc"><Input id="loc" name="storage_location" maxLength={80} placeholder="Dry box, shelf A" /></Field>
            <Field label="Notes" htmlFor="notes" className="sm:col-span-2"><Textarea id="notes" name="notes" maxLength={2000} /></Field>
          </div>
        </Panel>
        <Panel title="Who shares this spool">
          <input type="hidden" name="sharing" value={override ? "override" : "defaults"} />
          <p className="text-sm">{defaultSummary}</p>
          <p className="mt-1 text-[13px] text-muted">These are the household&apos;s settings for new spools{isAdmin ? " (change them on the Household page)" : ""}.</p>
          {isAdmin && members.length > 1 && (
            <div className="mt-4">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-[var(--accent)]" checked={override} onChange={(e) => setOverride(e.target.checked)} />
                Choose differently for this spool
              </label>
              {override && (
                <div className="mt-3 flex flex-col gap-3">
                  <p className="text-[13px] text-muted">Split equally between the people ticked. You can fine-tune the split on the spool page afterwards.</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {members.map((m) => (
                      <label key={m.userId} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-sm">
                        <input type="checkbox" checked={!unticked.includes(m.userId)} onChange={(e) => setUnticked((u) => (e.target.checked ? u.filter((x) => x !== m.userId) : [...u, m.userId]))} className="accent-[var(--accent)]" />
                        {m.displayName}
                      </label>
                    ))}
                    {unticked.map((u) => <input key={u} type="hidden" name="excluded" value={u} />)}
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="redistribution_policy" value="preserve_transfers" defaultChecked={defaults?.policy === "preserve_transfers"} className="accent-[var(--accent)]" />
                    Keep gifts between members when people join or leave
                  </label>
                </div>
              )}
            </div>
          )}
        </Panel>
      </div>
      <aside className="flex flex-col gap-4 lg:sticky lg:top-8 lg:self-start">
        <div className="panel dot-field ticks flex flex-col items-center gap-3 p-6">
          <SpoolGraphic color={color} remainingMg={Math.min(remMg, netMg)} capacityMg={netMg} size={220} />
          <p className="num text-2xl">{(Math.min(remMg, netMg) / 1000).toLocaleString()} g</p>
          <p className="label">{override ? members.length - unticked.length : sharingNames.length} sharing</p>
        </div>
        {printers.length > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="load_printer" value={printers[0].id} className="accent-[var(--accent)]" /> Load into {printers[0].name}
          </label>
        )}
        <SubmitButton size="lg" variant="accent" pendingText="Adding…">Add spool</SubmitButton>
      </aside>
    </form>
  );
}
