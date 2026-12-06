// Judging levels 5 to 9 (the lab levels): the registered detector (D4 to D8) on the run's physarum meta,
// exactly as the harness calls it, plus the medal metrics from each detector's metrics helper and the
// numbers the results plate shows. Pure: the meta comes from the level runner's MetaRecorder.
import type { Graph } from '../../analysis/graph.ts';
import type { LabKind } from '../../data/levels/lab-params.ts';
import type { PhysarumMeta } from '../../sim/physarum/detectors/meta.ts';
import { detectD4, measureD4 } from '../../sim/physarum/detectors/d4.ts';
import { detectD5, measureD5Lane, metricsD5 } from '../../sim/physarum/detectors/d5.ts';
import { detectD6, measureD6, metricsD6 } from '../../sim/physarum/detectors/d6.ts';
import { detectD7, measureD7, metricsD7 } from '../../sim/physarum/detectors/d7.ts';
import { detectD8, measureD8, metricsD8 } from '../../sim/physarum/detectors/d8.ts';
import type { RunMetrics } from './medals.ts';
import type { PlateChart, PlateTile } from '../../ui/results/plate.tsx';

/** What the plate draws for a lab level: two lanes side by side and named numbers (NaN when not measured). */
export interface LabRecord {
  kind: LabKind;
  /** The detector's own one-line verdict. */
  detail: string;
  /** Lanes shown in Fig. 1 panels a and b. */
  lanes: [number, number];
  values: Record<string, number>;
  /** Fig. 1 panels (filled by the runner from the visible network). */
  panels?: LabPanel[];
  /** Fig. 1a: the dish photographed at two moments (lab-figs.ts labTiles, filled by the runner). */
  tiles?: PlateTile[];
  /** Fig. 1b: the paper's kind of figure with the run's series (lab-figs.ts labChart). */
  chart?: PlateChart;
}

export interface LabJudgement { pass: boolean; metrics: RunMetrics; lab: LabRecord }

const str = (p: Readonly<Record<string, unknown>>, k: string, d: string): string => (typeof p[k] === 'string' ? (p[k] as string) : d);
const nb = (p: Readonly<Record<string, unknown>>, k: string, d: number): number => (typeof p[k] === 'number' ? (p[k] as number) : d);
const group = (meta: PhysarumMeta, name: string): number[] => meta.lanes?.groups.find((g) => g.name === name)?.lanes ?? [];
const mean = (xs: readonly number[]): number => { const f = xs.filter((x) => Number.isFinite(x)); return f.length ? f.reduce((a, b) => a + b, 0) / f.length : Number.NaN; };

