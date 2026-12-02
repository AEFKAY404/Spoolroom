"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { type AuthState, changePassword } from "@/app/actions/auth";
import { renameHousehold, updateProfile } from "@/app/actions/household";
import { createPrinter, saveMaterial, setPrinterStatus, updatePrinterProfile } from "@/app/actions/spools";
import { PRESETS, type PrinterRow, profileFromRow } from "@/lib/printers/profile";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, UnitInput } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit";

export function ProfileForm({ name }: { name: string }) {
  const [state, action] = useActionState(updateProfile, null);
  return (
    <form action={action} className="flex flex-col gap-4">
      {state && <Notice tone={state.ok ? "ok" : "danger"}>{state.ok ? state.message : state.error}</Notice>}
      <Field label="Display name" htmlFor="p-name"><Input id="p-name" name="display_name" defaultValue={name} maxLength={60} required /></Field>
      <Field label="Avatar" htmlFor="p-avatar" hint="PNG, JPEG or WebP under 2 MB."><input id="p-avatar" name="avatar" type="file" accept="image/png,image/jpeg,image/webp" className="text-sm file:mr-3 file:rounded-lg file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:text-sm" /></Field>
      <SubmitButton className="self-start">Save profile</SubmitButton>
    </form>
  );
}

export function PasswordForm() {
  const [state, action] = useActionState<AuthState, FormData>(changePassword, {});
  return (
    // Re-keyed after success so the fields clear.
    <form key={state.message ?? "form"} action={action} className="flex flex-col gap-4" noValidate>
      {state.error && <Notice tone="danger">{state.error}</Notice>}
      {state.message && <Notice tone="ok">{state.message}</Notice>}
      <Field label="Current password" htmlFor="pw-current"><Input id="pw-current" name="current" type="password" autoComplete="current-password" required /></Field>
      <Field label="New password" htmlFor="pw-new" hint="At least 8 characters."><Input id="pw-new" name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>
      <Field label="Confirm new password" htmlFor="pw-confirm"><Input id="pw-confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required /></Field>
      <SubmitButton className="self-start" pendingText="Changing…">Change password</SubmitButton>
    </form>
  );
}

export function HouseholdForm({ id, name, currency }: { id: string; name: string; currency: string }) {
  const [state, action] = useActionState(renameHousehold, null);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="household_id" value={id} />
      {state && <Notice tone={state.ok ? "ok" : "danger"}>{state.ok ? state.message : state.error}</Notice>}
      <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
        <Field label="Name" htmlFor="h-name"><Input id="h-name" name="name" defaultValue={name} maxLength={80} required /></Field>
        <Field label="Currency" htmlFor="h-cur"><Select id="h-cur" name="currency" defaultValue={currency}>{["GBP", "EUR", "USD", "CAD", "AUD", "INR", "JPY", "SEK", "CHF"].map((c) => <option key={c}>{c}</option>)}</Select></Field>
      </div>
      <SubmitButton className="self-start">Save household</SubmitButton>
    </form>
  );
}

export function MaterialsEditor({ householdId, materials }: { householdId: string; materials: { id: string; name: string; base_type: string; density: number }[] }) {
  const router = useRouter();
  const [rows, setRows] = useState(materials.map((m) => ({ ...m, density: String(m.density) })));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const [newName, setNewName] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-muted">Used as the default for new spools. Existing spools keep their own density.</p>
      <ul className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <li key={r.id} className="flex items-center gap-3">
            <span className="w-24 text-sm font-medium">{r.name}</span>
            <UnitInput unit="g/cm³" value={r.density} aria-label={`${r.name} density`} className="w-40" onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, density: e.target.value } : y)))} />
          </li>
        ))}
      </ul>
      <div className="flex items-end gap-2">
        <Field label="Custom material" htmlFor="m-new" className="flex-1"><Input id="m-new" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. PLA-CF" maxLength={40} /></Field>
        <Button variant="secondary" disabled={!newName || pending} onClick={() => start(async () => {
          const res = await saveMaterial(householdId, null, newName, "Custom", 1.25);
          if (!res.ok) setError(res.error);
          else { setNewName(""); router.refresh(); }
        })}><Plus size={14} /> Add</Button>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="ok">Densities saved.</Notice>}
      <Button className="self-start" disabled={pending} onClick={() => start(async () => {
        setError(null);
        for (const r of rows) {
          const d = Number(r.density);
          if (!(d > 0.5 && d < 3)) return setError(`${r.name}: density must be between 0.5 and 3.`);
          const res = await saveMaterial(householdId, r.id, r.name, r.base_type, d);
          if (!res.ok) return setError(res.error);
        }
        setSaved(true);
        router.refresh();
      })}>Save densities</Button>
    </div>
  );
}

type SettingsPrinter = PrinterRow & { manual_status: string; status_note: string | null };

