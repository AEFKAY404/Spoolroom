import type { Metadata } from "next";
import { Brand } from "@/components/shell/brand";
import { openSourceInfo } from "@/lib/open-source";

export const metadata: Metadata = { title: "Open source", description: "Spoolroom is open source: its code, the slicing engine's corresponding source and the licences of everything it ships.", alternates: { canonical: "/open-source" } };

/**
 * Public (no sign-in): every user of this deployment can get its source (AGPL-3.0 §13) and the
 * slicing engine's corresponding source (§6). Kept short; linked from Settings, the sign-in
 * screen and Studio's slicing panel.
 */
export default function OpenSourcePage() {
  const o = openSourceInfo();
  const row = (k: string, v: React.ReactNode) => (
    <div className="grid grid-cols-[9rem_1fr] gap-3 border-b border-line py-2.5 text-[13.5px] last:border-b-0">
      <dt className="text-muted">{k}</dt>
      <dd className="min-w-0 break-words">{v}</dd>
    </div>
  );
  const a = (href: string, text: string) => <a className="underline underline-offset-4" href={href} target="_blank" rel="noreferrer">{text}</a>;
  return (
    <main className="mx-auto max-w-2xl px-5 py-10" data-testid="open-source">
      {/* A document load: the tools are cross-origin isolated (headers apply only to documents). */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- needs a full page load */}
      <a href="/" aria-label="Spoolroom home"><Brand /></a>
      <h1 className="mt-8 text-[26px] font-semibold tracking-tight">Open source</h1>
      <p className="mt-2 text-[14px] text-ink-2">
        Spoolroom is free software. You can use, study, change and share it under the {o.license}.
      </p>

      <h2 className="label mt-8 mb-1">Spoolroom</h2>
      <dl className="panel px-4">
        {row("Version", <span className="num">{o.version || "—"}</span>)}
        {o.sourcePublished && row("Source code", <>{a(o.sourceForThisVersion, o.sourceRef ? `${o.repository.replace("https://github.com/", "")} @ ${o.sourceRef.length === 40 ? o.sourceRef.slice(0, 12) : o.sourceRef}` : o.repository)}</>)}
        {o.commit && row("Build", <span className="font-mono text-[12px]" title="Identifies this build">{o.commit.slice(0, 12)}</span>)}
        {row("Licence", <><a className="underline underline-offset-4" href={o.licenseUrl}>AGPL-3.0-or-later</a> · no warranty</>)}
        {row("Third-party notices", <><a className="underline underline-offset-4" href={o.noticesUrl}>THIRD_PARTY_NOTICES.md</a> · <a className="underline underline-offset-4" href={o.dependencyLicenses}>dependency licence texts</a></>)}
      </dl>

      {o.engineAvailable && (<>
      <h2 className="label mt-8 mb-1">Slicing engine</h2>
      <dl className="panel px-4" data-testid="open-source-engine">
        {row("Engine", <>{o.engine.name} {o.engine.version} — built on {a(o.engine.orcaslicer, "OrcaSlicer")} (SoftFever and contributors; PrusaSlicer, Slic3r and Bambu Studio lineage) via {a(o.engine.upstream, "OrcaWasm")}, with Spoolroom&apos;s patches</>)}
        {row("Build", <span className="font-mono text-[12px]">{o.engine.build}</span>)}
        {row("Licence", <>AGPL-3.0, with LGPL, GPL, MPL, Apache, BSL, BSD, MIT, zlib, libpng and IJG components — <a className="underline underline-offset-4" href={o.engineLicenses}>licence texts</a></>)}
        {row("Corresponding source", <span className="flex flex-col gap-1" data-testid="engine-source">
          <span>{a(o.engine.correspondingSource, "Source archive")} — OrcaWasm, OrcaSlicer, every dependency and Emscripten, unchanged</span>
          <span>{a(o.engine.patches, "Spoolroom's patches and the built engine")} and {a(o.engine.buildScript, "build script")} at this version</span>
          <span>{a(o.engine.sourceDoc, "How they fit together and how to rebuild")}</span>
        </span>)}
        {row("Integrity", <span className="font-mono text-[11px] break-all">slicer-mt.wasm SHA-256 {o.engine.sha256.wasm}<br />slicer-mt.js SHA-256 {o.engine.sha256.js}</span>)}
      </dl>
      <p className="mt-3 text-[12.5px] text-muted">
        The engine is downloaded only when you slice, and runs on your device. Your models and G-code are never uploaded.
      </p>
      </>)}
    </main>
  );
}
