"use client";

/**
 * Visual setting explanations (Experience & Learn): one registry of small interactive
 * illustrations. Each is a drawing, not a slice: it's labelled as an illustration wherever it's
 * shown, moving its slider never slices, and where Spoolroom Lab can measure the same setting the
 * explanation offers that real-engine comparison explicitly.
 */
import { useState, type ReactNode } from "react";
import type { LabParamId } from "@/lib/lab/lab";
import type { SettingId } from "@/lib/slicing/settings/schema";

export interface Explanation {
  id: string;
  title: string;
  /** Settings it explains (the "?" beside them opens it). */
  settings: SettingId[];
  summary: string;
  /** What changes as the control moves (rendered under the drawing). */
  Visual: () => ReactNode;
  /** Spoolroom Lab parameter for a real-engine comparison. */
  lab?: LabParamId;
}

const W = 240, H = 130;
const ink = "var(--ink-2)", accent = "var(--accent)", muted = "var(--line)", warn = "var(--warn)";
const Frame = ({ children, label }: { children: ReactNode; label: string }) => (
  <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-lg border border-line bg-sunken" role="img" aria-label={label}>{children}</svg>
);
function Slider({ label, value, min, max, step, onChange, format }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <label className="mt-2 flex items-center gap-2 text-[12px] text-muted">
      <span className="w-28 shrink-0">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="min-w-0 flex-1" data-testid="explain-slider" />
      <span className="num w-16 text-right text-ink">{format(value)}</span>
    </label>
  );
}
function Choice<T extends string>({ value, options, onChange }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1" role="radiogroup">
      {options.map((o) => <button key={o.v} type="button" role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)} className={`rounded-md border px-2 py-0.5 text-[12px] ${value === o.v ? "border-accent bg-accent/10" : "border-line text-muted"}`}>{o.label}</button>)}
    </div>
  );
}
const Note = ({ children }: { children: ReactNode }) => <p className="mt-1.5 text-[12px] text-muted">{children}</p>;

// ---- illustrations -------------------------------------------------------------------------------

function LayerHeight() {
  const [h, setH] = useState(0.2);
  const steps = Math.round(20 / h);
  const px = 100 / steps; // a 20 mm tall dome drawn 100 px tall
  const rects: ReactNode[] = [];
  for (let i = 0; i < steps; i++) {
    const y = 115 - (i + 1) * px;
    const t = (i + 0.5) / steps;
    const half = 90 * Math.sqrt(Math.max(0, 1 - t * t));
    rects.push(<rect key={i} x={W / 2 - half} y={y} width={half * 2} height={Math.max(px - 0.4, 0.4)} fill={i % 2 ? accent : ink} opacity={0.85} />);
  }
  return (
    <>
      <Frame label="A dome built from layers">{rects}<line x1="10" y1="115.5" x2={W - 10} y2="115.5" stroke={muted} /></Frame>
      <Slider label="Layer height" value={h} min={0.08} max={0.32} step={0.04} onChange={setH} format={(v) => `${v.toFixed(2)} mm`} />
      <Note>A 20 mm part takes <b>{steps}</b> layers — about {(0.2 / h).toFixed(1)}× the time of 0.20 mm. Thinner layers smooth curved and sloped surfaces; vertical walls barely change.</Note>
    </>
  );
}

function Walls() {
  const [n, setN] = useState(2);
  const loops: ReactNode[] = [];
  for (let i = 0; i < n; i++) loops.push(<rect key={i} x={50 + i * 7} y={15 + i * 7} width={140 - i * 14} height={100 - i * 14} fill="none" stroke={i === 0 ? accent : ink} strokeWidth="5" rx="3" />);
  return (
    <>
      <Frame label="A part seen from above with its wall loops">{loops}<rect x={50 + n * 7} y={15 + n * 7} width={Math.max(0, 140 - n * 14)} height={Math.max(0, 100 - n * 14)} fill={muted} opacity={0.4} /></Frame>
      <Slider label="Walls" value={n} min={1} max={6} step={1} onChange={setN} format={(v) => `${v} loops`} />
      <Note>Each wall is one line of plastic around the outline (the outer one in colour). More walls make a much stronger shell, especially for screws and thin parts, at the cost of time and filament.</Note>
    </>
  );
}