/** Runs the level's detector and metrics on a finished run. */
export function judgeLab(kind: LabKind, meta: PhysarumMeta, params: Readonly<Record<string, unknown>>, data?: ArrayBuffer): LabJudgement {
  const input = { tick: meta.step, seed: 1, params, meta: meta as unknown as Record<string, unknown>, data: data ?? new ArrayBuffer(0) };
  switch (kind) {
    case 'memory': {
      const res = detectD4(input);
      const fresh = str(params, 'd4Fresh', 'fresh'); const coated = str(params, 'd4Coated', 'coated');
      const m = meta.lanes ? measureD4(meta.lanes, meta.food, fresh, coated, nb(params, 'd4Budget', Number.POSITIVE_INFINITY)) : null;
      const metrics: RunMetrics = { pass: res.passed, 'memory.escapeFresh': m?.fresh.rate ?? Number.NaN, 'memory.escapeCoated': m?.coated.rate ?? Number.NaN, 'memory.ratio': m ? Math.min(m.ratio, 99) : Number.NaN };
      const lanes: [number, number] = [group(meta, fresh)[0] ?? 0, group(meta, coated)[0] ?? 1];
      const sps = meta.secondsPerStep ?? 2;
      const medianHours = (s: readonly number[]): number => (s.length ? ((s[Math.floor((s.length - 1) / 2)] ?? 0) * sps) / 3600 : Number.NaN);
      return {
        pass: res.passed, metrics,
        lab: { kind, detail: res.detail, lanes, values: { fresh: m?.fresh.rate ?? NaN, coated: m?.coated.rate ?? NaN, ratio: m ? Math.min(m.ratio, 99) : NaN, freshN: m?.fresh.escaped ?? NaN, freshOf: m?.fresh.lanes ?? NaN, coatedN: m?.coated.escaped ?? NaN, coatedOf: m?.coated.lanes ?? NaN, freshHours: m ? medianHours(m.fresh.steps) : NaN } },
      };
    }
    case 'diet': {
      const res = detectD5(input);
      const target = nb(params, 'd5Target', 2); const tol = nb(params, 'd5Tol', 0.3);
      const hist = meta.intakeHistory ?? [];
      const judged = group(meta, str(params, 'd5Group', 'balanced'));
      const control = (meta.lanes?.groups ?? []).filter((g) => g.name !== str(params, 'd5Group', 'balanced')).flatMap((g) => g.lanes);
      const lanes = judged.map((l) => measureD5Lane(hist, l, meta.step, target, tol, nb(params, 'd5Window', 0.25), nb(params, 'd5MinIntake', 5)));
      const ctrl = control.map((l) => measureD5Lane(hist, l, meta.step, target, tol, 0.25, 0));
      const met = metricsD5(lanes, meta.food, target, 0.25);
      return {
        pass: res.passed, metrics: { pass: res.passed, ...met },
        lab: { kind, detail: res.detail, lanes: [judged[0] ?? 0, control[0] ?? 1], values: { ratio: met['diet.pcRatio'] as number, control: mean(ctrl.map((l) => l.ratio)), drift: Math.max(0, ...lanes.map((l) => l.hi - l.lo).filter((x) => Number.isFinite(x))), eaten: mean(lanes.map((l) => l.P + l.C)), target, tol, mixed: met['diet.mixed'] ? 1 : 0 } },
      };
    }
    case 'ignore': {
      const res = detectD6(input);
      const m = measureD6(meta, params);
      const met = metricsD6(m);
      const first = mean(m.trained.map((l) => l.delays[0] ?? NaN)) / 60;
      const last = m.trainedLast / 60;
      return {
        pass: res.passed, metrics: { pass: res.passed, ...met },
        lab: { kind, detail: res.detail, lanes: [m.trained[0]?.lane ?? 0, m.fused[0]?.lane ?? 1], values: { first, last, fusedRatio: m.fusedRatio, drop: m.delayDrop, fused: m.fusedLast / 60, days: m.trained[0]?.delays.length ?? 0, tol: nb(params, 'd6FusedTol', 0.2) } },
      };
    }
    case 'anticipate': {
      const res = detectD7(input);
      const o = { window: nb(params, 'd7Window', 0.2), minDip: nb(params, 'd7MinDip', 0.15), cycles: Math.round(nb(params, 'd7Cycles', 2)), smoothSteps: nb(params, 'd7SmoothSteps', 150) };
      const m = measureD7(meta, params, o);
      const met = metricsD7(m, o.minDip);
      const dips = m.lanes.flatMap((l) => l.dips).filter((d) => Number.isFinite(d));
      const recall = m.lanes.map((l) => l.recallDip).filter((d) => Number.isFinite(d));
      const sps = meta.secondsPerStep ?? 2;
      return {
        pass: res.passed, metrics: { pass: res.passed, ...met },
        lab: { kind, detail: res.detail, lanes: [m.lanes[0]?.lane ?? 0, m.control[0]?.lane ?? 1], values: { hitRate: met['anticipate.hitRate'] as number, bestDip: dips.length ? Math.max(...dips) : NaN, recall: recall.length ? Math.min(...recall) : NaN, minDip: o.minDip, intervalMin: (m.tau * sps) / 60, controlDip: mean(m.control.flatMap((l) => l.dips)) } },
      };
    }
    case 'haste': {
      const res = detectD8(input);
      const m = measureD8(meta, str(params, 'd8Calm', 'calm'), str(params, 'd8Stressed', 'stressed'));
      const met = metricsD8(m);
      const sps = meta.secondsPerStep ?? 2;
      return {
        pass: res.passed, metrics: { pass: res.passed, ...met },
        lab: { kind, detail: res.detail, lanes: [group(meta, 'calm')[0] ?? 0, group(meta, 'stressed')[0] ?? 1], values: { timeRatio: m.timeRatio, calmAcc: m.calm.accuracy, stressedAcc: m.stressed.accuracy, calmHours: (m.calm.medianTime * sps) / 3600, stressedHours: (m.stressed.medianTime * sps) / 3600, maxRatio: nb(params, 'maxTimeRatio', 0.75) } },
      };
    }
  }
}

