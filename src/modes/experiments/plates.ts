// Builds the results plate (src/ui/results/plate.tsx) for a finished level run. Pure: the run record
// comes from the level runner (runner.ts), the references from the level, map and paper data.
import type { Graph } from '../../analysis/graph.ts';
import { mstGraph } from '../../analysis/proximity.ts';
import type { LevelDef } from '../../data/levels/index.ts';
import type { HighwayMap } from '../../data/maps/index.ts';
import { MAZE } from '../../data/maze.ts';
import { TOKYO } from '../../data/tokyo.ts';
import { fmtV, type PlateAxis, type PlateData, type PlateMap, type Vec2 } from '../../ui/results/plate.tsx';
import type { MedalTier, RunMetrics } from './medals.ts';
import type { LabRecord } from './labs.ts';
import { CORRIDOR, SHORTEST_PAPER_MM, routeLabel, type MazeRouteInfo } from './maze-score.ts';

export interface RunRecord {
  levelId: string;
  simHours: number;
  pass: boolean;
  metrics: RunMetrics;
  /** The visible network at the end of the run (dish units), when it was extracted. */
  graph: Graph | null;
  medal: MedalTier | null;
  /** Level 1: oats on the network, hour when they were all joined. */
  oatsReached?: number;
  joinedHour?: number;
  /** Level 1: set when the plate's network is the one from the hour all oats joined (the end-of-run one had no tubes). */
  networkAt?: number;
  /** Level 2. */
  maze?: {
    pathMm: number; optimalMm: number; ratio: number; retracted: number; hoursAfterFood: number; routes: number; peakMm: number;
    /** The corridors the scored tube follows and that route's length in the paper (maze-score.ts). */
    route?: MazeRouteInfo | null;
    /** The scored food-to-food tube (dish units), drawn thick in Fig. 1a. */
    tube?: Vec2[] | null;
  };
  /** Levels 3 and 4: towns on the network, fraction of its length over water or lit ground. */
  reached?: number;
  water?: number;
  similarity?: number;
  /** Level 3: strokes of light the player added (docs/AGENCY.md). */
  lightStrokes?: number;
  /** Level 9: the lamp brightness the player chose, in words (docs/AGENCY.md). */
  lamp?: string;
  /** Levels 5 to 9: the detector's numbers and the two lanes Fig. 1 shows. */
  lab?: LabRecord;
}

const TIER_WORD: Record<MedalTier, string> = { gold: '금메달', silver: '은메달', bronze: '동메달' };
const sentences = (s: string, n: number): string => (s.match(/[^.!?]+[.!?]+/g) ?? [s]).slice(0, n).join(' ').trim();
const pct = (v: number | undefined): string => (v === undefined || !Number.isFinite(v) ? 'n/a' : `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`);
const n2 = (v: number | boolean | undefined): number => (typeof v === 'number' ? v : Number.NaN);

function stampOf(level: LevelDef, medal: MedalTier | null): PlateData['stamp'] {
  if (!medal) return { text: '아직 아님', sub: '메달 없음', tier: null };
  return { text: level.medals[medal].label, sub: TIER_WORD[medal], tier: medal };
}

function lines(polys: readonly (readonly Vec2[])[]): Graph {
  const g: Graph = { nodes: [], edges: [] };
  for (const p of polys) {
    if (p.length < 2) continue;
    const a = g.nodes.push({ x: p[0]![0], y: p[0]![1], food: -1 }) - 1;
    const b = g.nodes.push({ x: p[p.length - 1]![0], y: p[p.length - 1]![1], food: -1 }) - 1;
    g.edges.push({ a, b, length: 0, path: p.map((q) => [q[0], q[1]] as [number, number]) });
  }
  return g;
}

/** Level 9: the lamp the player chose (docs/AGENCY.md), for the caption. */
const lampWord = (run: RunRecord): string => (run.lamp ? ` (${run.lamp})` : '');

