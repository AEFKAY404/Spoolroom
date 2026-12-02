/**
 * Plate arrangement. The provider interface lets a better packer (or a slicing engine's own
 * arrange API) replace this one without touching the workspace.
 *
 * The built-in provider packs **axis-aligned footprints** (each object's transformed
 * bounding rectangle, plus spacing) in deterministic shelves: largest first, left to right,
 * front to back. It never rotates objects and isn't optimal — a round or L-shaped part
 * reserves its whole rectangle. Anything that doesn't fit is reported, never overlapped,
 * shrunk or removed.
 */
export interface Footprint {
  id: string;
  /** Size on the plate (mm), X and Y. */
  w: number;
  d: number;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ArrangeResult {
  /** New footprint centres (mm, printer XY). */
  placed: Map<string, [number, number]>;
  unplaced: { id: string; reason: string }[];
}

export interface ArrangeProvider {
  readonly name: string;
  arrange(items: Footprint[], plate: Rect, spacing: number): ArrangeResult;
}

export const shelfPacker: ArrangeProvider = {
  name: "Shelf packing (bounding rectangles)",
  arrange(items, plate, spacing) {
    const W = plate.x1 - plate.x0;
    const D = plate.y1 - plate.y0;
    const placed = new Map<string, [number, number]>();
    const unplaced: ArrangeResult["unplaced"] = [];
    // Deterministic order: deepest first, then widest, then id.
    const order = [...items].sort((a, b) => b.d - a.d || b.w - a.w || a.id.localeCompare(b.id));
    const shelves: { y: number; h: number; x: number }[] = [];
    let nextY = spacing / 2;
    for (const it of order) {
      const w = it.w + spacing;
      const d = it.d + spacing;
      if (it.w > W || it.d > D) {
        unplaced.push({ id: it.id, reason: `Larger than the printable area (${it.w.toFixed(1)} × ${it.d.toFixed(1)} mm on a ${W} × ${D} mm plate). Scale it down or rotate it.` });
        continue;
      }
      let shelf = shelves.find((s) => s.x + w <= W + spacing / 2 && d <= s.h);
      if (!shelf && nextY + d <= D + spacing / 2) {
        shelf = { y: nextY, h: d, x: spacing / 2 };
        shelves.push(shelf);
        nextY += d;
      }
      if (!shelf) {
        unplaced.push({ id: it.id, reason: "No room left on the plate at this spacing. Remove or scale objects, or reduce the spacing." });
        continue;
      }
      placed.set(it.id, [plate.x0 + shelf.x + it.w / 2, plate.y0 + shelf.y + it.d / 2]);
      shelf.x += w;
    }
    // Centre the packed block on the plate (keeps objects away from edges and clips).
    if (placed.size) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [id, [x, y]] of placed) {
        const it = items.find((i) => i.id === id)!;
        minX = Math.min(minX, x - it.w / 2);
        maxX = Math.max(maxX, x + it.w / 2);
        minY = Math.min(minY, y - it.d / 2);
        maxY = Math.max(maxY, y + it.d / 2);
      }
      const dx = (plate.x0 + plate.x1) / 2 - (minX + maxX) / 2;
      const dy = (plate.y0 + plate.y1) / 2 - (minY + maxY) / 2;
      for (const [id, [x, y]] of placed) placed.set(id, [x + dx, y + dy]);
    }
    return { placed, unplaced };
  },
};

const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * A free spot for one new footprint among existing ones: tries the plate centre first, then
 * rings around it in `step` mm increments. Returns null when nothing fits (the caller keeps
 * the object and reports it).
 */
export function findFreeSpot(item: { w: number; d: number }, plate: Rect, occupied: Rect[], spacing: number, step = 5): [number, number] | null {
  const cx = (plate.x0 + plate.x1) / 2;
  const cy = (plate.y0 + plate.y1) / 2;
  const fits = (x: number, y: number) => {
    const r = { x0: x - item.w / 2, y0: y - item.d / 2, x1: x + item.w / 2, y1: y + item.d / 2 };
    if (r.x0 < plate.x0 || r.y0 < plate.y0 || r.x1 > plate.x1 || r.y1 > plate.y1) return false;
    const grown = { x0: r.x0 - spacing, y0: r.y0 - spacing, x1: r.x1 + spacing, y1: r.y1 + spacing };
    return !occupied.some((o) => overlaps(grown, o));
  };
  if (fits(cx, cy)) return [cx, cy];
  const maxR = Math.max(plate.x1 - plate.x0, plate.y1 - plate.y0);
  for (let r = step; r <= maxR; r += step) {
    for (let i = -r; i <= r; i += step) {
      for (const [x, y] of [[cx + i, cy - r], [cx + i, cy + r], [cx - r, cy + i], [cx + r, cy + i]]) if (fits(x, y)) return [x, y];
    }
  }
  return null;
}

export { overlaps as rectsOverlap };
