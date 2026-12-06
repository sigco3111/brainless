// The results figure (PLAN M4 task 5): an SVG journal plate in the SF8 grammar (ART_BIBLE 8) with the
// layout adopted from the reference build (docs/ANTIGRAVITY_COMPARISON.md, item 1):
//   Fig. 1  your network beside the real one (or the paper's), on the same map, same scale
//   Fig. 2  each measure as a horizontal axis: the published band shaded, a diamond for the real or
//           paper value, small ticks for reference graphs, a dot for your run
//   stat cards, the paper card with the citation, and a rubber stamp for the medal.
// Ink on paper, single weight, no drop shadows. Pure SVG (no foreignObject), so it can be rasterized
// for posters later. planPlate() computes every text box and runs the overlap check; the component
// only draws the plan.
import type { Graph } from '../../analysis/graph.ts';
import { assertNoOverlaps, findOverlaps, layoutLabels, textSize, wrapText, type Box, type FontKind, type LabelSpec } from './layout.ts';

export type Vec2 = [number, number];

export interface PlateMap {
  title: string;
  /** Network drawn in the panel (dish units). */
  graph: Graph | null;
  /** Food nodes (dish units); `big` marks the hub or capital. */
  nodes: { x: number; y: number; big?: boolean }[];
  /** Lit areas (sea, outside the country), drawn as a pale hatch. */
  mask?: Vec2[][];
  /** Maze walls (capsules x0, y0, x1, y1, r) drawn as plastic. */
  walls?: [number, number, number, number, number][];
  /** Food blocks (rects x0, y0, x1, y1). */
  blocks?: [number, number, number, number][];
  /** The scored route (dish units): drawn bold, with the rest of the network thin (what the score was computed from). */
  route?: Vec2[] | null;
  /** True for the player's run (warm ink), false for the reference (ink). */
  yours: boolean;
  /** Levels 5 to 9: real snapshots of the dish, a 2 by 2 grid in row order (rows: the two conditions, columns: two moments). */
  tiles?: PlateTile[];
  /** Levels 5 to 9: the paper's figure redrawn in the plate style, with the run's own series on it. */
  chart?: PlateChart;
}

/** One lane of the dish at one moment: a raster of what grew (an image URL), drawn on the plate paper. */
export interface PlateTile {
  /** PNG data URL of the lane's thickness (warm ink on transparent), or null when it was not captured. */
  href: string | null;
  /** Short label printed in the tile's corner. */
  label: string;
  /** Food in the lane (lane units, 0..1 across the tile). */
  nodes: { x: number; y: number; big?: boolean }[];
  /** Barriers in the lane (capsules x0, y0, x1, y1, r in lane units). */
  walls?: [number, number, number, number, number][];
  /** A lit lane (light or a lamp): pale hatch over the tile. */
  lit?: boolean;
}

export interface PlateChartSeries {
  pts: Vec2[];
  /** The player's run (warm ink) or a reference (ink). */
  yours: boolean;
  label: string;
  dash?: boolean;
  dots?: boolean;
  /** Thin and faint (a single trial behind the group mean). */
  faint?: boolean;
}

/** A small line chart in the plate's ink grammar. */
export interface PlateChart {
  xLabel: string;
  yLabel: string;
  x: [number, number];
  y: [number, number];
  xTicks: number[];
  yTicks: number[];
  xFmt?: PlateAxis['fmt'];
  yFmt?: PlateAxis['fmt'];
  series: PlateChartSeries[];
  /** Shaded spans on the x axis (pulses). */
  bands?: { x0: number; x1: number }[];
  /** Dashed verticals (expected times), with an optional label at the top. */
  vlines?: { x: number; label?: string }[];
  /** Diamonds for the paper's values. */
  refs?: { x: number; y: number; label: string }[];
}

export interface PlateAxis {
  id: string;
  label: string;
  note: string;
  min: number;
  max: number;
  ticks: number[];
  /** Shaded band (published range) and its label. */
  band?: { lo: number; hi: number; label: string };
  /** A limit line (pass threshold) and its label. */
  limit?: { value: number; label: string };
  /** The real or paper value (diamond). */
  ref?: { value: number; label: string };
  /** Reference graphs (small open ticks). */
  marks?: { value: number; label: string }[];
  /** Your run (dot). NaN draws "not measured". */
  you: number;
  /** Tick formatter. */
  fmt?: 'x2' | 'pct' | 'int' | 'x1';
}