const LAB_LEVELS = new Set(['level5', 'level6', 'level7', 'level8', 'level9']);
// Fig. 2 values are passed unclamped: the axis pins an out-of-range dot to its end, and the label still prints the true value (E3).
const hrs = (v: number): string => (Number.isFinite(v) ? `hour ${v.toFixed(1)}` : 'none');
const mins = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(0)} min` : 'n/a');

/** Levels 5 to 9: two lanes of the multi-trial dish in Fig. 1, the detector's numbers in Fig. 2. */
function labPlate(level: LevelDef, run: RunRecord, stamp: PlateData['stamp'], finding: string, citation: string, hour: string): PlateData {
  const v = run.lab?.values ?? {};
  const val = (k: string): number => v[k] ?? Number.NaN;
  const pan = run.lab?.panels ?? [];
  const lanes = run.lab?.lanes ?? [0, 1];
  const map = (i: 0 | 1, title: string): PlateMap => ({ title, graph: pan[i]?.graph ?? null, nodes: pan[i]?.nodes ?? [], yours: true });
  const n = (i: 0 | 1): number => (lanes[i] ?? i) + 1;
  // E12: Fig. 1 is the run's dish photographed at two moments (a) and the paper's kind of figure with the
  // run's series (b), when the runner captured them; older records fall back to the two lanes' networks.
  const figs = (a: string, b: string, fallback: [PlateMap, PlateMap]): [PlateMap, PlateMap] => {
    const lab = run.lab;
    if (!lab?.tiles?.length || !lab.chart) return fallback;
    return [{ title: a, graph: null, nodes: [], yours: true, tiles: lab.tiles }, { title: b, graph: null, nodes: [], yours: true, chart: lab.chart }];
  };
  const common = { citation, finding, stamp, verdict: labVerdict(level.id, v, run.metrics), footnote: '모든 시도가 한 접시에서 나란히 진행되었고, 한천 위에 자란 것으로 똑같은 방식으로 점수를 매겼습니다.' };
  switch (level.id) {
    case 'level5': return {
      plate: 5, title: '뇌 없는 기억: 점액 흔적', subtitle: `Your run, ${hour}. U-shaped traps, half of them on agar coated in old slime.`,
      maps: figs('내 함정, 새 한천과 코팅 한천', '시간에 따른 탈출', [map(0, `Fresh agar (trial ${n(0)})`), map(1, `Slime-coated agar (trial ${n(1)})`)]),
      caption: `내 접시 (a): 새 한천의 함정(위)과 코팅 한천의 함정(아래), 벽 너머의 먹이, 두 시점. 실행 중 탈출한 함정의 비율 (b)을 논문의 방식으로 센 것입니다. 마름모는 논문의 96%와 33%로, 최대 120시간 뒤의 값입니다.`,
      axes: [
        { id: 'fresh', label: 'Fresh', note: 'trials that reached the food', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: 0.96, label: 'paper' }, you: val('fresh'), fmt: 'pct' },
        { id: 'coated', label: 'Coated', note: 'trials that reached the food', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: 0.33, label: 'paper' }, you: val('coated'), fmt: 'pct' },
        { id: 'ratio', label: 'Ratio', note: 'fresh over coated', min: 0, max: 4, ticks: [0, 1, 2, 3, 4], limit: { value: 2, label: 'pass 2x' }, ref: { value: 2.9, label: 'paper' }, you: val('ratio'), fmt: 'x1' },
      ],
      stats: [
        { label: '새 한천 탈출', value: Number.isFinite(val('freshN')) ? `${val('freshN')} of ${val('freshOf')}` : 'n/a' },
        { label: '코팅 한천 탈출', value: Number.isFinite(val('coatedN')) ? `${val('coatedN')} of ${val('coatedOf')}` : 'n/a' },
        { label: '탈출 중앙값', value: hrs(val('freshHours')) },
      ],
      ...common,
    };
    case 'level6': {
      const target = Number.isFinite(val('target')) ? val('target') : 2; const tol = Number.isFinite(val('tol')) ? val('tol') : 0.5;
      return {
        plate: 6, title: '균형 잡힌 식단: 스스로 식사 배합하기', subtitle: `Your run, ${hour}. Two unbalanced foods per dish, with and without nutrient balancing.`,
        maps: figs('내 접시, 두 시점', '먹은 단백질과 탄수화물', [map(0, `Balancing mold (dish ${n(0)})`), map(1, `Control, no balancing (dish ${n(1)})`)]),
        caption: '내 접시 (a): 균형을 맞추는 점균(위)과 대조군(아래), 초반과 마지막. 섭취량은 논문처럼 그렸습니다 (b): 각 먹이는 희미한 레일이고, 균형을 맞추는 점균은 먹이 사이를 먹어 2 대 1 레일에 올라섭니다.',
        axes: [
          { id: 'pc', label: 'P:C', note: 'protein per carbohydrate eaten', min: 0.5, max: 4, ticks: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4], band: { lo: target - tol, hi: target + tol, label: 'pass' }, ref: { value: 2, label: 'paper' }, you: val('ratio'), fmt: 'x2' },
          { id: 'control', label: 'Control', note: '균형 없을 때의 P:C', min: 0.5, max: 4, ticks: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4], ref: { value: 2, label: 'target' }, you: val('control'), fmt: 'x2' },
          { id: 'drift', label: 'Drift', note: '마지막 4분의 1의 P:C 범위', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: Math.min(1, 2 * tol), label: 'band' }, you: val('drift'), fmt: 'x2' },
        ],
        stats: [
          { label: '균형 잡힌 P:C', value: Number.isFinite(val('ratio')) ? val('ratio').toFixed(2) : 'n/a' },
          { label: '대조군 P:C', value: Number.isFinite(val('control')) ? val('control').toFixed(2) : 'n/a' },
          { label: '2 대 1 먹이 제공됨', value: val('mixed') === 1 ? 'no' : val('mixed') === 0 ? 'yes' : 'n/a' },
        ],
        ...common,
      };
    }
    case 'level7': {
      const tol = Number.isFinite(val('tol')) ? val('tol') : 0.25;
      const hi = Math.max(Number.isFinite(val('first')) ? val('first') : 0, Number.isFinite(val('last')) ? val('last') : 0);
      const top = Math.min(180, Math.max(60, Math.ceil(hi / 30) * 30));
      const step = top <= 90 ? 15 : 30;
      const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
      return {
        plate: 7, title: '무시하는 법 배우기: 쓴 다리', subtitle: `Your run, ${hour}. Three days across a quinine bridge, then a trained piece fused with a naive one.`,
        maps: figs('내 접시, 1일차와 3일차', '건너는 시간, 날마다', [map(0, `Trained mold (dish ${n(0)})`), map(1, `Fused trained and naive (dish ${n(1)})`)]),
        caption: '내 접시 (a): 훈련된 점균(위)과 융합된 한 쌍(아래), 1일차와 3일차. 키니네 다리를 건너기 전의 지연 (b)은 논문이 추적한 지표로, 점균이 배우면서 줄고 융합된 쌍은 훈련된 점균처럼 건넙니다.',
        axes: [
          { id: 'first', label: '1일차', note: 'crossing delay, sim minutes', min: 0, max: top, ticks, you: val('first'), fmt: 'int' },
          { id: 'last', label: '마지막 날', note: 'crossing delay, sim minutes', min: 0, max: top, ticks, you: val('last'), fmt: 'int' },
          { id: 'fused', label: 'Fused', note: 'fused delay over trained', min: 0, max: 2, ticks: [0, 0.5, 1, 1.5, 2], band: { lo: 1 - tol, hi: 1 + tol, label: 'pass' }, ref: { value: 1, label: 'trained' }, you: val('fusedRatio'), fmt: 'x2' },
        ],
        stats: [
          { label: '지연 감소', value: pct(val('drop')) },
          { label: '훈련 일수', value: Number.isFinite(val('days')) ? String(val('days')) : 'n/a' },
          { label: '융합 후 지연', value: mins(val('fused')) },
        ],
        ...common,
      };
    }
    case 'level8': {
      const minDip = Number.isFinite(val('minDip')) ? val('minDip') : 0.15;
      return {
        plate: 8, title: '올 줄 알았다: 시간 지키기', subtitle: `Your run, ${hour}. Three cold, dry pulses on the trained lanes, then none.`,
        maps: figs('내 길, 자극 있음과 대조군', '실행 중 속도', [map(0, `Pulsed lane (lane ${n(0)})`), map(1, `Control lane (lane ${n(1)})`)]),
        caption: '내 접시 (a): 두 시점의 자극 길(위)과 대조 길(아래). 실행 중 속도 (b)는 논문의 그림처럼 그렸습니다. 음영 막대는 자극, 점선은 다음 자극이 예정됐던 시간입니다.',
        axes: [
          { id: 'hits', label: '제때', note: 'expected times with a slowdown', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: 0.5, label: 'silver' }, you: val('hitRate'), fmt: 'pct' },
          { id: 'dip', label: 'Slowdown', note: 'largest unprompted slowdown', min: 0, max: 0.6, ticks: [0, 0.15, 0.3, 0.45, 0.6], limit: { value: minDip, label: 'pass' }, you: val('bestDip'), fmt: 'pct' },
          { id: 'recall', label: 'Recall', note: 'slowdown after one new pulse', min: 0, max: 0.6, ticks: [0, 0.15, 0.3, 0.45, 0.6], limit: { value: minDip, label: 'gold' }, you: val('recall'), fmt: 'pct' },
        ],
        stats: [
          { label: 'Interval', value: mins(val('intervalMin')) },
          { label: '대조군 감속', value: pct(val('controlDip')) },
          { label: '한 번에 되살리기', value: run.metrics['anticipate.recall'] === true ? 'yes' : 'no' },
        ],
        ...common,
      };
    }
    default: {
      const maxRatio = Number.isFinite(val('maxRatio')) ? val('maxRatio') : 0.9;
      const gap = val('calmAcc') - val('stressedAcc');
      return {
        plate: 9, title: '서두르면 망친다: 속도 대 정확도', subtitle: `Your run, ${hour}. Three oatmeal discs close in quality, half the dishes under a lamp.`,
        maps: figs('내 접시, 차분한 쪽과 램프 쪽', '시간에 따른 결정', [map(0, `Calm, in the dark (dish ${n(0)})`), map(1, `Stressed, under light (dish ${n(1)})`)]),
        caption: `Your dish (a): a calm mold (top) and one under the lamp${lampWord(run)} (bottom), discs of 10, 8 and 6 percent oatmeal, the richest drawn large. The share of molds committed to a disc over time (b), the timing the paper measured.`,
        axes: [
          { id: 'time', label: 'Time', note: 'stressed over calm decision time', min: 0, max: 1.5, ticks: [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5], limit: { value: maxRatio, label: 'pass' }, ref: { value: 1, label: 'same' }, you: val('timeRatio'), fmt: 'x2' },
          { id: 'calm', label: 'Calm', note: 'chose the richest disc', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: 0.54, label: 'paper' }, you: val('calmAcc'), fmt: 'pct' },
          { id: 'stressed', label: 'Stressed', note: 'chose the richest disc', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: 0.54, label: 'paper' }, you: val('stressedAcc'), fmt: 'pct' },
        ],
        stats: [
          { label: '차분한 쪽 결정', value: hrs(val('calmHours')) },
          { label: '스트레스받은 쪽 결정', value: hrs(val('stressedHours')) },
          { label: '정확도 격차', value: Number.isFinite(gap) ? `${Math.round(gap * 100)} points` : 'n/a' },
        ],
        ...common,
      };
    }
  }
}

const footnote = '네트워크는 실행이 끝났을 때 한천 위 관에서 추적하며, 모든 실행에서 같은 방식으로 측정합니다.';

const pctS = (v: number): string => fmtV(v, 'pct');
const x2 = (v: number): string => fmtV(v, 'x2');

/** One plain sentence of the run's own numbers for the result card (levels 5 to 9), formatted as Fig. 2 shows them. */
function labVerdict(id: string, v: Readonly<Record<string, number>>, m: RunMetrics): string {
  const val = (k: string): number => v[k] ?? Number.NaN;
  switch (id) {
    case 'level5': return `On fresh agar ${pctS(val('fresh'))} of the molds reached the food, on coated agar ${pctS(val('coated'))} (the paper: 96% and 33%).`;
    case 'level6': return `The balancing mold ate protein to carbohydrate at ${x2(val('ratio'))} to 1; the control at ${x2(val('control'))} (target 2 to 1).`;
    case 'level7': return `The crossing delay fell ${pctS(val('drop'))} over ${Number.isFinite(val('days')) ? val('days') : 'the'} days, and the fused mold took ${x2(val('fusedRatio'))} times the trained mold's delay.`;
    case 'level8': return `It slowed on its own at ${pctS(val('hitRate'))} of the times a pulse was due${m['anticipate.recall'] === true ? ', and one new pulse brought the rhythm back' : ''}.`;
    default: return `Stressed molds took ${x2(val('timeRatio'))} times as long as calm ones to decide; ${pctS(val('calmAcc'))} of calm and ${pctS(val('stressedAcc'))} of stressed molds chose the richest disc.`;
  }
}