/** Lane tile of a multi-lane field: origin and size in dish units (lanes laid out row by row, side x side). */
export function laneTile(lane: number, side: number): { x: number; y: number; s: number } {
  const s = 1 / Math.max(1, side);
  return { x: (lane % side) * s, y: Math.floor(lane / side) * s, s };
}

/** One Fig. 1 panel: a lane's network and food, in that lane's own dish units (0..1 across its tile). */
export interface LabPanel { lane: number; graph: Graph | null; nodes: { x: number; y: number }[] }

/** Crops the whole-field network to two lanes and rescales each to its tile. */
export function labPanels(lanes: readonly number[], meta: PhysarumMeta, graph: Graph | null): LabPanel[] {
  const side = meta.lanes?.side ?? 1;
  return lanes.map((lane) => {
    const t = laneTile(lane, side);
    const inside = (x: number, y: number) => x >= t.x && x <= t.x + t.s && y >= t.y && y <= t.y + t.s;
    const loc = (x: number, y: number): [number, number] => [(x - t.x) / t.s, (y - t.y) / t.s];
    const nodes = meta.food.filter((f) => (f.lane ?? 0) === lane).map((f) => ({ x: inside(f.x, f.y) ? loc(f.x, f.y)[0] : f.x, y: inside(f.x, f.y) ? loc(f.x, f.y)[1] : f.y }));
    if (!graph) return { lane, graph: null, nodes };
    const g: Graph = { nodes: [], edges: [] };
    const map = new Map<number, number>();
    const node = (i: number): number => {
      let j = map.get(i);
      if (j === undefined) { const n = graph.nodes[i]!; const [x, y] = loc(n.x, n.y); j = g.nodes.push({ x, y, food: -1 }) - 1; map.set(i, j); }
      return j;
    };
    for (const e of graph.edges) {
      const a = graph.nodes[e.a]; const b = graph.nodes[e.b];
      if (!a || !b || !inside(a.x, a.y) || !inside(b.x, b.y)) continue;
      if (e.path && !e.path.every(([x, y]) => inside(x, y))) continue;
      g.edges.push({ a: node(e.a), b: node(e.b), length: e.length / t.s, ...(e.path ? { path: e.path.map(([x, y]) => loc(x, y)) } : {}) });
    }
    return { lane, graph: g, nodes };
  });
}

/** What the guidance card says during a lab run. `{interval}` in level 8's line is the player's interval. */
export interface LabStatus { phase: string; line: string; waitPhase?: string; waitLine?: string; waitAction?: string }

interface SimView {
  stepIndex: number;
  food: readonly { lane: number; firstBite: number }[];
  laneIntake: readonly { P: number; C: number }[];
  laneSessions: readonly { lane: number; day: number; contact: number; bite: number }[];
  pulseLog: readonly { start: number }[];
  choices: readonly { lane: number }[];
  params: readonly { secondsPerStep: number }[];
}

const fmt = (v: number, d = 2): string => (Number.isFinite(v) ? v.toFixed(d) : '...');

