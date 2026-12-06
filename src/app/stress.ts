// Live stress test (M5 task 9, D-018): the Sandbox panel samples the visible network about once a second
// (the analysis worker: gel readback, extraction, Tero metrics) and logs every attack made with the
// existing tools (scalpel cut, salt crystal, light stroke) while it is open:
//   "Cut 12:04: FT 0.86 to 0.71, recovered to 0.84 by 12:40"
// Pure logic here (vitest); the panel UI lives in ui/hud/StressPanel.tsx, the sampling loop in shell.ts.

import type { Graph } from '../analysis/graph';
import { scoreNetwork, type NetworkScore } from '../analysis/metrics';

export type AttackKind = 'cut' | 'salt' | 'light';

export interface StressSample {
  /** Sim seconds. */
  t: number;
  ft: number;
  tl: number;
  tubes: number;
}

export interface Attack {
  kind: AttackKind;
  /** Sim seconds. */
  t: number;
  /** FT just before the attack (last sample at or before t; null when none yet). */
  before: number | null;
  /** Lowest FT seen after the attack (until the next attack). */
  low: number | null;
  /** Highest FT seen after the low (the recovery), and when. */
  rec: number | null;
  recT: number;
}

const NAME: Record<AttackKind, string> = { cut: 'Cut', salt: 'Salt', light: 'Light' };

/** "12:04" on the lab clock (hours can pass 24, like the HUD clock). */
export function clock(t: number): string {
  const s = Math.max(0, t);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}`;
}

export class AttackLog {
  readonly samples: StressSample[] = [];
  readonly attacks: Attack[] = [];
  /** A recovery is reported once FT climbs this far above the low. */
  constructor(private readonly recoverEps = 0.01, private readonly maxSamples = 600) {}

  get latest(): StressSample | null { return this.samples.at(-1) ?? null; }

  /** Records an attack at sim time t. */
  attack(kind: AttackKind, t: number): Attack {
    let before: number | null = null;
    for (let i = this.samples.length - 1; i >= 0; i--) if (this.samples[i]!.t <= t) { before = this.samples[i]!.ft; break; }
    const a: Attack = { kind, t, before, low: null, rec: null, recT: t };
    this.attacks.push(a);
    return a;
  }

  /** Adds a measurement; updates the open attack (the latest one) with its low and recovery. */
  add(s: StressSample): void {
    this.samples.push(s);
    if (this.samples.length > this.maxSamples) this.samples.shift();
    const a = this.attacks.at(-1);
    if (!a || s.t < a.t) return;
    if (a.low === null || s.ft < a.low) { a.low = s.ft; a.rec = null; a.recT = s.t; return; }
    if (s.ft > a.low + this.recoverEps && (a.rec === null || s.ft > a.rec)) { a.rec = s.ft; a.recT = s.t; }
  }

  /** One line per attack, newest first. */
  lines(): string[] {
    return this.attacks.map((a) => line(a)).reverse();
  }

  clear(): void { this.samples.length = 0; this.attacks.length = 0; }
}

export function line(a: Attack): string {
  const head = `${NAME[a.kind]} ${clock(a.t)}`;
  if (a.before === null) return `${head}: no reading before it yet`;
  if (a.low === null) return `${head}: FT ${a.before <= 0 ? '0.00 (순환 없음)' : a.before.toFixed(2)}, measuring`;
  // FT 0 is a real reading: a network without loops (a tree), where any single cut splits it.
  const ft = (v: number): string => (v <= 0 ? '0.00 (순환 없음)' : v.toFixed(2));
  let s = `${head}: FT ${ft(a.before)} to ${ft(a.low)}`;
  if (a.rec !== null) s += `, recovered to ${a.rec.toFixed(2)} by ${clock(a.recT)}`;
  return s;
}

/**
 * The network as it stands: scored against the oats it has actually linked (the component holding the
 * most food nodes), so FT and TL mean something before every oat is reached. null when it links fewer
 * than two oats.
 */
export function scoreReached(graph: Graph): NetworkScore | null {
  const n = graph.nodes.length;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  for (const e of graph.edges) { const a = find(e.a); const b = find(e.b); if (a !== b) parent[a] = b; }
  const byRoot = new Map<number, number[]>();
  graph.nodes.forEach((v, i) => { if (v.food >= 0) { const r = find(i); byRoot.set(r, [...(byRoot.get(r) ?? []), i]); } });
  let best: number[] = [];
  for (const list of byRoot.values()) if (list.length > best.length) best = list;
  if (best.length < 2) return null;
  const label = new Map(best.map((node, k) => [node, k]));
  const g: Graph = { nodes: graph.nodes.map((v, i) => ({ ...v, food: label.get(i) ?? -1 })), edges: graph.edges };
  return scoreNetwork(g, best.map((i) => ({ x: graph.nodes[i]!.x, y: graph.nodes[i]!.y })));
}