/** The maze's run, in the paper's terms. */
function mazeVerdict(mz: RunRecord['maze']): string {
  if (!mz) return '먹이 블록 두 개가 들어가지 않았습니다.';
  const r = mz.route;
  const tube = !r ? '두 먹이 블록을 잇는 관이 없습니다'
    : r.paperMm === r.shortestMm ? `The tube takes the shortest route, ${routeLabel(r)}, ${r.paperMm} mm in the paper`
      : `The tube runs through ${routeLabel(r)}, ${r.paperMm} mm in the paper against the shortest ${r.shortestMm} mm`;
  const hrs = Number.isFinite(mz.hoursAfterFood) ? `, and it was down to one tube ${fmtV(mz.hoursAfterFood, 'x1')} hours after the food (the paper: about 8)` : '';
  const onTime = Number.isFinite(mz.hoursAfterFood) && mz.hoursAfterFood >= 4 && mz.hoursAfterFood <= 8;
  const goldHint = r && r.paperMm === r.shortestMm && mz.retracted >= 0.95 && !onTime ? ' 금메달은 논문의 일정대로 먹이를 준 뒤 4~8시간 사이에 관이 하나가 되는 것도 요구합니다.' : '';
  return `${tube}; ${pctS(mz.retracted)} of the dead-end tube is gone${hrs}.${goldHint}`;
}