/** Live narration of a lab run from the sim's own logs. */
export function labStatus(kind: LabKind, sim: SimView, groups: readonly { name: string; lanes: number[] }[], params: Readonly<Record<string, unknown>>, steps: number): LabStatus {
  const sps = sim.params[0]?.secondsPerStep ?? 2;
  const h = (steps * sps) / 3600;
  const lanesOf = (name: string) => groups.find((g) => g.name === name)?.lanes ?? [];
  switch (kind) {
    case 'memory': {
      const out = (name: string) => lanesOf(name).filter((l) => sim.food.some((f) => f.lane === l && f.firstBite >= 0)).length;
      const nf = lanesOf('fresh').length; const nc = lanesOf('coated').length;
      const f = out('fresh'); const c = out('coated');
      return { phase: f + c === 0 ? '함정 속' : 'ESCAPES', line: `Hour ${h.toFixed(0)}. Out of the trap: ${f} of ${nf} on fresh agar, ${c} of ${nc} on slime-coated agar. Its own trail marks where it has already searched.` };
    }
    case 'diet': {
      const ls = lanesOf(str(params, 'd5Group', 'balanced'));
      const P = ls.reduce((a, l) => a + (sim.laneIntake[l]?.P ?? 0), 0); const C = ls.reduce((a, l) => a + (sim.laneIntake[l]?.C ?? 0), 0);
      const r = C > 0 ? P / C : Number.NaN;
      return {
        phase: P + C > 0 ? 'BALANCING' : 'FORAGING',
        line: P + C > 0 ? `Hour ${h.toFixed(1)}. Everything eaten so far comes to ${fmt(r)} parts protein per part carbohydrate. Neither food alone is 2 to 1.` : `Hour ${h.toFixed(1)}. The mold spreads toward both foods. It has not eaten yet.`,
        waitPhase: '먹이 놓기', waitLine: '먹이 정제를 집어 접시를 클릭하세요. 접시마다 균형이 맞지 않는 먹이가 둘 놓이는데, 하나는 단백질이 많고 하나는 탄수화물이 많습니다. 시계는 기다립니다.', waitAction: '논문처럼 놓기',
      };
    }
    case 'ignore': {
      const day = Math.min(3, Math.floor(steps / 6000) + 1);
      const trained = lanesOf(str(params, 'd6Trained', 'trained'));
      const crossed = sim.laneSessions.filter((s) => trained.includes(s.lane) && s.bite >= 0 && s.contact >= 0).length;
      const fuseWait = steps >= 6000;
      return {
        phase: `DAY ${day}`,
        line: `Day ${day} of 3. The mold goes back to the start each morning and must cross the quinine bridge to the oat. Trained molds have crossed ${crossed} times so far.`,
        waitPhase: fuseWait ? 'FUSE' : '쓴 다리',
        waitLine: fuseWait ? '3일차. 새 조각을 신선한 개체에서 잘라 훈련된 조각과 융합하세요. 융합 도구를 집어 접시를 클릭하세요. 시계는 기다립니다.' : '쓴 다리를 집어 접시를 클릭하면 각 다리에 키니네를 놓습니다. 시계는 기다립니다.',
        waitAction: fuseWait ? '논문처럼 융합하기' : '논문처럼 다리 놓기',
      };
    }
    case 'anticipate': {
      const n = sim.pulseLog.length;
      return {
        phase: n === 0 ? 'STEADY' : 'PULSES',
        line: `Hour ${h.toFixed(1)}. ${n} cold, dry pulse${n === 1 ? '' : 's'} so far, every {interval} min, on the trained lanes. The control lanes get none. Watch for a slowdown when no pulse comes.`,
        waitPhase: 'ENVIRONMENT', waitLine: '환경 조절기를 열고 자극을 시작하세요: 30~90분 중 간격을 고릅니다. 이 레벨은 훈련된 길에만 세 번 보냅니다. 시계는 기다립니다.', waitAction: '논문처럼 시작하기',
      };
    }
    case 'haste': {
      const decided = (name: string) => new Set(sim.choices.filter((c) => lanesOf(name).includes(c.lane)).map((c) => c.lane)).size;
      return { phase: 'CHOOSING', line: `Hour ${h.toFixed(1)}. Decided: ${decided('calm')} of ${lanesOf('calm').length} calm molds, ${decided('stressed')} of ${lanesOf('stressed').length} under the lamp.` };
    }
  }
}