export interface PlateData {
  plate: number;
  title: string;
  subtitle: string;
  maps: [PlateMap, PlateMap];
  /** Fig. 1 caption. */
  caption: string;
  axes: PlateAxis[];
  stats: { label: string; value: string }[];
  citation: string;
  finding: string;
  stamp: { text: string; sub: string; tier: 'gold' | 'silver' | 'bronze' | null };
  /** Small print under the plate. */
  footnote?: string;
  /** The run's own numbers in one plain sentence, for the result card beside the plate (same values as the axes). */
  verdict?: string;
}

// ---------- geometry ----------
export const PLATE_W = 1600;
export const PLATE_H = 1000;
const M = 56;
const FIG1 = { x: M, y: 214, w: 860, h: 410 };
const PANEL = 410;
const PANEL_GAP = FIG1.w - 2 * PANEL;
const FIG2 = { x: 978, y: 200, w: PLATE_W - M - 978 };
const AXIS_H = 132;
const PAPER = { x: M, y: 798, w: PLATE_W - 2 * M, h: 146 };

export interface TextItem extends Box { text: string; size: number; font: FontKind; anchor?: 'start' | 'middle' | 'end'; italic?: boolean; weight?: number; fill?: string; ls?: number; upper?: boolean }

export interface AxisPlan {
  axis: PlateAxis;
  x0: number; x1: number; y: number;
  sx: (v: number) => number;
}

export interface ChartPlan {
  x0: number; x1: number; y0: number; y1: number;
  sx: (v: number) => number;
  sy: (v: number) => number;
  /** Legend swatches (left end of each entry). */
  legend: { x: number; y: number; s: PlateChartSeries }[];
}

export interface TilePlan { x: number; y: number; size: number; tile: PlateTile }

export interface PlatePlan {
  data: PlateData;
  texts: TextItem[];
  axes: AxisPlan[];
  panels: { x: number; y: number; size: number; map: PlateMap; view: { x: number; y: number; s: number }; chart?: ChartPlan; tiles?: TilePlan[] }[];
  stats: { x: number; y: number; w: number; h: number }[];
  stamp: { x: number; y: number; w: number; h: number; angle: number };
  /** Text boxes that overlap (empty for a good plate). */
  overlaps: [string, string][];
}

/** How the plate prints a value (axes, labels); the result card's sentence uses the same formatter. */
export const fmtV = (v: number, f: PlateAxis['fmt'] = 'x2'): string => {
  if (!Number.isFinite(v)) return 'n/a';
  if (f === 'pct') return `${Math.round(v * 100)}%`;
  if (f === 'int') return String(Math.round(v));
  if (f === 'x1') return v.toFixed(1);
  return v.toFixed(2);
};

/** Square view over the content of both maps (dish units), so the two panels share one scale. */
function sharedView(maps: readonly PlateMap[]): { x: number; y: number; s: number } {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const m of maps) {
    for (const n of m.nodes) add(n.x, n.y);
    for (const r of m.blocks ?? []) { add(r[0], r[1]); add(r[2], r[3]); }
    for (const w of m.walls ?? []) { add(w[0], w[1]); add(w[2], w[3]); }
  }
  if (!Number.isFinite(x0)) return { x: 0.03, y: 0.03, s: 0.94 };
  const pad = Math.max(x1 - x0, y1 - y0) * 0.1 + 0.02;
  const s = Math.max(x1 - x0, y1 - y0) + 2 * pad;
  return { x: (x0 + x1) / 2 - s / 2, y: (y0 + y1) / 2 - s / 2, s };
}

