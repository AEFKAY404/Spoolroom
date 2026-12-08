/**
 * Geometry-tool metadata kept with objects in projects (schema 5, v2.11): where derived geometry
 * came from, the connectors a cut added, and an editable text definition. Read from untrusted
 * files: every field is checked and anything unexpected is dropped, never trusted.
 */
import { CONNECTOR_KINDS, type ConnectorSpec } from "./connectors";
import { MAX_TEXT, TEXT_FONTS, type TextDefinition } from "./text";

export interface ProvenanceMeta {
  op: "cut" | "connectors" | "boolean" | "text" | "simplify" | "cleanup";
  from: string[];
  detail?: string;
  connectors?: ConnectorSpec[];
}

const OPS = ["cut", "connectors", "boolean", "text", "simplify", "cleanup"] as const;
const num = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
const str = (x: unknown, max: number) => typeof x === "string" && x.length <= max;

export function cleanConnector(raw: unknown): ConnectorSpec | null {
  const c = raw as Partial<ConnectorSpec> | null;
  if (!c || !CONNECTOR_KINDS.some((k) => k.id === c.kind)) return null;
  if (!num(c.size, 0.1, 200) || !num(c.length, 0.1, 500) || !num(c.clearance, 0, 5) || !num(c.u, -1e4, 1e4) || !num(c.v, -1e4, 1e4) || !num(c.rotationDeg, -3600, 3600)) return null;
  if (c.depth !== undefined && !num(c.depth, 0.1, 500)) return null;
  return { kind: c.kind!, size: c.size!, length: c.length!, clearance: c.clearance!, u: c.u!, v: c.v!, rotationDeg: c.rotationDeg!, ...(c.depth !== undefined ? { depth: c.depth } : {}) };
}

export function cleanProvenance(raw: unknown): ProvenanceMeta | undefined {
  const p = raw as Partial<ProvenanceMeta> | null;
  if (!p || typeof p !== "object" || !OPS.includes(p.op as (typeof OPS)[number])) return undefined;
  const from = Array.isArray(p.from) ? p.from.filter((x) => str(x, 200)).slice(0, 20) as string[] : [];
  const out: ProvenanceMeta = { op: p.op!, from };
  if (str(p.detail, 300)) out.detail = p.detail;
  if (Array.isArray(p.connectors)) {
    const cs = p.connectors.slice(0, 32).map(cleanConnector).filter((c): c is ConnectorSpec => !!c);
    if (cs.length) out.connectors = cs;
  }
  return out;
}

export function cleanTextDefinition(raw: unknown): TextDefinition | undefined {
  const t = raw as Partial<TextDefinition> | null;
  if (!t || typeof t !== "object" || !str(t.text, MAX_TEXT) || !TEXT_FONTS.some((f) => f.id === t.font)) return undefined;
  if (!num(t.size, 0.5, 500) || !num(t.thickness, 0.05, 100) || !num(t.spacing, -50, 50) || !num(t.rotationDeg, -3600, 3600)) return undefined;
  if (!["left", "center", "right"].includes(t.align as string) || !["standalone", "emboss", "engrave"].includes(t.mode as string)) return undefined;
  return { text: t.text!, font: t.font!, size: t.size!, thickness: t.thickness!, spacing: t.spacing!, align: t.align!, mode: t.mode!, rotationDeg: t.rotationDeg! };
}