function Infill() {
  const [d, setD] = useState(15);
  const gap = d <= 0 ? 999 : Math.max(4, 120 / (d / 5));
  const lines: ReactNode[] = [];
  for (let x = 35; x < 205 && d > 0; x += gap) lines.push(<line key={`a${x}`} x1={x} y1="20" x2={x} y2="110" stroke={ink} strokeWidth="1.5" />);
  for (let y = 20; y < 110 && d > 0; y += gap) lines.push(<line key={`b${y}`} x1="35" y1={y} x2="205" y2={y} stroke={ink} strokeWidth="1.5" />);
  return (
    <>
      <Frame label="Grid infill inside a part"><rect x="30" y="15" width="180" height="100" fill="none" stroke={accent} strokeWidth="5" rx="3" />{lines}</Frame>
      <Slider label="Infill density" value={d} min={0} max={100} step={5} onChange={setD} format={(v) => `${v}%`} />
      <Note>Infill supports the top surfaces and adds stiffness. 10–20% suits most parts; strength rises more from walls than from very dense infill.</Note>
    </>
  );
}

function Patterns() {
  const [p, setP] = useState<"grid" | "gyroid" | "honeycomb" | "triangles" | "line">("grid");
  const out: ReactNode[] = [];
  if (p === "grid" || p === "line") for (let x = 40; x < 200; x += 16) out.push(<line key={x} x1={x} y1="20" x2={p === "grid" ? x : x + 30} y2="110" stroke={ink} strokeWidth="1.5" />);
  if (p === "grid") for (let y = 28; y < 110; y += 16) out.push(<line key={`y${y}`} x1="35" y1={y} x2="205" y2={y} stroke={ink} strokeWidth="1.5" />);
  if (p === "triangles") for (let x = 0; x < 260; x += 22) { out.push(<line key={`t${x}`} x1={x} y1="110" x2={x + 52} y2="20" stroke={ink} strokeWidth="1.5" />); out.push(<line key={`u${x}`} x1={x} y1="20" x2={x + 52} y2="110" stroke={ink} strokeWidth="1.5" />); }
  if (p === "gyroid") for (let y = 26; y < 110; y += 14) out.push(<path key={y} d={`M35 ${y} ${Array.from({ length: 18 }, (_, i) => `Q ${44 + i * 10} ${y + (i % 2 ? 6 : -6)} ${49 + i * 10} ${y}`).join(" ")}`} fill="none" stroke={ink} strokeWidth="1.5" />);
  if (p === "honeycomb") for (let r = 0; r < 6; r++) for (let c = 0; c < 9; c++) { const x = 42 + c * 19 + (r % 2) * 9, y = 26 + r * 15; out.push(<polygon key={`${r}-${c}`} points={`${x},${y - 7} ${x + 8},${y - 3} ${x + 8},${y + 4} ${x},${y + 8} ${x - 8},${y + 4} ${x - 8},${y - 3}`} fill="none" stroke={ink} strokeWidth="1.2" />); }
  return (
    <>
      <Frame label={`${p} infill`}><clipPath id="clipP"><rect x="35" y="20" width="170" height="90" /></clipPath><g clipPath="url(#clipP)">{out}</g><rect x="30" y="15" width="180" height="100" fill="none" stroke={accent} strokeWidth="5" rx="3" /></Frame>
      <Choice value={p} onChange={setP} options={[{ v: "grid", label: "Grid" }, { v: "line", label: "Lines" }, { v: "triangles", label: "Triangles" }, { v: "gyroid", label: "Gyroid" }, { v: "honeycomb", label: "Honeycomb" }]} />
      <Note>Grid and lines are fast; triangles and gyroid spread loads more evenly; gyroid avoids crossing lines in a layer. Differences show in print time — Lab can measure them for your model.</Note>
    </>
  );
}

