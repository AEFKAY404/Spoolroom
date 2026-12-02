import type { Metadata } from "next";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Tag } from "@/components/ui/tag";
import { getHouseholdContext } from "@/lib/context";
import { getMaterials, getPrinters } from "@/lib/data";
import { openSourceInfo } from "@/lib/open-source";
import { HouseholdForm, MaterialsEditor, PasswordForm, PrinterSettings, ProfileForm } from "./settings-forms";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const [materials, printers] = await Promise.all([getMaterials(hid), getPrinters(hid)]);
  const os = openSourceInfo();
  return (
    <div className="animate-[var(--animate-rise)]">
      <PageHeader eyebrow="Settings" title="Preferences" />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Profile"><ProfileForm name={ctx.profile.display_name} /><p className="mt-4 text-[13px] text-muted">Signed in as {ctx.email}</p></Panel>
        <Panel title="Password">
          <PasswordForm />
          <p className="mt-4 text-[13px] text-muted">There&apos;s no email reset. If you forget your password, the person who runs Spoolroom can set a temporary one; household admins can&apos;t.</p>
        </Panel>
        <Panel title="Households">
          <p className="text-sm text-muted">You can belong to more than one household — switch between them from the menu.</p>
          <a href="/onboarding?new=1" className="mt-3 inline-block text-sm font-medium underline underline-offset-4">Create or join another household</a>
        </Panel>
        <Panel title="Appearance">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-muted">Light, dark, or follow your device.</p>
            <ThemeToggle />
          </div>
        </Panel>
        {ctx.isAdmin && <Panel title="Household"><HouseholdForm id={hid} name={ctx.household.name} currency={ctx.household.currency} /></Panel>}
        <Panel title="Printers" action={<Tag>manual</Tag>}>
          <PrinterSettings householdId={hid} isAdmin={ctx.isAdmin} printers={printers} />
          <p className="mt-4 text-[13px] text-muted">Direct printer connections (OctoPrint, Klipper/Moonraker) are planned. Until then Spoolroom never claims a printer is online.</p>
        </Panel>
        {ctx.isAdmin && (
          <Panel title="Material densities">
            <MaterialsEditor householdId={hid} materials={materials.map((m) => ({ id: m.id, name: m.name, base_type: m.base_type, density: Number(m.density_g_cm3) }))} />
          </Panel>
        )}
        <Panel title="Open source" action={<Tag>AGPL-3.0</Tag>}>
          <div data-testid="settings-open-source" className="text-[13px]">
            <p className="text-muted">Spoolroom <span className="num text-ink">{os.version}</span>{os.commit && <> · <span className="font-mono text-[12px]">{os.commit.slice(0, 7)}</span></>} is free software under the AGPL-3.0-or-later.{os.engineAvailable && <> The slicer is {os.engine.name} {os.engine.version}, built on OrcaSlicer.</>}</p>
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 font-medium">
              {os.sourcePublished && <a className="underline underline-offset-4" href={os.sourceForThisVersion} target="_blank" rel="noreferrer">Source code</a>}
              {os.engineAvailable && <a className="underline underline-offset-4" href={os.engine.correspondingSource} target="_blank" rel="noreferrer">Engine source</a>}
              <a className="underline underline-offset-4" href="/open-source">Licences &amp; notices</a>
            </p>
          </div>
        </Panel>
      </div>
    </div>
  );
}
