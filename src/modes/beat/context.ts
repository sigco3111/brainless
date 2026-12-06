// Beat the Mold on any map (M8, backlog M9): the towns, the notebook map and the reference network the
// pen page and the results plate draw from. Tokyo (D-018) is one BeatMap; any Map Lab region is another,
// built from its HighwayMap (the same map the mold grows on), so the player draws over the same towns,
// coast and outline. Map coordinates are SVG units: Tokyo keeps dish units times 1000 exactly; a region
// is scaled and centred so its towns fill the same frame, and every drawing size in beat.css still fits.
import type { Graph } from '../../analysis/graph.ts';
import { mstLength, type Point } from '../../analysis/proximity.ts';
import type { HighwayMap, Vec2 } from '../../data/maps/index.ts';
import { TOKYO } from '../../data/tokyo.ts';

export type LabelSide = 'r' | 'l' | 'a' | 'b';

export interface BeatMap {
  /** Personal-best slot: 'tokyo', or the region's map id. */
  key: string;
  /** Map Lab region token the dish is built from (null on Tokyo). */
  token: string | null;
  title: string;
  towns: readonly Point[];
  /** Short town names for the map. */
  names: readonly string[];
  hub: number;
  kmPerUnit: number;
  /** Euclidean MST length over the towns (dish units). */
  mst: number;
  /** Dish units to SVG units. */
  toSvg: (x: number, y: number) => [number, number];
  /** Town positions in SVG units. */
  tp: readonly (readonly [number, number])[];
  dish: { cx: number; cy: number; r: number };
  /** Hatched ground the mold avoids (sea and lakes on Tokyo; every lit cell on a region). */
  water: string;
  /** The region's outline, drawn crisp ('' on Tokyo). */
  outline: string;
  /** Coasts and lake shores, drawn faint ('' on Tokyo). */
  shores: string;
  labels: readonly LabelSide[];
  /** The real network's published or measured values (the diamond on the results axes). */
  ref: { name: string; tl: number; md: number; ft: number; note: string };
  /** What the player draws ('railway' on Tokyo, as Tero's paper; 'road network' on a region). */
  network: string;
}

export const S = 1000;
/** Frame around the towns in SVG units (Tokyo's: x 0.23 to 0.80, y 0.19 to 0.81 plus room for labels). */
export const VIEW = { x: 175, y: 150, w: 690, h: 700 } as const;
export const VIEWBOX = `${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}`;

const polyD = (polys: readonly (readonly Vec2[])[], f: (x: number, y: number) => [number, number], close: boolean): string =>
  polys.filter((p) => p.length > 1).map((poly) => `M${poly.map(([x, y]) => { const [u, v] = f(x, y); return `${u.toFixed(1)} ${v.toFixed(1)}`; }).join('L')}${close ? 'Z' : ''}`).join('');

/** Tokyo label placement chosen by hand so names clear their neighbours and the frame (default right). */
const TOKYO_PLACE: Record<string, LabelSide> = {
  hitachi: 'l', maebashi: 'a', takasaki: 'b', kiryu: 'a', kumagaya: 'l', ageo: 'l', hachioji: 'l', sagamihara: 'l',
  yokohama: 'l', hiratsuka: 'l', fujisawa: 'a', kamakura: 'b', odawara: 'l', ito: 'l', kisarazu: 'l', ichihara: 'l',
  tateyama: 'l', asahi: 'l', choshi: 'a',
};

let tokyoMap: BeatMap | null = null;
export function tokyoBeatMap(): BeatMap {
  if (tokyoMap) return tokyoMap;
  const toSvg = (x: number, y: number): [number, number] => [x * S, y * S];
  const towns = TOKYO.nodes.map((n) => ({ x: n.x, y: n.y }));
  const p = TOKYO.rail.paper;
  tokyoMap = {
    key: 'tokyo', token: null, title: 'Tokyo', towns,
    names: TOKYO.nodes.map((n) => n.name.replace(/\s*\(.*\)\s*$/, '')),
    hub: TOKYO.nodes.findIndex((n) => n.id === TOKYO.hub),
    kmPerUnit: TOKYO.kmPerUnit, mst: mstLength(towns), toSvg,
    tp: towns.map((t) => toSvg(t.x, t.y)),
    dish: { cx: 500, cy: 500, r: 470 },
    water: polyD(TOKYO.mask.polygons, toSvg, true), outline: '', shores: '',
    labels: TOKYO.nodes.map((n) => TOKYO_PLACE[n.id] ?? 'r'),
    ref: { name: 'Rail', tl: p.tl, md: p.md, ft: p.ft, note: 'the real rail network\'s value from that paper' },
    network: 'railway',
  };
  return tokyoMap;
}