export function planPlate(data: PlateData): PlatePlan {
  const texts: TextItem[] = [];
  const t = (id: string, text: string, x: number, y: number, size: number, font: FontKind, o: Partial<TextItem> = {}): TextItem => {
    const shown = o.upper ? text.toUpperCase() : text;
    const sz = textSize(shown, size, font);
    const w = sz.w + (o.ls ? o.ls * shown.length : 0);
    const bx = o.anchor === 'middle' ? x - w / 2 : o.anchor === 'end' ? x - w : x;
    const item: TextItem = { id, text: shown, x: bx, y: y - size, w, h: sz.h, size, font, ...o };
    texts.push(item);
    return item;
  };

  // Header and stamp.
  t('plate', `Plate ${data.plate}`, M, 82, 17, 'mono', { upper: true, ls: 2.4, fill: 'graphite' });
  t('title', data.title, M, 132, 40, 'serifBold', { weight: 700 });
  t('subtitle', data.subtitle, M, 168, 20, 'serif', { italic: true, fill: 'graphite' });
  const stampW = Math.max(250, Math.min(380, textSize(data.stamp.text, 26, 'serifBold').w + 48));
  const stamp = { x: PLATE_W - M - stampW, y: 58, w: stampW, h: 104, angle: -5 };
  t('stamp', data.stamp.text, stamp.x + stamp.w / 2, stamp.y + 52, 26, 'serifBold', { anchor: 'middle', weight: 700, fill: 'stamp' });
  t('stamp-sub', data.stamp.sub, stamp.x + stamp.w / 2, stamp.y + 84, 15, 'mono', { anchor: 'middle', upper: true, ls: 1.6, fill: 'stamp' });

  // Fig. 1: two panels on one scale.
  const view = sharedView(data.maps);
  const panels = data.maps.map((map, i) => ({ x: FIG1.x + i * (PANEL + PANEL_GAP), y: FIG1.y, size: PANEL, map, view }));
  panels.forEach((p, i) => t(`panel-${i}`, `${'ab'[i]}. ${p.map.title}`, p.x, p.y - 12, 17, 'mono', { fill: 'graphite' }));
  const chartLabels: LabelSpec[] = [];
  const chartFixed: Box[] = [];
  const chartFrames: Box[] = [];
  panels.forEach((p, i) => {
    const pp = p as PlatePlan['panels'][number];
    if (p.map.tiles?.length) {
      const gap = 6; const ts = (p.size - 3 * gap) / 2;
      pp.tiles = p.map.tiles.slice(0, 4).map((tile, k) => {
        const tx = p.x + gap + (k % 2) * (ts + gap); const ty = p.y + gap + Math.floor(k / 2) * (ts + gap);
        t(`tile-${i}-${k}`, tile.label, tx + 7, ty + 18, 12, 'mono', { fill: 'graphite' });
        return { x: tx, y: ty, size: ts, tile };
      });
    }
    const c = p.map.chart;
    if (!c) return;
    // Legend rows at the top (two entries a row), the y label over the plot, ticks and the x label under it.
    const legend: ChartPlan['legend'] = [];
    const named = c.series.filter((s) => s.label);
    const colW = (p.size - 24) / 2;
    // Two entries a row when every label fits its half, otherwise one a row.
    const per = named.every((s) => textSize(s.label, 12, 'mono').w + 38 <= colW) ? 2 : 1;
    named.forEach((s, k) => {
      const lx = p.x + 12 + (k % per) * colW; const ly = p.y + 20 + Math.floor(k / per) * 18;
      legend.push({ x: lx, y: ly - 4, s });
      t(`chart-${i}-leg-${k}`, s.label, lx + 30, ly, 12, 'mono', { fill: s.yours ? 'you' : 'graphite' });
    });
    const legH = Math.ceil(named.length / per) * 18;
    t(`chart-${i}-ylabel`, c.yLabel, p.x + 12, p.y + 22 + legH + 12, 12, 'mono', { fill: 'graphite' });
    const x0 = p.x + 52; const x1 = p.x + p.size - 16; const y0 = p.y + 22 + legH + 28; const y1 = p.y + p.size - 46;
    const sx = (v: number) => x0 + ((Math.min(c.x[1], Math.max(c.x[0], v)) - c.x[0]) / (c.x[1] - c.x[0])) * (x1 - x0);
    const sy = (v: number) => y1 - ((Math.min(c.y[1], Math.max(c.y[0], v)) - c.y[0]) / (c.y[1] - c.y[0])) * (y1 - y0);
    for (const v of c.xTicks) t(`chart-${i}-xt-${v}`, fmtV(v, c.xFmt ?? 'int'), sx(v), y1 + 18, 12, 'mono', { anchor: 'middle', fill: 'graphite' });
    for (const v of c.yTicks) t(`chart-${i}-yt-${v}`, fmtV(v, c.yFmt ?? 'x1'), x0 - 6, sy(v) + 5, 12, 'mono', { anchor: 'end', fill: 'graphite' });
    t(`chart-${i}-xlabel`, c.xLabel, (x0 + x1) / 2, y1 + 38, 12, 'mono', { anchor: 'middle', fill: 'graphite' });
    chartFrames.push({ id: `chart-${i}-frame`, x: x0, y: y0 - 14, w: x1 - x0, h: y1 - y0 + 14 });
    chartFixed.push({ id: `chart-${i}-axis`, x: x0 - 2, y: y1 - 2, w: x1 - x0 + 4, h: 4 });
    for (const [k, v] of (c.vlines ?? []).entries()) if (v.label) { const s = textSize(v.label, 11, 'mono'); chartLabels.push({ id: `chart-${i}-vl-${k}`, ax: sx(v.x), ay: y0, w: s.w, h: s.h, candidates: [[-s.w / 2, -s.h - 1], [3, -s.h - 1], [-s.w - 3, -s.h - 1], [3, 2], [-s.w - 3, 2]] }); }
    for (const [k, r] of (c.refs ?? []).entries()) { const s = textSize(r.label, 11, 'mono'); chartLabels.push({ id: `chart-${i}-ref-${k}`, ax: sx(r.x), ay: sy(r.y), w: s.w, h: s.h, candidates: [[-s.w - 12, -s.h / 2], [-s.w / 2, -s.h - 10], [-s.w / 2, 10], [12, -s.h / 2], [-s.w - 12, -s.h - 6], [-s.w - 12, 6]] }); }
    pp.chart = { x0, x1, y0, y1, sx, sy, legend };
  });
  wrapText(`Fig. 1. ${data.caption}`, 17, FIG1.w, 'serif').slice(0, 3).forEach((line, i) => t(`caption-${i}`, line, FIG1.x, FIG1.y + PANEL + 36 + i * 23, 17, 'serif', { italic: true }));

  // Fig. 2: axes.
  t('fig2', '그림 2. 발표된 값과 비교한 내 실행', FIG2.x, FIG2.y, 17, 'serif', { italic: true });
  const axes: AxisPlan[] = data.axes.slice(0, 3).map((axis, i) => {
    const y = FIG2.y + 92 + i * AXIS_H;
    const x0 = FIG2.x + 8; const x1 = FIG2.x + FIG2.w - 8;
    const sx = (v: number) => x0 + ((Math.min(axis.max, Math.max(axis.min, v)) - axis.min) / (axis.max - axis.min)) * (x1 - x0);
    return { axis, x0, x1, y, sx };
  });
  const markerLabels: LabelSpec[] = [];
  const fixed: Box[] = [];
  for (const a of axes) {
    const ax = a.axis;
    t(`${ax.id}-label`, ax.label, a.x0, a.y - 54, 20, 'serifBold', { weight: 700 });
    const lab = texts[texts.length - 1]!;
    t(`${ax.id}-note`, ax.note, lab.x + lab.w + 16, a.y - 54, 15, 'mono', { fill: 'graphite' });
    for (const v of ax.ticks) t(`${ax.id}-tick-${v}`, fmtV(v, ax.fmt), a.sx(v), a.y + 26, 13, 'mono', { anchor: 'middle', fill: 'graphite' });
    // The axis line, band and markers are obstacles for labels (a 12 px strip around the line).
    fixed.push({ id: `${ax.id}-line`, x: a.x0, y: a.y - 9, w: a.x1 - a.x0, h: 18 });
    const you = Number.isFinite(ax.you) ? `you ${fmtV(ax.you, ax.fmt)}` : 'you: not measured';
    const sz = (s: string) => textSize(s, 13, 'mono');
    const above = (w: number, h: number): [number, number][] => [[-w / 2, -h - 12], [4, -h - 12], [-w - 4, -h - 12], [-w / 2, -2 * h - 14], [4, -2 * h - 14], [-w - 4, -2 * h - 14]];
    const below = (w: number, h: number): [number, number][] => [[-w / 2, 30], [4, 30], [-w - 4, 30], [-w / 2, 30 + h + 2]];
    const ys = sz(you);
    markerLabels.push({ id: `${ax.id}-you`, ax: a.sx(Number.isFinite(ax.you) ? ax.you : ax.min), ay: a.y, w: ys.w, h: ys.h, candidates: [...above(ys.w, ys.h), ...below(ys.w, ys.h)] });
    if (ax.ref) { const s = sz(`${ax.ref.label} ${fmtV(ax.ref.value, ax.fmt)}`); markerLabels.push({ id: `${ax.id}-ref`, ax: a.sx(ax.ref.value), ay: a.y, w: s.w, h: s.h, candidates: [...above(s.w, s.h), ...below(s.w, s.h)] }); }
    if (ax.band) { const s = sz(ax.band.label); markerLabels.push({ id: `${ax.id}-band`, ax: a.sx((ax.band.lo + ax.band.hi) / 2), ay: a.y, w: s.w, h: s.h, candidates: [...below(s.w, s.h), ...above(s.w, s.h)] }); }
    if (ax.limit) { const s = sz(ax.limit.label); markerLabels.push({ id: `${ax.id}-limit`, ax: a.sx(ax.limit.value), ay: a.y, w: s.w, h: s.h, candidates: [...below(s.w, s.h), ...above(s.w, s.h)] }); }
    for (const [k, m] of (ax.marks ?? []).entries()) { const s = sz(m.label); markerLabels.push({ id: `${ax.id}-mark-${k}`, ax: a.sx(m.value), ay: a.y, w: s.w, h: s.h, candidates: [...below(s.w, s.h), ...above(s.w, s.h)] }); }
  }

  // Stat cards under Fig. 2.
  const statY = FIG2.y + 92 + 3 * AXIS_H - 40;
  const n = Math.max(1, Math.min(3, data.stats.length));
  const sw = (FIG2.w - (n - 1) * 14) / n;
  const stats = data.stats.slice(0, 3).map((s, i) => {
    const box = { x: FIG2.x + i * (sw + 14), y: statY, w: sw, h: 92 };
    const vs = Math.max(14, Math.min(28, Math.floor((box.w - 34) / (Math.max(1, s.value.length) * 0.58 + 0.2))));
    t(`stat-${i}-v`, s.value, box.x + 16, box.y + 46, vs, 'serifBold', { weight: 700 });
    t(`stat-${i}-l`, s.label, box.x + 16, box.y + 74, 13, 'mono', { upper: true, ls: 1, fill: 'graphite' });
    return box;
  });

  // Paper card.
  t('paper-head', '과학자들이 발견한 것', PAPER.x + 24, PAPER.y + 36, 15, 'mono', { upper: true, ls: 1.6, fill: 'graphite' });
  wrapText(data.finding, 18, PAPER.w - 48, 'serif').slice(0, 3).forEach((line, i) => t(`finding-${i}`, line, PAPER.x + 24, PAPER.y + 66 + i * 25, 18, 'serif'));
  wrapText(data.citation, 13, PAPER.w - 48, 'mono').slice(0, 2).forEach((line, i, arr) => t(`cite-${i}`, line, PAPER.x + 24, PAPER.y + PAPER.h - 14 - (arr.length - 1 - i) * 17, 13, 'mono', { fill: 'graphite' }));
  if (data.footnote) wrapText(data.footnote, 12, PLATE_W - 2 * M, 'mono').slice(0, 1).forEach((line) => t('footnote', line, M, PLATE_H - 32, 12, 'mono', { fill: 'graphite' }));

  // Chart labels (references, expected times) inside each chart, clear of its ticks and of each other.
  for (const fr of chartFrames) {
    const mine = chartLabels.filter((l) => l.id.startsWith(fr.id.replace('-frame', '-')));
    const frame = { ...fr, x: fr.x - 40, w: fr.w + 40 };
    for (const p of layoutLabels(mine, [...texts, ...chartFixed], frame)) {
      const i = Number(p.id.split('-')[1]);
      const c = panels[i]!.map.chart!;
      const [, , kind, k] = p.id.split('-');
      const text = kind === 'vl' ? c.vlines![Number(k)]!.label! : c.refs![Number(k)]!.label;
      texts.push({ id: p.id, text, x: p.x, y: p.y, w: p.w, h: p.h, size: 11, font: 'mono', fill: 'graphite' });
    }
  }

  // Marker labels around the fixed text and the axis strips.
  const frame = { id: 'frame', x: FIG2.x - 4, y: FIG2.y + 6, w: FIG2.w + 8, h: 3 * AXIS_H + 40 };
  const placed = layoutLabels(markerLabels, [...texts, ...fixed], frame);
  for (const p of placed) {
    const ax = axes.find((a) => p.id.startsWith(`${a.axis.id}-`))!.axis;
    const kind = p.id.slice(ax.id.length + 1);
    const text = kind === 'you' ? (Number.isFinite(ax.you) ? `you ${fmtV(ax.you, ax.fmt)}` : 'you: not measured')
      : kind === 'ref' ? `${ax.ref!.label} ${fmtV(ax.ref!.value, ax.fmt)}`
        : kind === 'band' ? ax.band!.label
          : kind === 'limit' ? ax.limit!.label
            : ax.marks![Number(kind.split('-')[1])]!.label;
    texts.push({ id: p.id, text, x: p.x, y: p.y, w: p.w, h: p.h, size: 13, font: 'mono', fill: kind === 'you' ? 'you' : 'graphite' });
  }
  const overlaps = findOverlaps(texts);
  return { data, texts, axes, panels, stats, stamp, overlaps };
}