function TopBottom() {
  const [n, setN] = useState(4);
  const lay = 6;
  const solid = (from: number, k: number, key: string) => Array.from({ length: k }, (_, i) => <rect key={`${key}${i}`} x="50" y={from + i * lay} width="140" height={lay - 1} fill={accent} opacity="0.85" />);
  return (
    <>
      <Frame label="A cut through a part: solid top and bottom layers, sparse infill between">
        <rect x="50" y="10" width="140" height="110" fill="none" stroke={ink} strokeWidth="2" />
        {solid(10, n, "t")}{solid(120 - n * lay, n, "b")}
        {Array.from({ length: 6 }, (_, i) => <line key={i} x1={65 + i * 22} y1={10 + n * lay} x2={65 + i * 22} y2={120 - n * lay} stroke={ink} strokeDasharray="2 3" />)}
      </Frame>
      <Slider label="Top / bottom layers" value={n} min={1} max={8} step={1} onChange={setN} format={(v) => `${v} layers`} />
      <Note>Solid layers close the part. Too few on top and the infill shows through (pillowing); more than ~1 mm rarely helps.</Note>
    </>
  );
}

function Supports() {
  const [type, setType] = useState<"none" | "normal" | "tree">("normal");
  const body = <path d="M95 115 L95 60 L195 45 L195 60 L110 70 L110 115 Z" fill={ink} opacity="0.9" />;
  const cols: ReactNode[] = [];
  if (type === "normal") for (let x = 116; x < 194; x += 9) cols.push(<rect key={x} x={x} y={Math.max(48, 70 - (x - 110) * 0.15)} width="5" height={115 - Math.max(48, 70 - (x - 110) * 0.15)} fill={warn} opacity="0.6" />);
  if (type === "tree") cols.push(<path key="t" d="M150 115 L150 92 M150 92 L125 68 M150 92 L172 62 M172 62 L188 58 M172 62 L160 65" stroke={warn} strokeWidth="4" fill="none" strokeLinecap="round" opacity="0.8" />);
  return (
    <>
      <Frame label="An overhang with supports">{cols}{body}<line x1="10" y1="115.5" x2={W - 10} y2="115.5" stroke={muted} /></Frame>
      <Choice value={type} onChange={setType} options={[{ v: "none", label: "No supports" }, { v: "normal", label: "Normal" }, { v: "tree", label: "Tree" }]} />
      <Note>Plastic can&apos;t be laid on air: overhangs past about 45° need something underneath. Tree supports branch out and touch less; normal supports are sturdier under large flat overhangs.</Note>
    </>
  );
}

function ContactGap() {
  const [z, setZ] = useState(0.2);
  const gap = z * 100;
  return (
    <>
      <Frame label="The gap between support and model">
        <rect x="30" y="20" width="180" height="30" fill={ink} />
        <rect x="30" y={50 + gap} width="180" height="10" fill={warn} opacity="0.85" />
        {Array.from({ length: 8 }, (_, i) => <rect key={i} x={38 + i * 22} y={60 + gap} width="8" height={60 - gap} fill={warn} opacity="0.5" />)}
      </Frame>
      <Slider label="Top Z distance" value={z} min={0} max={0.4} step={0.05} onChange={setZ} format={(v) => `${v.toFixed(2)} mm`} />
      <Note>{z < 0.1 ? "Almost touching: a smoother underside, but supports may fuse to the part." : z > 0.3 ? "A wide gap: supports snap off easily, but the underside sags and roughens." : "A common middle ground: removable supports and a reasonable underside."} Usually one layer height.</Note>
    </>
  );
}

