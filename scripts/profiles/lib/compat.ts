/**
 * Preset compatibility as the desktop app decides it (docs/PRINTER_REGISTRY.md):
 * `compatible_printers` (a list of machine preset names) wins when non-empty; otherwise
 * `compatible_printers_condition`; neither means compatible with every machine of the vendor.
 *
 * Conditions are parsed with a deliberately small grammar, the one upstream uses at the pinned
 * tag: terms joined by `and`, each `key=~/re/`, `key!~/re/`, `key[i]==number` or a bare boolean
 * key. Anything else is reported as unsupported and treated as incompatible: an unparsed
 * condition never widens compatibility.
 */
import type { Json } from "./upstream";

export type Verdict = { ok: true } | { ok: false; unsupported?: string };

const first = (v: unknown): unknown => (Array.isArray(v) ? v[0] : v);
const str = (v: unknown): string => (Array.isArray(v) ? v.join(";") : v === undefined || v === null ? "" : String(v));

export function evalCondition(cond: string, machine: Json): Verdict {
  const terms = cond.trim().split(/\s+and\s+/);
  for (const t of terms) {
    let m: RegExpMatchArray | null;
    if ((m = /^([a-z_]+)(=~|!~)\/(.*)\/$/.exec(t))) {
      let re: RegExp;
      try {
        re = new RegExp(m[3], "s");
      } catch {
        return { ok: false, unsupported: `bad regular expression in “${t}”` };
      }
      const hit = re.test(str(machine[m[1]]));
      if ((m[2] === "=~") !== hit) return { ok: false };
    } else if ((m = /^([a-z_]+)\[(\d+)\]\s*==\s*(-?\d+(?:\.\d+)?)$/.exec(t))) {
      const v = machine[m[1]];
      const x = Number(Array.isArray(v) ? v[Number(m[2])] : Number(m[2]) === 0 ? v : undefined);
      if (!(Math.abs(x - Number(m[3])) < 1e-9)) return { ok: false };
    } else if ((m = /^([a-z_]+)$/.exec(t))) {
      const v = str(first(machine[m[1]])).trim().toLowerCase();
      if (!(v === "1" || v === "true")) return { ok: false };
    } else return { ok: false, unsupported: `unsupported condition term “${t}”` };
  }
  return { ok: true };
}

export function compatible(preset: Json, machineName: string, machine: Json): Verdict {
  const list = preset.compatible_printers;
  if (Array.isArray(list) && list.length > 0) return list.includes(machineName) ? { ok: true } : { ok: false };
  const cond = preset.compatible_printers_condition;
  if (typeof cond === "string" && cond.trim()) return evalCondition(cond, machine);
  return { ok: true };
}
