"use client";

import { useEffect, useRef } from "react";

/**
 * The landing page's hero: a model printing itself, layer by layer, as toolpaths. A plain 2D
 * canvas (no Studio renderer, no workers): an isometric stack of layer outlines over the faint
 * silhouette of the finished part. Pauses when off screen; a still frame with reduced motion.
 */
const LAYERS = 92;
const POINTS = 72;

/** One layer's outline (model units): a soft-cornered block that narrows and turns as it rises. */
function contour(t: number): [number, number][] {
  const w = 1.25 - 0.28 * t, d = 0.82 - 0.12 * t, twist = 0.55 * t, n = 4.2;
  const out: [number, number][] = [];
  for (let i = 0; i < POINTS; i++) {
    const a = (i / POINTS) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    const x = w * Math.sign(c) * Math.abs(c) ** (2 / n), y = d * Math.sign(s) * Math.abs(s) ** (2 / n);
    out.push([x * Math.cos(twist) - y * Math.sin(twist), x * Math.sin(twist) + y * Math.cos(twist)]);
  }
  return out;
}

const SHAPES = Array.from({ length: LAYERS }, (_, k) => contour(k / (LAYERS - 1)));

export function LayerHero() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, raf = 0, visible = true, t0 = performance.now();
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, devicePixelRatio || 1);
      w = r.width; h = r.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (now: number) => {
      const cycle = 9000, p = still ? 1 : ((now - t0) % cycle) / cycle;
      // 0–0.78 printing, then hold, then fade out.
      const progress = Math.min(1, p / 0.78);
      const fade = p > 0.92 ? 1 - (p - 0.92) / 0.08 : 1;
      ctx.clearRect(0, 0, w, h);
      const scale = Math.min(w, h * 1.35) * 0.3, cx = w / 2, base = h * 0.8, layerH = (h * 0.56) / LAYERS;
      const iso = (x: number, y: number, k: number): [number, number] => [cx + (x - y) * 0.866 * scale, base + (x + y) * 0.5 * scale - k * layerH];
      // Build plate grid.
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(243,242,237,0.06)";
      for (let g = -6; g <= 6; g++) {
        const a = iso(g * 0.3, -1.8, 0), b = iso(g * 0.3, 1.8, 0), c = iso(-1.8, g * 0.3, 0), e = iso(1.8, g * 0.3, 0);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.moveTo(c[0], c[1]); ctx.lineTo(e[0], e[1]); ctx.stroke();
      }
      const printed = progress * LAYERS;
      const full = Math.floor(printed);
      for (let k = 0; k < LAYERS; k++) {
        const pts = SHAPES[k];
        const done = k < full, current = k === full && progress < 1;
        if (!done && !current) {
          // The finished part's silhouette, waiting to be printed.
          if (k % 3) continue;
          ctx.strokeStyle = `rgba(243,242,237,${0.05 * fade})`;
        } else {
          const glow = done ? Math.max(0, 1 - (printed - k) / 10) : 1;
          ctx.strokeStyle = `rgba(255,${Math.round(97 + 60 * glow)},${Math.round(39 + 40 * glow)},${(0.5 + 0.5 * (k / LAYERS)) * fade})`;
        }
        ctx.lineWidth = done || current ? 1.15 : 1;
        const upto = current ? Math.max(2, Math.floor((printed - k) * POINTS)) : POINTS;
        ctx.beginPath();
        for (let i = 0; i <= upto; i++) {
          const [x, y] = pts[i % POINTS];
          const [sx, sy] = iso(x, y, k);
          if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
        if (current) {
          const [x, y] = pts[upto % POINTS];
          const [sx, sy] = iso(x, y, k);
          ctx.fillStyle = `rgba(255,214,190,${fade})`;
          ctx.beginPath(); ctx.arc(sx, sy, 2.6, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = `rgba(255,97,39,${0.18 * fade})`;
          ctx.beginPath(); ctx.arc(sx, sy, 9, 0, Math.PI * 2); ctx.fill();
        }
      }
      // The top printed layer shows its infill: the inside of a layer, not only its walls.
      const top = Math.min(LAYERS - 1, Math.max(0, full - 1));
      if (full > 0) {
        const pts = SHAPES[top];
        ctx.save();
        ctx.beginPath();
        pts.forEach(([x, y], i) => { const [sx, sy] = iso(x * 0.9, y * 0.9, top); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
        ctx.closePath();
        ctx.clip();
        ctx.strokeStyle = `rgba(255,97,39,${0.22 * fade})`;
        ctx.lineWidth = 1;
        for (let g = -12; g <= 12; g++) {
          const a = iso(g * 0.14 - 1.6, -1.6, top), b = iso(g * 0.14 + 1.6, 1.6, top);
          ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        }
        ctx.restore();
      }
      if (!still && visible) raf = requestAnimationFrame(draw);
    };
    const ro = new ResizeObserver(() => { resize(); if (still) draw(performance.now()); });
    ro.observe(canvas);
    resize();
    const io = new IntersectionObserver(([e]) => {
      const was = visible;
      visible = e.isIntersecting;
      if (visible && !was && !still) { t0 = performance.now() - 0; raf = requestAnimationFrame(draw); }
      if (!visible) cancelAnimationFrame(raf);
    });
    io.observe(canvas);
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); };
  }, []);
  return <canvas ref={ref} className="h-full w-full" role="img" aria-label="A part being printed layer by layer: toolpaths rising over the outline of the finished model" />;
}
