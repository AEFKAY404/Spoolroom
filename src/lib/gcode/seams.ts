/**
 * Seam positions (v2.6): where each outer-wall loop starts — the nozzle position when an
 * `;TYPE:Outer wall` block begins. Read from the G-code, so it shows where the engine actually
 * put the seams (painted preferences can still be overridden by other constraints).
 */
export function seamPoints(text: string, max = 200_000): Float32Array {
  const out: number[] = [];
  let x = 0, y = 0, z = 0, pending = false;
  let i = 0;
  while (i < text.length && out.length < max * 3) {
    let j = text.indexOf("\n", i);
    if (j < 0) j = text.length;
    const line = text.slice(i, j);
    i = j + 1;
    if (line.startsWith(";TYPE:")) { pending = /^;TYPE:Outer wall/i.test(line); continue; }
    if (line.charCodeAt(0) !== 71 /* G */ || !/^G[0-3][ \t]/.test(line)) continue;
    const v = (k: string) => { const m = line.match(new RegExp(`[ \\t]${k}(-?\\d*\\.?\\d+)`)); return m ? +m[1] : null; };
    const nx = v("X") ?? x, ny = v("Y") ?? y, nz = v("Z") ?? z, e = v("E") ?? 0;
    if (pending && e > 0 && (nx !== x || ny !== y)) { out.push(x, y, z); pending = false; }
    x = nx; y = ny; z = nz;
  }
  return new Float32Array(out);
}
