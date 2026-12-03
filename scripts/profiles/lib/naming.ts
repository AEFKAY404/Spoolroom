/** Display names for registry printers (docs/PRINTER_REGISTRY.md). */

/**
 * A variant is shown as its model name, unless another variant of the same model has the same
 * nozzle (e.g. the SV06's standard and high-speed hot ends): then its full upstream name.
 */
export function displayNames(variants: { id: string; name: string; model: string; nozzle: number }[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const v of variants) count.set(`${v.model}\u0000${v.nozzle}`, (count.get(`${v.model}\u0000${v.nozzle}`) ?? 0) + 1);
  return new Map(variants.map((v) => [v.id, (count.get(`${v.model}\u0000${v.nozzle}`) ?? 0) > 1 ? v.name : v.model]));
}
