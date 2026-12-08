"use client";

/**
 * Contextual guidance (Spoolroom Learn): a small, dismissable suggestion when something relevant
 * happens in the person's own Studio — the first use of a tool, a Preflight finding, a first
 * multi-material slice — and, in Guided mode only, the guide's short reactions. Everything asks the
 * guidance policy first (Independent shows nothing unsolicited), appears at most once per session
 * per hint, never during a lesson, and "Don't show again" sticks. Safety warnings and export
 * confirmations never go through here.
 */
import { useEffect, useState } from "react";
import { allows, dismiss, useGuidance, type GuidanceKind } from "./guidance";
import { onStudio, type StudioEvent } from "./events";
import { lessonById } from "./lessons";
import { Mascot } from "./mascot";
import { outfitFor, type MascotPose, type MascotExpression } from "./mascot-manifest";
import { startLessonSession } from "./session";

interface Hint { id: string; kind: GuidanceKind; text: string; lesson?: string; pose: MascotPose; expression?: MascotExpression; tone: "default" | "technical" | "celebration" }

const FIRST_USE: Partial<Record<Extract<StudioEvent, { type: "tool-used" }>["tool"], Omit<Hint, "kind" | "pose" | "tone">>> = {
  cut: { id: "first:cut", text: "Cutting a model? A three-minute lesson shows where to place the plane and how the pieces are capped.", lesson: "cut-split" },
  "paint-support": { id: "first:paint-support", text: "Painting supports: Enforce adds support where the engine wouldn't, Block keeps it off a surface.", lesson: "support-painting" },
  "paint-seam": { id: "first:paint-seam", text: "Painted seams are preferences: the engine still moves a seam when it must.", lesson: "seam" },
  lab: { id: "first:lab", text: "Lab slices the same plate several times on the real engine and compares time and filament. Nothing is applied until you choose.", lesson: "lab" },
  calibration: { id: "first:calibration", text: "Print the test, then judge each band by bridging, stringing and surface — the calibration card records your pick.", lesson: "calibration" },
  compare: { id: "first:compare", text: "Change one setting at a time and slice again: the comparison lists every difference.", lesson: "compare" },
  connectors: { id: "first:connectors", text: "Print a small test cut first: the clearance that fits depends on your printer and material.", lesson: "alignment-pins" },
  boolean: { id: "first:boolean", text: "Booleans change the mesh itself. For a hole that only matters to the slicer, a negative volume keeps the mesh as it is.", lesson: "boolean-hole" },
  text: { id: "first:text", text: "Text strokes thinner than the line width may not print: bold fonts and 8 mm or more work best.", lesson: "emboss-name" },
  simplify: { id: "first:simplify", text: "Simplified meshes slice faster; keep the deviation small where details matter.", lesson: "simplify-mesh" },
  orient: { id: "first:orient", text: "Orientation changes supports, strength and time. Compare the suggestions before applying one.", lesson: "auto-orient" },
};
const PREFLIGHT: [RegExp, Omit<Hint, "kind" | "pose" | "tone">][] = [
  [/^(overhangs?|supports)$/, { id: "trouble:overhang", text: "See those highlighted surfaces? They might need a little support, or a different orientation.", lesson: "supports-adhesion" }],
  [/^(open|nonmanifold|repair|self|degenerate|normals)$/, { id: "trouble:mesh", text: "Preflight found a problem in the mesh. Repair fixes most holes locally.", lesson: "mesh-repair" }],
  [/^thin$/, { id: "trouble:thin", text: "Some walls are thinner than the nozzle: they may print weak or not at all.", lesson: "walls-infill-layers" }],
  [/^(contact|adhesion)$/, { id: "trouble:adhesion", text: "A small footprint on the plate: a brim helps it stay put.", lesson: "supports-adhesion" }],
];

export function Hints({ active }: { active: boolean }) {
  const prefs = useGuidance();
  const [hint, setHint] = useState<Hint | null>(null);
  const [shown] = useState(() => new Set<string>());
  useEffect(() => {
    if (!active) return;
    const offer = (h: Hint) => {
      if (shown.has(h.id) || !allows(h.kind, h.id)) return;
      shown.add(h.id);
      setHint(h);
    };
    return onStudio((e, ws) => {
      if (ws !== "main") return;
      if (e.type === "tool-used" && FIRST_USE[e.tool]) offer({ ...FIRST_USE[e.tool]!, kind: "first-use", pose: "tip", tone: "technical" });
      else if (e.type === "preflight") {
        for (const code of e.codes) {
          const m = PREFLIGHT.find(([re]) => re.test(code));
          if (m) { offer({ ...m[1], kind: "troubleshooting", pose: "warning", expression: "concerned", tone: "technical" }); break; }
        }
      } else if (e.type === "slice-complete" && e.materials > 1) {
        offer({ id: "first:multi-material", kind: "first-use", text: "Several materials print with purge between changes: Budget's By material shows how much went to the prime tower, and Lab can compare purge settings.", lesson: "multi-material", pose: "filament", tone: "technical" });
      } else if (e.type === "slice-complete" && !e.blocked) {
        // Guided only: a short, quiet acknowledgement (once per session).
        offer({ id: "react:slice", kind: "reaction", text: "Nice — that's sliced. Have a look through Preview before you download.", pose: "celebrating", expression: "happy", tone: "celebration" });
      } else if (e.type === "slice-failed") {
        offer({ id: "react:failed", kind: "reaction", text: "That slice didn't finish. The message above says why; your plate and settings are unchanged.", pose: "confused", expression: "concerned", tone: "default" });
      }
    });
  }, [active, shown]);
  // Reactions fade on their own.
  useEffect(() => {
    if (hint?.kind !== "reaction") return;
    const t = setTimeout(() => setHint(null), 6000);
    return () => clearTimeout(t);
  }, [hint]);
  // Leaving the workspace (a lesson opened) or switching to Independent hides any hint at once.
  if (!hint || !active || !allows(hint.kind, hint.id, prefs)) return null;
  const lesson = hint.lesson ? lessonById(hint.lesson) : null;
  return (
    <Mascot outfit={outfitFor(hint.tone)} state={hint.pose} expression={hint.expression ?? "neutral"} size="compact" onHide={() => setHint(null)}
      dialogue={<p className="pr-4" data-testid="hint" data-hint={hint.id}>{hint.text}</p>}>
      {hint.kind !== "reaction" && (
        <div className="mt-1.5 flex flex-wrap gap-1.5 text-[12px]">
          {lesson && <button type="button" onClick={() => { setHint(null); startLessonSession(lesson.id); }} className="rounded-md bg-ink px-2 py-1 font-medium text-bg" data-testid="hint-learn">Learn more ({lesson.minutes} min)</button>}
          <button type="button" onClick={() => setHint(null)} className="rounded-md px-2 py-1 text-muted hover:text-ink">Not now</button>
          <button type="button" onClick={() => { dismiss(hint.id); setHint(null); }} className="rounded-md px-2 py-1 text-muted hover:text-ink" data-testid="hint-dismiss">Don&apos;t show again</button>
        </div>
      )}
    </Mascot>
  );
}