/** Label box (SVG units) for a name placed on `side` of a town at (x, y). */
function labelBox(name: string, x: number, y: number, side: LabelSide, gap: number): [number, number, number, number] {
  const w = name.length * 7 + 4; const h = 13;
  if (side === 'l') return [x - gap - w, y - h / 2 - 2, x - gap, y + h / 2 - 2];
  if (side === 'a') return [x - w / 2, y - gap - h - 2, x + w / 2, y - gap - 2];
  if (side === 'b') return [x - w / 2, y + gap, x + w / 2, y + gap + h];
  return [x + gap, y - h / 2 - 2, x + gap + w, y + h / 2 - 2];
}
const overlapArea = (a: readonly number[], b: readonly number[]): number =>
  Math.max(0, Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!)) * Math.max(0, Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!));

/** Greedy label sides, biggest town first: the side that overlaps placed labels, dots and the frame least. */
export function placeLabels(names: readonly string[], tp: readonly (readonly [number, number])[], hub: number): LabelSide[] {
  const out: LabelSide[] = names.map(() => 'r');
  const placed: number[][] = tp.map(([x, y]) => [x - 8, y - 8, x + 8, y + 8]);
  const frame = [VIEW.x + 4, VIEW.y + 4, VIEW.x + VIEW.w - 4, VIEW.y + VIEW.h - 4];
  names.forEach((name, i) => {
    const [x, y] = tp[i]!;
    let best: LabelSide = 'r'; let bestCost = Infinity;
    (['r', 'l', 'a', 'b'] as const).forEach((side, k) => {
      const b = labelBox(name, x, y, side, i === hub ? 14 : 11);
      const area = (b[2] - b[0]) * (b[3] - b[1]);
      let cost = k * 0.5 + (area - overlapArea(b, frame)) * 4;
      for (let j = 0; j < placed.length; j++) if (j !== i) cost += overlapArea(b, placed[j]!);
      if (cost < bestCost) { bestCost = cost; best = side; }
    });
    out[i] = best;
    placed.push(labelBox(name, x, y, best, i === hub ? 14 : 11));
  });
  return out;
}

const regionMaps = new Map<string, BeatMap>();
/** A Map Lab region as a Beat the Mold map: its towns, lit ground, outline and real roads. */
export function regionBeatMap(map: HighwayMap, token: string): BeatMap {
  const hit = regionMaps.get(token);
  if (hit) return hit;
  const towns = map.nodes.map((n) => ({ x: n.x, y: n.y }));
  // Fit the towns (plus room for labels) into the frame, scaled the same on both axes.
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const t of towns) { x0 = Math.min(x0, t.x); x1 = Math.max(x1, t.x); y0 = Math.min(y0, t.y); y1 = Math.max(y1, t.y); }
  const padX = 0.085, padY = 0.06;
  const bw = Math.max(0.2, x1 - x0 + 2 * padX); const bh = Math.max(0.2, y1 - y0 + 2 * padY);
  const k = Math.min(VIEW.w / (bw * S), VIEW.h / (bh * S));
  const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
  const toSvg = (x: number, y: number): [number, number] => [VIEW.x + VIEW.w / 2 + (x - cx) * S * k, VIEW.y + VIEW.h / 2 + (y - cy) * S * k];
  const tp = towns.map((t) => toSvg(t.x, t.y));
  const names = map.nodes.map((n) => n.name.replace(/\s*\(.*\)\s*$/, ''));
  const hub = Math.max(0, map.nodes.findIndex((n) => n.id === map.capital));
  const [dcx, dcy] = toSvg(0.5, 0.5);
  const r = map.roads.metrics;
  const bm: BeatMap = {
    key: map.id, token, title: map.title, towns, names, hub,
    kmPerUnit: map.kmPerUnit, mst: mstLength(towns), toSvg, tp,
    dish: { cx: dcx, cy: dcy, r: 470 * k },
    water: polyD(map.mask.polygons, toSvg, true),
    outline: polyD(map.geo?.outline ?? [], toSvg, false),
    shores: polyD(map.geo?.shores ?? [], toSvg, false),
    labels: placeLabels(names, tp, hub),
    ref: { name: '도로', tl: r.tl, md: r.md, ft: r.ft, note: 'the real expressways and highways between the same towns (Natural Earth)' },
    network: 'road network',
  };
  regionMaps.set(token, bm);
  return bm;
}

/** A network's paths (dish units) as one SVG path in the map's units. */
export function graphPathD(bm: BeatMap, g: Graph): string {
  const out: string[] = [];
  for (const e of g.edges) {
    const pts = e.path && e.path.length >= 2 ? e.path : [[g.nodes[e.a]!.x, g.nodes[e.a]!.y], [g.nodes[e.b]!.x, g.nodes[e.b]!.y]];
    out.push(`M${pts.map(([x, y]) => { const [u, v] = bm.toSvg(x!, y!); return `${u.toFixed(1)} ${v.toFixed(1)}`; }).join('L')}`);
  }
  return out.join('');
}