function Adhesion() {
  const [a, setA] = useState<"skirt" | "brim" | "raft">("brim");
  return (
    <>
      <Frame label={`${a} around a part, seen from above`}>
        {a === "raft" && <rect x="55" y="20" width="130" height="90" fill={warn} opacity="0.35" />}
        {a === "brim" && [0, 1, 2, 3].map((i) => <rect key={i} x={75 - i * 5} y={40 - i * 5} width={90 + i * 10} height={50 + i * 10} fill="none" stroke={warn} strokeWidth="3" opacity="0.8" />)}
        {a === "skirt" && <rect x="45" y="12" width="150" height="106" fill="none" stroke={warn} strokeWidth="3" strokeDasharray="0" rx="6" />}
        <rect x="80" y="45" width="80" height="40" fill={ink} />
      </Frame>
      <Choice value={a} onChange={setA} options={[{ v: "skirt", label: "Skirt" }, { v: "brim", label: "Brim" }, { v: "raft", label: "Raft" }]} />
      <Note>{a === "skirt" ? "A loop around the part, not touching it: it primes the nozzle and shows the first layer before the part starts." : a === "brim" ? "Extra loops attached to the first layer: more area holds small or corner-lifting parts. Trim it off after." : "A thick base under the part: for warped beds or tricky materials, at the cost of time and a rougher bottom."}</Note>
    </>
  );
}

function Retraction() {
  const [r, setR] = useState(0.8);
  const strings = Math.max(0, 1 - r / 1.6);
  return (
    <>
      <Frame label="Travel between two towers, with or without strings">
        <rect x="40" y="30" width="40" height="85" fill={ink} /><rect x="160" y="30" width="40" height="85" fill={ink} />
        {[0, 1, 2, 3, 4].map((i) => <path key={i} d={`M80 ${45 + i * 14} Q 120 ${52 + i * 14} 160 ${45 + i * 14}`} stroke={ink} strokeWidth="0.8" fill="none" opacity={strings} />)}
      </Frame>
      <Slider label="Retraction length" value={r} min={0} max={3} step={0.2} onChange={setR} format={(v) => `${v.toFixed(1)} mm`} />
      <Note>Before a travel move the filament is pulled back so the nozzle doesn&apos;t ooze. Too little leaves strings; too much can grind or clog. Direct-drive extruders need less than Bowden setups — keep to your printer profile&apos;s range.</Note>
    </>
  );
}

function Seam() {
  const [s, setS] = useState<"aligned" | "back" | "nearest" | "random">("back");
  const pts = s === "aligned" ? [[60, 30], [60, 50], [60, 70], [60, 90]] : s === "back" ? [[120, 22], [120, 22], [120, 22], [120, 22]] : s === "nearest" ? [[60, 30], [70, 50], [62, 72], [74, 92]] : [[60, 30], [170, 55], [110, 108], [180, 90]];
  return (
    <>
      <Frame label="Where each wall loop starts and ends">
        <rect x="60" y="22" width="120" height="86" fill="none" stroke={ink} strokeWidth="5" rx="4" />
        {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="5" fill={warn} />)}
      </Frame>
      <Choice value={s} onChange={setS} options={[{ v: "aligned", label: "Aligned" }, { v: "back", label: "Back" }, { v: "nearest", label: "Nearest" }, { v: "random", label: "Random" }]} />
      <Note>Every loop has to start somewhere, leaving a small blob or gap. Back hides it behind the part, aligned lines it up in one seam, random scatters it (no line, more texture).</Note>
    </>
  );
}

function LineWidth() {
  const [w, setW] = useState(0.45);
  const px = w * 80;
  return (
    <>
      <Frame label="Extruded lines next to the 0.4 mm nozzle">
        <polygon points="100,10 140,10 128,40 112,40" fill={ink} /><rect x={120 - 16} y="40" width="32" height="4" fill={ink} />
        {[0, 1, 2].map((i) => <rect key={i} x={120 - px / 2 + (i - 1) * px} y="95" width={px - 1} height="14" rx="7" fill={accent} opacity="0.85" />)}
      </Frame>
      <Slider label="Line width" value={w} min={0.3} max={0.8} step={0.05} onChange={setW} format={(v) => `${v.toFixed(2)} mm`} />
      <Note>Lines can be a little narrower or wider than the 0.4 mm nozzle. Wider lines are stronger and faster; narrower ones resolve finer detail. Stay within about 80–150% of the nozzle.</Note>
    </>
  );
}