const routeText = (r: MazeRouteInfo | null | undefined): string => (r ? routeLabel(r) : 'not joined');

export function buildPlate(level: LevelDef, run: RunRecord, map?: HighwayMap | null): PlateData {
  const stamp = stampOf(level, run.medal);
  const finding = sentences(level.card.finding, 2);
  const citation = level.card.citations[0]?.text ?? level.basedOn;
  const hour = `sim hour ${Math.round(run.simHours)}`;
  const m = run.metrics;
  const youMap = (title: string, nodes: PlateMap['nodes'], extra: Partial<PlateMap> = {}): PlateMap => ({ title, graph: run.graph, nodes, yours: true, ...extra });

  if (level.id === 'level1') {
    const oats: Vec2[] = ((level.setup.kind === 'scenario' ? level.setup.overrides?.foodNodes : null) as Vec2[] | null) ?? [];
    const nodes = oats.map(([x, y]) => ({ x, y }));
    const axes: PlateAxis[] = [
      { id: 'oats', label: 'Oats', note: 'joined in one network', min: 0, max: 5, ticks: [0, 1, 2, 3, 4, 5], limit: { value: 5, label: 'pass: all 5' }, you: run.oatsReached ?? Number.NaN, fmt: 'int' },
      { id: 'budget', label: 'Time', note: 'share of the run used', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: 0.6, label: 'silver: 60%' }, you: n2(m.budgetFraction), fmt: 'pct' },
      { id: 'tl', label: 'TL', note: 'length / MST (cost)', min: 1, max: 3, ticks: [1, 1.5, 2, 2.5, 3], limit: { value: 1.6, label: 'gold: 1.6' }, ref: { value: 1, label: 'MST' }, you: n2(m['net.tl']) },
    ];
    return {
      plate: 1, title: '첫 만남: 껍질에서 네트워크로', subtitle: `Your run, ${hour}. A revived sclerotium and five oat flakes.`,
      maps: [youMap(run.networkAt !== undefined ? `Your network at hour ${run.networkAt.toFixed(1)}` : '내 네트워크', nodes), { title: '최소 신장 트리 (가장 저렴한 연결)', graph: mstGraph(nodes), nodes, yours: false }],
      caption: '되살아난 원형질체 (a)와, 같은 귀리 다섯 개를 잇는 가장 짧은 직선 연결 집합 (b). 실제 점균은 순환 몇 개를 남깁니다. 트리보다 조금 길지만 훨씬 끊기 어렵습니다.',
      axes,
      stats: [
        { label: '도달한 귀리', value: `${run.oatsReached ?? 0} of 5` },
        { label: '모두 연결된 시점', value: run.joinedHour !== undefined ? `hour ${run.joinedHour.toFixed(1)}` : 'not yet' },
        { label: '관', value: String(run.graph?.edges.length ?? 0) },
      ],
      citation, finding, stamp, footnote,
      verdict: `${run.oatsReached ?? 0} of 5 oats joined${run.joinedHour !== undefined ? ` by hour ${run.joinedHour.toFixed(1)}, ${pctS(n2(m.budgetFraction))} of the run` : ''}${Number.isFinite(n2(m['net.tl'])) ? `; the network is ${x2(n2(m['net.tl']))} times the length of the cheapest tree` : ''}.`,
    };
  }

  if (level.id === 'level2') {
    const mz = run.maze;
    const walls = MAZE.walls.map((w) => w.capsule);
    const blocks = MAZE.foodBlocks.map((b) => b.rect);
    const nodes = MAZE.foodNodes.map(([x, y]) => ({ x, y }));
    const route = lines([MAZE.leads.in.path, ...MAZE.optimal.route.map((r) => MAZE.routes[r].path), MAZE.leads.out.path]);
    const r = mz?.route ?? null;
    const shortest = MAZE.optimal.route.map((id) => CORRIDOR[id]).join(' + ');
    const axes: PlateAxis[] = [
      // The route the tube follows, by its length in the paper (maze-score.ts): the same record as the stats and the medal text.
      { id: 'path', label: 'Route', note: 'its length in the paper / shortest', min: 0.95, max: 1.2, ticks: [0.95, 1, 1.05, 1.1, 1.15, 1.2], limit: { value: 1.05, label: 'limit 1.05x' }, ref: { value: 1, label: 'shortest' }, you: r ? r.ratio : Number.NaN },
      { id: 'dead', label: '막다른 길', note: 'tube retracted since the food went in', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: 0.9, label: 'pass 90%' }, ref: { value: 1, label: 'paper' }, you: mz?.retracted ?? Number.NaN, fmt: 'pct' },
      { id: 'hours', label: 'Hours', note: 'from the food to one tube', min: 0, max: 10, ticks: [0, 2, 4, 6, 8, 10], band: { lo: 4, hi: 8, label: 'gold 4 to 8' }, ref: { value: 8, label: 'paper about' }, you: mz?.hoursAfterFood ?? Number.NaN, fmt: 'x1' },
    ];
    return {
      plate: 2, title: '미로: 가장 짧은 길', subtitle: `Your run, ${hour}. Food blocks at the two exits after the maze filled.`,
      maps: [youMap('내 관', nodes, { walls, blocks, route: mz?.tube ?? null }), { title: '최단 경로 (Nakagaki et al. 2000)', graph: route, nodes, walls, blocks, yours: false }],
      caption: `Your scored tube between the blocks, drawn bold, with any strands still left in the maze drawn thin (a), against the shortest of the four routes, ${shortest}, ${SHORTEST_PAPER_MM} mm in the paper (b).`,
      axes,
      stats: [
        { label: '택한 경로', value: routeText(r) },
        { label: '길이', value: r ? `${r.paperMm} mm` : 'n/a' },
        { label: '아직 열려 있음', value: mz ? `${mz.routes} ${mz.routes === 1 ? 'route' : 'routes'}` : 'n/a' },
      ],
      citation, finding, stamp, verdict: mazeVerdict(mz),
      footnote: '경로 길이는 논문의 통로 길이입니다. 내 관은 실행이 끝났을 때 한천에서 추적합니다.',
    };
  }

  if (level.id === 'level3') {
    const nodes = TOKYO.nodes.map((n) => ({ x: n.x, y: n.y, big: !!n.hub }));
    const r = level.refs ?? {};
    const axes: PlateAxis[] = [
      { id: 'tl', label: 'TL', note: 'length / MST (cost, lower is cheaper)', min: 1, max: 3, ticks: [1, 1.5, 2, 2.5, 3], band: { lo: 1.45, hi: 2.05, label: 'Physarum' }, ref: { value: r['paper.tl'] ?? 1.8, label: 'JR 철도' }, you: n2(m['net.tl']) },
      { id: 'md', label: 'MD', note: 'trip length / MST (lower is faster)', min: 0.6, max: 1.1, ticks: [0.6, 0.7, 0.8, 0.9, 1, 1.1], band: { lo: 0.81, hi: 0.89, label: 'Physarum' }, ref: { value: r['paper.md'] ?? 0.85, label: 'JR 철도' }, you: n2(m['net.md']) },
      { id: 'ft', label: 'FT', note: 'fault tolerance (higher is tougher)', min: 0.5, max: 1, ticks: [0.5, 0.6, 0.7, 0.8, 0.9, 1], band: { lo: 0.78, hi: 0.98, label: 'Physarum' }, ref: { value: r['paper.ft'] ?? 0.96, label: 'JR 철도' }, you: n2(m['net.ft']) },
    ];
    const tl = n2(m['net.tl']); const ft = n2(m['net.ft']);
    return {
      plate: 3, title: '도쿄: 점균 대 철도', subtitle: `Your run, ${hour}. Thirty-six oats at the towns, the sea and lakes lit.`,
      maps: [youMap('내 네트워크', nodes, { mask: TOKYO.mask.polygons }), { title: '실제 철도 (OpenStreetMap)', graph: TOKYO.rail.graph, nodes, mask: TOKYO.mask.polygons, yours: false }],
      caption: '같은 마을들 위의 점균 네트워크 (a)와 실제 철도 (b). 그림 2의 마름모는 논문이 보고한 철도 값이고, 음영 띠는 논문의 점균이 도달한 범위입니다.',
      axes,
      stats: [
        { label: '알파 (FT / TL)', value: Number.isFinite(tl) && Number.isFinite(ft) && tl > 0 ? (ft / tl).toFixed(2) : 'n/a' },
        { label: '물 위', value: pct(run.water) },
        { label: '연결된 마을', value: `${run.reached ?? 0} of 36` },
      ],
      citation, finding, stamp, footnote: `${footnote} The rail graph keeps private lines, so its own length runs above the paper's 1.8.`,
      verdict: `${run.reached ?? 0} of 36 towns linked${run.lightStrokes ? ` with ${run.lightStrokes} ${run.lightStrokes === 1 ? 'stroke' : 'strokes'} of your own light` : ''}; TL ${x2(tl)}, MD ${x2(n2(m['net.md']))}, FT ${x2(ft)}, against the rail's ${x2(r['paper.tl'] ?? 1.8)}, ${x2(r['paper.md'] ?? 0.85)} and ${x2(r['paper.ft'] ?? 0.96)}.`,
    };
  }

  if (LAB_LEVELS.has(level.id)) return labPlate(level, run, stamp, finding, citation, hour);

  // Level 4, Highways.
  const mp = map!;
  const nodes = mp.nodes.map((n) => ({ x: n.x, y: n.y, big: n.id === mp.capital }));
  const real = mp.roads.metrics;
  const b = mp.baselines;
  const tlMax = Math.max(3, Math.ceil(real.tl + 0.5));
  const axes: PlateAxis[] = [
    { id: 'f1', label: 'Match', note: 'overlap with the motorways (F1)', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: 0.5, label: 'bronze 0.5' }, marks: [{ value: b.mst.f1, label: 'MST' }, { value: b.rng.f1, label: 'RNG' }, { value: b.gabriel.f1, label: 'Gabriel' }], you: run.similarity ?? Number.NaN },
    { id: 'tl', label: 'TL', note: 'length / MST (cost, lower is cheaper)', min: 1, max: tlMax, ticks: Array.from({ length: tlMax }, (_, i) => i + 1), ref: { value: real.tl, label: 'motorways' }, you: n2(m['net.tl']) },
    { id: 'ft', label: 'FT', note: 'fault tolerance (higher is tougher)', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: real.ft, label: 'motorways' }, marks: [{ value: b.rng.ft, label: 'RNG' }, { value: b.gabriel.ft, label: 'Gabriel' }], you: n2(m['net.ft']) },
  ];
  const md = n2(m['net.md']);
  return {
    plate: 4, title: `Highways: ${mp.country}`, subtitle: `Your run, ${hour}. ${mp.nodes.length} urban areas as oats, the mold started in ${mp.nodes.find((n) => n.id === mp.capital)?.name ?? 'the capital'}.`,
    maps: [youMap('내 네트워크', nodes, { mask: mp.mask.polygons }), { title: mp.roads.fallback ? '실제 고속도로 (Natural Earth)' : '실제 고속도로 (OpenStreetMap)', graph: mp.roads.graph, nodes, mask: mp.mask.polygons, yours: false }],
    caption: '같은 도시 지역 사이의 점균 네트워크 (a)와 고속도로 및 간선도로 네트워크 (b). 그림 2의 눈금은 같은 도시 위의 교과서적 그래프 세 가지입니다.',
    axes,
    stats: [
      { label: '이동 거리 MD', value: Number.isFinite(md) ? `${md.toFixed(2)} vs ${real.md.toFixed(2)}` : 'n/a' },
      { label: '연결된 도시', value: `${run.reached ?? 0} of ${mp.nodes.length}` },
      { label: '빛이 비친 곳 위', value: pct(run.water) },
    ],
    citation: mp.countryPaper.citation, finding, stamp, footnote,
    verdict: `${run.reached ?? 0} of ${mp.nodes.length} cities linked${run.lightStrokes ? ` with ${run.lightStrokes} ${run.lightStrokes === 1 ? 'stroke' : 'strokes'} of your own light` : ''}, motorway match ${x2(run.similarity ?? Number.NaN)}; TL ${x2(n2(m['net.tl']))}, MD ${x2(md)}, FT ${x2(n2(m['net.ft']))}, against the roads' ${x2(real.tl)}, ${x2(real.md)} and ${x2(real.ft)}.`,
  };
}