/** The plan, or an error naming the overlapping labels (for tests and the poster export). */
export function planPlateStrict(data: PlateData): PlatePlan {
  const p = planPlate(data);
  assertNoOverlaps(p.texts);
  return p;
}

// ---------- drawing ----------
const INK = '#1F2A44';
const GRAPHITE = '#50545C';
const YOU = '#A8661A';
const STAMP: Record<string, string> = { gold: '#9A6B12', silver: '#4F6470', bronze: '#8A4B2A', none: '#7A3B3B' };

function polyD(pts: readonly Vec2[], tf: (p: Vec2) => Vec2): string {
  return pts.map((p, i) => { const [x, y] = tf(p); return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; }).join('') + 'Z';
}

const linePath = (pts: readonly Vec2[], tf: (q: Vec2) => Vec2): string => pts.map((q, i) => { const [a, b] = tf(q); return `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`; }).join('');

function Tile({ t, id }: { t: TilePlan; id: string }) {
  const { x, y, size, tile } = t;
  const tf = ([u, v]: Vec2): Vec2 => [x + u * size, y + v * size];
  const clip = `clip-${id}`;
  return (
    <g>
      <defs><clipPath id={clip}><rect x={x} y={y} width={size} height={size} /></clipPath></defs>
      <g clip-path={`url(#${clip})`}>
        <rect x={x} y={y} width={size} height={size} fill="#EFE8D4" />
        {tile.lit && <rect x={x} y={y} width={size} height={size} fill="url(#plate-hatch)" />}
        {(tile.walls ?? []).map((w) => { const a = tf([w[0], w[1]]); const b = tf([w[2], w[3]]); return <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#7F8A90" stroke-width={Math.max(2.5, w[4] * size * 1.2)} stroke-linecap="round" opacity="0.7" />; })}
        {tile.href && <image href={tile.href} x={x} y={y} width={size} height={size} preserveAspectRatio="none" />}
        {tile.nodes.map((n) => { const [a, b] = tf([n.x, n.y]); return <circle cx={a} cy={b} r={n.big ? 6 : 4.2} fill="#F3EEDF" fill-opacity="0.75" stroke={INK} stroke-width="1.3" />; })}
        <rect x={x + 3} y={y + 4} width={textSize(tile.label, 12, 'mono').w + 9} height={19} rx="2" fill="#F3EEDF" opacity="0.85" />
        {!tile.href && <text x={x + size / 2} y={y + size / 2 + 5} font-size="13" font-family="'IBM Plex Mono', monospace" text-anchor="middle" fill={GRAPHITE}>캡처되지 않음</text>}
      </g>
      <rect x={x} y={y} width={size} height={size} fill="none" stroke={INK} stroke-width="1" opacity="0.6" />
    </g>
  );
}

function Chart({ c, plan }: { c: PlateChart; plan: ChartPlan }) {
  const { x0, x1, y0, y1, sx, sy } = plan;
  const tf = ([u, v]: Vec2): Vec2 => [sx(u), sy(v)];
  const col = (s: PlateChartSeries) => (s.yours ? YOU : INK);
  return (
    <g>
      {(c.bands ?? []).map((b) => <rect x={sx(b.x0)} y={y0} width={Math.max(2, sx(b.x1) - sx(b.x0))} height={y1 - y0} fill={INK} opacity="0.1" />)}
      {c.yTicks.map((v) => <line x1={x0} y1={sy(v)} x2={x1} y2={sy(v)} stroke={INK} stroke-width="0.6" opacity="0.15" />)}
      <line x1={x0} y1={y1} x2={x1} y2={y1} stroke={INK} stroke-width="1.3" />
      <line x1={x0} y1={y0} x2={x0} y2={y1} stroke={INK} stroke-width="1.3" />
      {c.xTicks.map((v) => <line x1={sx(v)} y1={y1} x2={sx(v)} y2={y1 + 5} stroke={INK} stroke-width="1.1" />)}
      {c.yTicks.map((v) => <line x1={x0 - 5} y1={sy(v)} x2={x0} y2={sy(v)} stroke={INK} stroke-width="1.1" />)}
      {(c.vlines ?? []).map((v) => <line x1={sx(v.x)} y1={y0} x2={sx(v.x)} y2={y1} stroke={INK} stroke-width="1.1" stroke-dasharray="4 4" opacity="0.7" />)}
      {c.series.map((s) => s.pts.length >= 2 && <path d={linePath(s.pts, tf)} fill="none" stroke={col(s)} stroke-width={s.faint ? 1 : 2.4} opacity={s.faint ? 0.35 : 1} stroke-dasharray={s.dash ? '6 4' : undefined} stroke-linecap="round" stroke-linejoin="round" />)}
      {c.series.filter((s) => s.dots).flatMap((s) => s.pts.map((q) => { const [a, b] = tf(q); return <circle cx={a} cy={b} r="4.5" fill={s.dash ? '#F3EEDF' : col(s)} stroke={col(s)} stroke-width="1.4" />; }))}
      {(c.refs ?? []).map((r) => <path d={`M${sx(r.x)} ${sy(r.y) - 8} l8 8 l-8 8 l-8 -8 Z`} fill="#F3EEDF" stroke={INK} stroke-width="1.5" />)}
      {plan.legend.map((l) => <g>
        <line x1={l.x} y1={l.y} x2={l.x + 24} y2={l.y} stroke={col(l.s)} stroke-width={l.s.faint ? 1 : 2.4} opacity={l.s.faint ? 0.5 : 1} stroke-dasharray={l.s.dash ? '6 4' : undefined} />
        {l.s.dots && <circle cx={l.x + 12} cy={l.y} r="4" fill={l.s.dash ? '#F3EEDF' : col(l.s)} stroke={col(l.s)} stroke-width="1.3" />}
      </g>)}
    </g>
  );
}

function Panel(p: PlatePlan['panels'][number] & { id: string }) {
  const { x, y, size, map, view } = p;
  if (p.tiles || p.chart) {
    return (
      <g>
        <rect x={x} y={y} width={size} height={size} fill="none" stroke={INK} stroke-width="1.2" />
        {(p.tiles ?? []).map((t, k) => <Tile t={t} id={`${p.id}-t${k}`} />)}
        {p.chart && map.chart && <Chart c={map.chart} plan={p.chart} />}
      </g>
    );
  }
  const k = size / view.s;
  const tf = ([u, v]: Vec2): Vec2 => [x + (u - view.x) * k, y + (v - view.y) * k];
  const stroke = map.yours ? YOU : INK;
  const clip = `clip-${p.id}`;
  return (
    <g>
      <defs><clipPath id={clip}><rect x={x} y={y} width={size} height={size} /></clipPath></defs>
      <rect x={x} y={y} width={size} height={size} fill="none" stroke={INK} stroke-width="1.2" />
      <g clip-path={`url(#${clip})`}>
        {map.mask && map.mask.length > 0 && <path d={map.mask.map((poly) => polyD(poly, tf)).join(' ')} fill="url(#plate-hatch)" fill-rule="evenodd" stroke="none" />}
        {(map.walls ?? []).map((w) => { const a = tf([w[0], w[1]]); const b = tf([w[2], w[3]]); return <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#9AA3A8" stroke-width={Math.max(2, w[4] * k * 0.7)} stroke-linecap="round" opacity="0.55" />; })}
        {(map.blocks ?? []).map((r) => { const a = tf([r[0], r[1]]); const b = tf([r[2], r[3]]); return <rect x={a[0]} y={a[1]} width={b[0] - a[0]} height={b[1] - a[1]} fill="#E3D6B4" stroke={INK} stroke-width="1" />; })}
        {map.graph && map.graph.edges.map((e) => {
          const pts: Vec2[] = e.path && e.path.length >= 2 ? e.path : [[map.graph!.nodes[e.a]!.x, map.graph!.nodes[e.a]!.y], [map.graph!.nodes[e.b]!.x, map.graph!.nodes[e.b]!.y]];
          // With a scored route, the rest of the network is the leftover strands: thin and light.
          const w = map.route ? 1.1 : map.yours ? 1.3 + 2.4 * Math.min(1, Math.max(0, e.thickness ?? 0.4)) : 1.8;
          return <path d={pts.map((q, i) => { const [a, b] = tf(q); return `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`; }).join('')} fill="none" stroke={stroke} stroke-width={w} opacity={map.route ? 0.55 : 1} stroke-linecap="round" stroke-linejoin="round" />;
        })}
        {map.route && map.route.length >= 2 && <path d={map.route.map((q, i) => { const [a, b] = tf(q); return `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`; }).join('')} fill="none" stroke={stroke} stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />}
        {map.nodes.map((n) => { const [a, b] = tf([n.x, n.y]); return <circle cx={a} cy={b} r={n.big ? 7 : 4.2} fill="#F3EEDF" stroke={INK} stroke-width="1.4" />; })}
      </g>
    </g>
  );
}

function Axis({ a }: { a: AxisPlan }) {
  const ax = a.axis;
  const y = a.y;
  return (
    <g>
      {ax.band && <rect x={a.sx(ax.band.lo)} y={y - 9} width={Math.max(2, a.sx(ax.band.hi) - a.sx(ax.band.lo))} height={18} fill={INK} opacity="0.12" />}
      <line x1={a.x0} y1={y} x2={a.x1} y2={y} stroke={INK} stroke-width="1.4" />
      {ax.ticks.map((v) => <line x1={a.sx(v)} y1={y - 4} x2={a.sx(v)} y2={y + 4} stroke={INK} stroke-width="1.2" />)}
      {ax.limit && <line x1={a.sx(ax.limit.value)} y1={y - 14} x2={a.sx(ax.limit.value)} y2={y + 14} stroke={INK} stroke-width="1.2" stroke-dasharray="3 3" />}
      {(ax.marks ?? []).map((m) => <path d={`M${a.sx(m.value)} ${y - 6} L${a.sx(m.value)} ${y + 6}`} stroke={GRAPHITE} stroke-width="3" opacity="0.6" />)}
      {ax.ref && <path d={`M${a.sx(ax.ref.value)} ${y - 9} l9 9 l-9 9 l-9 -9 Z`} fill="#F3EEDF" stroke={INK} stroke-width="1.6" />}
      {Number.isFinite(ax.you) && <circle cx={a.sx(ax.you)} cy={y} r="7.5" fill={YOU} stroke={INK} stroke-width="1.2" />}
    </g>
  );
}

const fillOf = (f?: string): string => (f === 'graphite' ? GRAPHITE : f === 'you' ? YOU : f === 'stamp' ? 'currentColor' : INK);
const familyOf = (f: FontKind): string => (f === 'mono' ? "'IBM Plex Mono', monospace" : "'Literata', Georgia, serif");

export function ResultsPlate({ data, debugBoxes = false }: { data: PlateData; debugBoxes?: boolean }) {
  const plan = planPlate(data);
  if (plan.overlaps.length) console.warn('results plate overlaps', plan.overlaps);
  const st = plan.stamp;
  const stampColor = STAMP[data.stamp.tier ?? 'none'];
  const stampTexts = plan.texts.filter((x) => x.id.startsWith('stamp'));
  return (
    <svg class="bl-plate" viewBox={`0 0 ${PLATE_W} ${PLATE_H}`} xmlns="http://www.w3.org/2000/svg" role="img" aria-label={`${data.title}. ${data.stamp.text}.`} data-medal={data.stamp.tier ?? 'none'}>
      <defs>
        <pattern id="plate-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="9" height="9" fill="#E6E9EC" opacity="0.55" />
          <line x1="0" y1="0" x2="0" y2="9" stroke={INK} stroke-width="1" opacity="0.18" />
        </pattern>
      </defs>
      <rect x="0" y="0" width={PLATE_W} height={PLATE_H} fill="#F3EEDF" />
      <rect x="22" y="22" width={PLATE_W - 44} height={PLATE_H - 44} fill="none" stroke={INK} stroke-width="1" opacity="0.5" />
      <line x1={M} y1="186" x2={PLATE_W - M} y2="186" stroke={INK} stroke-width="1" opacity="0.6" />
      {plan.panels.map((p, i) => <Panel {...p} id={`p${i}`} />)}
      <line x1={FIG2.x - 30} y1={FIG2.y - 18} x2={FIG2.x - 30} y2={PAPER.y - 26} stroke={INK} stroke-width="1" opacity="0.35" />
      {plan.axes.map((a) => <Axis a={a} />)}
      {plan.stats.map((s) => <rect x={s.x} y={s.y} width={s.w} height={s.h} fill="none" stroke={INK} stroke-width="1.1" rx="3" />)}
      <rect x={PAPER.x} y={PAPER.y} width={PAPER.w} height={PAPER.h} fill="#EBE4CF" stroke={INK} stroke-width="1.1" />
      <g transform={`rotate(${st.angle} ${st.x + st.w / 2} ${st.y + st.h / 2})`} style={{ color: stampColor }} opacity="0.88">
        <rect x={st.x} y={st.y} width={st.w} height={st.h} rx="10" fill="none" stroke="currentColor" stroke-width="4" />
        <rect x={st.x + 7} y={st.y + 7} width={st.w - 14} height={st.h - 14} rx="6" fill="none" stroke="currentColor" stroke-width="1.5" />
        {stampTexts.map((x) => <text x={x.anchor === 'middle' ? x.x + x.w / 2 : x.x} y={x.y + x.size} font-size={x.size} font-family={familyOf(x.font)} font-weight={x.weight ?? 500} text-anchor={x.anchor ?? 'start'} letter-spacing={x.ls ?? 0} fill="currentColor">{x.text}</text>)}
      </g>
      {plan.texts.filter((x) => !x.id.startsWith('stamp')).map((x) => (
        <text x={x.anchor === 'middle' ? x.x + x.w / 2 : x.anchor === 'end' ? x.x + x.w : x.x} y={x.y + x.size} font-size={x.size} font-family={familyOf(x.font)}
          font-weight={x.weight ?? 400} font-style={x.italic ? 'italic' : 'normal'} text-anchor={x.anchor ?? 'start'} letter-spacing={x.ls ?? 0} fill={fillOf(x.fill)}>{x.text}</text>
      ))}
      {debugBoxes && plan.texts.map((x) => <rect x={x.x} y={x.y} width={x.w} height={x.h} fill="none" stroke="red" stroke-width="0.6" />)}
    </svg>
  );
}