function VariableLayers() {
  const [adaptive, setAdaptive] = useState(true);
  const rects: ReactNode[] = [];
  let y = 115;
  while (y > 15) {
    const t = (115 - y) / 100;
    const slope = Math.abs(Math.cos(Math.asin(Math.min(1, t))));
    const h = adaptive ? 2 + 8 * slope : 5;
    const half = 90 * Math.sqrt(Math.max(0, 1 - t * t));
    rects.push(<rect key={y} x={W / 2 - half} y={y - h} width={half * 2} height={Math.max(h - 0.4, 0.4)} fill={rects.length % 2 ? accent : ink} opacity="0.85" />);
    y -= h;
  }
  return (
    <>
      <Frame label="A dome sliced with uniform or adaptive layers">{rects}</Frame>
      <Choice value={adaptive ? "a" : "u"} onChange={(v) => setAdaptive(v === "a")} options={[{ v: "u", label: "Uniform" }, { v: "a", label: "Adaptive" }]} />
      <Note>Adaptive layer heights put thin layers where the surface curves and thick ones where it runs straight up — detail where it shows, speed elsewhere. Set it per object under Layer heights.</Note>
    </>
  );
}

export const EXPLANATIONS: Explanation[] = [
  { id: "layerHeight", title: "Layer height", settings: ["layerHeight", "firstLayerHeight"], summary: "How thick each layer is: detail versus time.", Visual: LayerHeight, lab: "layerHeight" },
  { id: "walls", title: "Walls", settings: ["wallLoops"], summary: "Loops around the outline: the part's strong shell.", Visual: Walls, lab: "wallLoops" },
  { id: "infillDensity", title: "Infill density", settings: ["infillDensity"], summary: "How full the inside is.", Visual: Infill, lab: "infillDensity" },
  { id: "infillPattern", title: "Infill patterns", settings: ["infillPattern"], summary: "The shape of the inside.", Visual: Patterns, lab: "infillPattern" },
  { id: "topBottom", title: "Top and bottom layers", settings: ["topLayers", "bottomLayers", "topThickness", "bottomThickness"], summary: "Solid layers that close the part.", Visual: TopBottom },
  { id: "supports", title: "Supports", settings: ["supportEnabled", "supportType", "supportThreshold"], summary: "Something to print overhangs on.", Visual: Supports, lab: "supports" },
  { id: "treeSupports", title: "Tree supports", settings: ["treeBranchAngle", "treeBranchDistance", "treeBranchDiameter", "treeSupportStyle"], summary: "Branching supports that touch the part less.", Visual: Supports, lab: "supports" },
  { id: "supportContact", title: "Support contact distance", settings: ["supportZDistance", "supportBottomZDistance", "supportXYDistance"], summary: "The gap between support and part.", Visual: ContactGap },
  { id: "adhesion", title: "Skirt, brim and raft", settings: ["adhesion", "brimWidth", "skirtLoops", "skirtDistance", "raftLayers"], summary: "Getting the first layer to stay put.", Visual: Adhesion },
  { id: "retraction", title: "Retraction", settings: ["retractionLength", "retractionSpeed", "zHop"], summary: "Pulling filament back to stop strings.", Visual: Retraction },
  { id: "seam", title: "Seam placement", settings: ["seamPosition"], summary: "Where each wall loop starts.", Visual: Seam },
  { id: "lineWidth", title: "Extrusion width", settings: ["lineWidth", "outerWallWidth", "innerWallWidth", "infillWidth", "topSurfaceWidth"], summary: "How wide each line of plastic is.", Visual: LineWidth },
  { id: "variableLayerHeight", title: "Variable layer height", settings: [], summary: "Thin layers only where the shape needs them.", Visual: VariableLayers },
];

export const explanationFor = (setting: SettingId) => EXPLANATIONS.find((e) => e.settings.includes(setting)) ?? null;
export const explanationById = (id: string) => EXPLANATIONS.find((e) => e.id === id) ?? null;
