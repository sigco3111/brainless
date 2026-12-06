// Beat the Mold (D-018): pure scoring helpers for the player's hand-drawn network. No DOM, no GPU.
// The player's graph is the map's towns (Tokyo's 36 by default, or a Map Lab region's) joined by straight track (chord lengths), scored with the
// same Tero et al. 2010 metrics (src/analysis/metrics.ts, scoreNetwork) the mold is scored with.
import type { Graph, NetworkMetrics } from '../../analysis/graph.ts';
import { scoreNetwork, type NetworkScore } from '../../analysis/metrics.ts';
import { mstLength, type Point } from '../../analysis/proximity.ts';
import { TOKYO } from '../../data/tokyo.ts';

export type Edge = readonly [number, number];
export type MetricId = 'tl' | 'md' | 'ft';

/** The towns in dish units, index = food index (the sim's food order is the data's node order). */
export const TOWNS: readonly Point[] = TOKYO.nodes.map((n) => ({ x: n.x, y: n.y }));
export const TOWN_MST = mstLength(TOWNS);

export const METRICS: readonly { id: MetricId; name: string; short: string; better: 'low' | 'high'; note: string }[] = [
  { id: 'tl', name: '비용', short: 'TL', better: 'low', note: 'track length over the shortest tree' },
  { id: 'md', name: '이동', short: 'MD', better: 'low', note: 'mean trip over the same on the tree' },
  { id: 'ft', name: '고장 내성', short: 'FT', better: 'high', note: 'share of links you can cut safely' },
];

export const edgeKey = (a: number, b: number): string => (a < b ? `${a}-${b}` : `${b}-${a}`);

export function hasEdge(edges: readonly Edge[], a: number, b: number): boolean {
  const k = edgeKey(a, b);
  return edges.some(([p, q]) => edgeKey(p, q) === k);
}

/** Straight-track graph over the towns. */
export function playerGraph(edges: readonly Edge[], towns: readonly Point[] = TOWNS): Graph {
  return {
    nodes: towns.map((p, i) => ({ x: p.x, y: p.y, food: i })),
    edges: edges.map(([a, b]) => {
      const p = towns[a]!; const q = towns[b]!;
      return { a, b, length: Math.hypot(q.x - p.x, q.y - p.y), path: [[p.x, p.y], [q.x, q.y]] as [number, number][] };
    }),
  };
}

/** Total track in dish units. */
export function trackLength(edges: readonly Edge[], towns: readonly Point[] = TOWNS): number {
  let s = 0;
  for (const [a, b] of edges) { const p = towns[a]!; const q = towns[b]!; s += Math.hypot(q.x - p.x, q.y - p.y); }
  return s;
}

/** Size of the largest group of towns joined by track (0 with no track at all). */
export function largestLinked(edges: readonly Edge[], n: number = TOWNS.length): number {
  if (edges.length === 0) return 0;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  for (const [a, b] of edges) parent[find(a)] = find(b);
  const size = new Map<number, number>();
  for (let i = 0; i < n; i++) { const r = find(i); size.set(r, (size.get(r) ?? 0) + 1); }
  return Math.max(...size.values());
}

/** Food nodes on the largest food-bearing component of any graph (towns the mold has joined up). */
export function reachedTowns(g: Graph): number {
  const n = g.nodes.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  for (const e of g.edges) parent[find(e.a)] = find(e.b);
  const foods = new Map<number, Set<number>>();
  g.nodes.forEach((v, i) => { if (v.food >= 0) { const r = find(i); if (!foods.has(r)) foods.set(r, new Set()); foods.get(r)!.add(v.food); } });
  let best = 0;
  for (const s of foods.values()) best = Math.max(best, s.size);
  return best;
}

export function scorePlayer(edges: readonly Edge[], towns: readonly Point[] = TOWNS): NetworkScore {
  return scoreNetwork(playerGraph(edges, towns), towns);
}

/** Values closer than this count as a tie (the plate shows two decimals). */
export const TIE = 0.005;

export interface Comparison { wins: MetricId[]; ties: MetricId[]; losses: MetricId[] }

export function compare(you: NetworkMetrics, mold: NetworkMetrics): Comparison {
  const c: Comparison = { wins: [], ties: [], losses: [] };
  for (const m of METRICS) {
    const d = you[m.id] - mold[m.id];
    if (Math.abs(d) < TIE) c.ties.push(m.id);
    else if (m.better === 'low' ? d < 0 : d > 0) c.wins.push(m.id);
    else c.losses.push(m.id);
  }
  return c;
}

export function verdict(c: Comparison): string {
  const k = c.wins.length;
  if (k === 3) return '3개 모두에서 점균을 이겼습니다';
  if (k === 0 && c.ties.length === 0) return '3개 모두에서 점균이 이겼습니다';
  return `You beat the mold on ${k} of 3`;
}

// ---------- personal bests ----------
export interface Bests { tl?: number; md?: number; ft?: number; wins?: number; runs: number }
export type BestKey = MetricId | 'wins';

/** Folds one finished attempt into the bests; returns the new record and which entries improved. */
export function mergeBests(prev: Bests, you: NetworkMetrics, wins: number): { next: Bests; improved: BestKey[] } {
  const next: Bests = { ...prev, runs: prev.runs + 1 };
  const improved: BestKey[] = [];
  for (const m of METRICS) {
    const v = you[m.id];
    if (!Number.isFinite(v)) continue;
    const old = prev[m.id];
    if (old === undefined || (m.better === 'low' ? v < old - 1e-9 : v > old + 1e-9)) { next[m.id] = v; improved.push(m.id); }
  }
  if (prev.wins === undefined || wins > prev.wins) { next.wins = wins; improved.push('wins'); }
  return { next, improved };
}

export function parseBests(raw: string | null): Bests {
  if (!raw) return { runs: 0 };
  try {
    const o = JSON.parse(raw) as Partial<Bests>;
    const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    return { tl: num(o.tl), md: num(o.md), ft: num(o.ft), wins: num(o.wins), runs: num(o.runs) ?? 0 };
  } catch {
    return { runs: 0 };
  }
}