/** Build volume, nozzle and origin — what Studio draws. Admin only. */
function PrinterProfileEditor({ printer }: { printer: SettingsPrinter }) {
  const router = useRouter();
  const p = profileFromRow(printer);
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ name: p.name, model: p.model ?? "", bedX: String(p.bedX), bedY: String(p.bedY), maxZ: String(p.maxZ), nozzle: String(p.nozzleMm), origin: p.origin });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (!open) {
    return (
      <button type="button" className="self-start text-[13px] font-medium underline underline-offset-4" onClick={() => setOpen(true)}>
        Build volume {p.bedX} × {p.bedY} × {p.maxZ} mm · {p.nozzleMm} mm nozzle — edit
      </button>
    );
  }
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form
      className="flex flex-col gap-3 border-t border-line pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await updatePrinterProfile(printer.id, { name: v.name, model: v.model || null, bedX: Number(v.bedX), bedY: Number(v.bedY), maxZ: Number(v.maxZ), nozzleMm: Number(v.nozzle), origin: v.origin as "front_left" });
          setMsg(res.ok ? { ok: true, text: "Printer profile saved." } : { ok: false, text: res.error });
          if (res.ok) router.refresh();
        });
      }}
    >
      <Field label="Preset" htmlFor={`pp-preset-${printer.id}`} hint="Fills the fields below; check them against your printer's manual.">
        <Select id={`pp-preset-${printer.id}`} defaultValue="" onChange={(e) => {
          const pr = PRESETS.find((x) => x.key === e.target.value)?.profile;
          if (pr) setV((x) => ({ ...x, model: pr.model ?? "", bedX: String(pr.bedX), bedY: String(pr.bedY), maxZ: String(pr.maxZ), nozzle: String(pr.nozzleMm), origin: pr.origin }));
        }}>
          <option value="">Choose a preset…</option>
          {PRESETS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </Select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" htmlFor={`pp-name-${printer.id}`}><Input id={`pp-name-${printer.id}`} value={v.name} onChange={set("name")} maxLength={60} required /></Field>
        <Field label="Model" htmlFor={`pp-model-${printer.id}`}><Input id={`pp-model-${printer.id}`} value={v.model} onChange={set("model")} maxLength={60} /></Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Bed width (X)" htmlFor={`pp-x-${printer.id}`}><UnitInput id={`pp-x-${printer.id}`} unit="mm" inputMode="numeric" value={v.bedX} onChange={set("bedX")} /></Field>
        <Field label="Bed depth (Y)" htmlFor={`pp-y-${printer.id}`}><UnitInput id={`pp-y-${printer.id}`} unit="mm" inputMode="numeric" value={v.bedY} onChange={set("bedY")} /></Field>
        <Field label="Max height (Z)" htmlFor={`pp-z-${printer.id}`}><UnitInput id={`pp-z-${printer.id}`} unit="mm" inputMode="numeric" value={v.maxZ} onChange={set("maxZ")} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nozzle" htmlFor={`pp-n-${printer.id}`}><UnitInput id={`pp-n-${printer.id}`} unit="mm" inputMode="decimal" value={v.nozzle} onChange={set("nozzle")} /></Field>
        <Field label="G-code origin (X0 Y0)" htmlFor={`pp-o-${printer.id}`}>
          <Select id={`pp-o-${printer.id}`} value={v.origin} onChange={set("origin")}>
            <option value="front_left">Front-left corner</option>
            <option value="center">Centre of the bed</option>
          </Select>
        </Field>
      </div>
      {msg && <Notice tone={msg.ok ? "ok" : "danger"}>{msg.text}</Notice>}
      <div className="flex gap-2">
        <Button type="submit" variant="secondary" disabled={pending}>{pending ? "Saving…" : "Save profile"}</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Close</Button>
      </div>
    </form>
  );
}

export function PrinterSettings({ householdId, printers, isAdmin }: { householdId: string; printers: SettingsPrinter[]; isAdmin: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-4">
      {printers.map((p) => (
        <div key={p.id} className="flex flex-col gap-3 rounded-xl border border-line p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{p.name}</p>
              <p className="label">Not connected · status set by hand</p>
            </div>
            <Select aria-label={`${p.name} status`} defaultValue={p.manual_status} className="sm:w-44" disabled={pending} onChange={(e) => start(async () => { await setPrinterStatus(p.id, e.target.value as "idle", p.status_note); router.refresh(); })}>
              <option value="idle">Available</option>
              <option value="maintenance">Maintenance</option>
              <option value="offline">Offline</option>
            </Select>
          </div>
          {isAdmin ? <PrinterProfileEditor printer={p} /> : <p className="text-[13px] text-muted">Build volume {profileFromRow(p).bedX} × {profileFromRow(p).bedY} × {profileFromRow(p).maxZ} mm</p>}
        </div>
      ))}
      {isAdmin && (
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => { const res = await createPrinter(householdId, name, null); if (!res.ok) setError(res.error); else { setName(""); router.refresh(); } }); }}>
          <Field label="Add printer" htmlFor="pr-new" className="flex-1"><Input id="pr-new" value={name} onChange={(e) => setName(e.target.value)} placeholder="Printer name" maxLength={60} /></Field>
          <Button type="submit" variant="secondary" disabled={!name || pending}><Plus size={14} /> Add</Button>
        </form>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}
