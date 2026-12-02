import type { LayerInfo, SegmentChunk } from "./types";

/**
 * Lookups for playback, all O(log n): which layer a sequence number / time falls in, and
 * where the nozzle is. Chunks of each kind are produced in print order, so `seq`, `t0` and
 * `t1` are ascending within and across chunks of the same kind.
 */
export class PlaybackIndex {
  private extrude: SegmentChunk[] = [];
  private travel: SegmentChunk[] = [];

  add(c: SegmentChunk) {
    (c.kind === "extrude" ? this.extrude : this.travel).push(c);
  }

  clear() {
    this.extrude = [];
    this.travel = [];
  }

  /** Total drawn segments (sequence numbers run 0…total-1, shared by both kinds). */
  get total() {
    const last = (list: SegmentChunk[]) => (list.length ? list[list.length - 1].seq[list[list.length - 1].count - 1] + 1 : 0);
    return Math.max(last(this.extrude), last(this.travel));
  }

  get duration() {
    const last = (list: SegmentChunk[]) => (list.length ? list[list.length - 1].t1[list[list.length - 1].count - 1] : 0);
    return Math.max(last(this.extrude), last(this.travel));
  }

  /** Nozzle position at the end of segment `seq` (sequence mode). */
  nozzleAtSeq(seq: number): [number, number, number] | null {
    for (const list of [this.extrude, this.travel]) {
      const hit = find(list, (c, i) => c.seq[i], seq);
      if (hit && hit.c.seq[hit.i] === Math.floor(seq)) {
        const o = hit.i * 6;
        return [hit.c.pos[o + 3], hit.c.pos[o + 4], hit.c.pos[o + 5]];
      }
    }
    return null;
  }

  /** Nozzle position at time `t` (time mode), interpolated along the active segment. */
  nozzleAtTime(t: number): [number, number, number] | null {
    let best: [number, number, number] | null = null;
    let bestT1 = -1;
    for (const list of [this.extrude, this.travel]) {
      const hit = find(list, (c, i) => c.t0[i], t);
      if (!hit) continue;
      const { c, i } = hit;
      const t0 = c.t0[i];
      const t1 = c.t1[i];
      const o = i * 6;
      const f = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 1;
      if (t0 <= t && t0 > bestT1) {
        bestT1 = t0;
        best = [c.pos[o] + (c.pos[o + 3] - c.pos[o]) * f, c.pos[o + 1] + (c.pos[o + 4] - c.pos[o + 1]) * f, c.pos[o + 2] + (c.pos[o + 5] - c.pos[o + 2]) * f];
      }
    }
    return best;
  }
}

/** Finds the last segment whose key ≤ value across a list of chunks (binary search). */
function find(list: SegmentChunk[], key: (c: SegmentChunk, i: number) => number, value: number) {
  let lo = 0;
  let hi = list.length - 1;
  let chunk = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (key(list[mid], 0) <= value) {
      chunk = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (chunk < 0) return null;
  const c = list[chunk];
  let a = 0;
  let b = c.count - 1;
  let idx = 0;
  while (a <= b) {
    const m = (a + b) >> 1;
    if (key(c, m) <= value) {
      idx = m;
      a = m + 1;
    } else b = m - 1;
  }
  return { c, i: idx };
}

/** Layer containing a sequence number (layers are in print order). */
export function layerAtSeq(layers: LayerInfo[], seq: number): LayerInfo | null {
  return search(layers, (l) => l.seqStart, seq);
}

/** Layer containing a time in seconds. */
export function layerAtTime(layers: LayerInfo[], t: number): LayerInfo | null {
  return search(layers, (l) => l.t0, t);
}

function search(layers: LayerInfo[], key: (l: LayerInfo) => number, v: number) {
  let lo = 0;
  let hi = layers.length - 1;
  let ans: LayerInfo | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (key(layers[mid]) <= v) {
      ans = layers[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans ?? layers[0] ?? null;
}
