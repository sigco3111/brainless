// Map Lab (PLAN M6): mode state, the live score, personal bests, the daily challenge, and the poster
// and STL exports. The dish is a HighwayMap built for the chosen window (src/maplab/regions.ts) and run
// with the Level 4 settings; the score is measured on the visible network exactly as D12 reads it.
import { signal } from '@preact/signals';
import type { HighwayMap } from '../../data/maps/index.ts';
import { hud, mode } from '../../app/state.ts';
import { getLook, onDishFrame, showToast, startMapLabDish } from '../../app/shell.ts';
import type { Look } from '../../app/tools.ts';
import { highwaysOptions, measureHighways } from '../../sim/physarum/detectors/highways.ts';
import { linkF1, randomNetwork, townLinks } from '../../sim/physarum/detectors/d12.ts';
import { mstGraph } from '../../analysis/proximity.ts';
import { customSpec, dailySpec, mapForRegion, utcDate } from '../../maplab/regions.ts';
import { simRateFor } from '../../app/speed.ts';
import { setTimelapseBarrier, timelapseActive } from '../../app/timelapse.ts';
import { loadWorld } from '../../maplab/world.ts';
import type { WorldData } from '../../maplab/region.ts';
import D3_TOKYO from '../../../qa/scenarios/d3-tokyo.json';

/** The network is judged at the Tokyo schedule's reading step (26 sim hours), as D12 does. */
export const JUDGE_HOURS = (D3_TOKYO.ticks * D3_TOKYO.params.secondsPerStep) / 3600;

export interface Score { hours: number; road: number; overlap: number; tl: number; md: number; ft: number; reached: number; towns: number }
export interface Baseline { rand: number; mst: number }
export interface Best { road: number; tl: number; md: number; ft: number; date: string }

export const ml = {
  world: signal<WorldData | null>(null),
  /** Region token for the picker (curated id, daily-YYYY-MM-DD, or RegionSpec JSON). */
  token: signal('ohio'),
  preview: signal<HighwayMap | null>(null),
  previewError: signal<string | null>(null),
  /** Custom window from the world map (null until the player clicks the map). */
  custom: signal<{ lat: number; lon: number; radiusKm: number } | null>(null),
  /** The map on the dish. */
  map: signal<HighwayMap | null>(null),
  live: signal<Score | null>(null),
  final: signal<Score | null>(null),
  /** Town-link match of reference networks on this region: random networks and the shortest tree (context for the score). */
  baseline: signal<Baseline | null>(null),
  busy: signal<string | null>(null),
  /** Export progress, 0 to 1, while a poster prints (null otherwise). */
  progress: signal<number | null>(null),
  /** The printed poster, shown in a preview before it is saved (M8 M4). */
  poster: signal<{ url: string; blob: Blob; name: string } | null>(null),
  bests: signal<Record<string, Best>>({}),
};

const BESTS = 'brainless.maplab.bests.v1';
function readBests(): Record<string, Best> {
  try { const v = JSON.parse(window.localStorage.getItem(BESTS) ?? '{}') as unknown; return typeof v === 'object' && v ? v as Record<string, Best> : {}; } catch { return {}; }
}
function writeBests(b: Record<string, Best>): void { try { window.localStorage.setItem(BESTS, JSON.stringify(b)); } catch { /* blocked storage */ } }

export const todayToken = (): string => `daily-${utcDate()}`;

/** Opens the picker (loads the world data the first time). */
export async function openMapLab(): Promise<void> {
  ml.bests.value = readBests();
  closePoster();
  mode.value = 'maplab';
  if (!ml.world.value) {
    ml.busy.value = '세계 지도를 펼치는 중';
    try { ml.world.value = await loadWorld(); } catch (e) { ml.previewError.value = String(e); }
    ml.busy.value = null;
  }
  void choose(ml.token.value);
}

let previewTurn = 0;
/** Picks a region in the picker and builds its preview (towns and real roads). */
export async function choose(token: string): Promise<void> {
  ml.token.value = token;
  const turn = ++previewTurn;
  try {
    const m = await mapForRegion(token);
    if (turn !== previewTurn) return;
    ml.preview.value = m; ml.previewError.value = null;
  } catch (e) {
    if (turn !== previewTurn) return;
    ml.preview.value = null; ml.previewError.value = e instanceof Error ? e.message : String(e);
  }
}

let customTimer = 0;
/** A window from the world map: centre and radius (debounced preview). */
export function chooseCustom(lat: number, lon: number, radiusKm: number): void {
  ml.custom.value = { lat, lon, radiusKm };
  window.clearTimeout(customTimer);
  customTimer = window.setTimeout(() => {
    const w = ml.world.value;
    if (w) void choose(JSON.stringify(customSpec(w, lat, lon, radiusKm)));
  }, 180);
}

/** The daily challenge's spec for today (for its card). */
export function todaySpecName(): string {
  const w = ml.world.value;
  return w ? dailySpec(w, utcDate()).name : '';
}

/** What reference networks score on this region, by the same town-link measure (cheap: 24 draws, fixed seed). */
export function baselineFor(map: HighwayMap): Baseline {
  const real = townLinks(map.roads.graph);
  const loops = Math.max(0, map.roads.graph.edges.length - map.roads.graph.nodes.length + 1);
  let a = 0x5eed12;
  const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let sum = 0; const N = 24;
  for (let i = 0; i < N; i++) sum += linkF1(townLinks(randomNetwork(map.foodNodes, Math.min(loops, 40), r)), real);
  const mst = linkF1(townLinks(mstGraph(map.foodNodes.map(([x, y]) => ({ x, y })))), real);
  return { rand: sum / N, mst };
}

/** Grows the chosen region on a fresh dish. */
export async function grow(): Promise<void> {
  const token = ml.token.value;
  const map = ml.preview.value ?? await mapForRegion(token).catch(() => null);
  if (!map) return;
  ml.map.value = map; ml.live.value = null; ml.final.value = null; stepDebt = 0;
  try { ml.baseline.value = baselineFor(map); } catch { ml.baseline.value = null; }
  await startMapLabDish(token, map.title);
}

// ---------- stepping and the live score ----------
// The dish steps in harness order (look.runSteps: consolidation awaited on its schedule), as the campaign
// levels do, so the network matches what D12 measures; free-running, the consolidation worker lagged
// the growth and long runs fell apart. Stepping stops exactly at the judging step for the day-one score.
export const JUDGE_STEP = D3_TOKYO.ticks;
const PUMP_MAX = 400;
let pumping = false; let stepDebt = 0; let busyScore = false; let clock = 0;
async function scoreNow(l: Look, map: HighwayMap): Promise<Score | null> {
  const run = l.run;
  if (!run) return null;
  const th = await l.sim.readThickness(run.readbackDiv, run.readbackMax);
  const m = measureHighways(th.grid, map, highwaysOptions(run.params as Record<string, unknown>));
  const road = linkF1(townLinks(m.graph), townLinks(map.roads.graph));
  return { hours: l.sim.simSeconds / 3600, road, overlap: m.similarity.f1, tl: m.score.tl, md: m.score.md, ft: m.score.ft, reached: m.reached, towns: map.nodes.length };
}
function recordFinal(map: HighwayMap, s: Score): void {
  ml.final.value = s;
  const prev = ml.bests.value[map.id];
  if (!prev || s.road > prev.road) {
    const next = { ...ml.bests.value, [map.id]: { road: s.road, tl: s.tl, md: s.md, ft: s.ft, date: utcDate() } };
    ml.bests.value = next; writeBests(next);
    showToast(prev ? '이 지역의 새 개인 최고 기록입니다.' : '첫날 네트워크가 이 지역의 최고 기록으로 저장되었습니다.');
  } else showToast('첫날 네트워크가 저장되었습니다. 이 지역의 최고 기록은 그대로입니다.');
}
onDishFrame((l, dt) => {
  if (mode.value !== 'mapgrow' || !ml.map.value) return;
  const map = ml.map.value;
  l.externalStepping = true;
  // A time-lapse drives the dish itself while it records (it stops at the judging step, see below).
  if (timelapseActive()) { stepDebt = 0; return; }
  // pump
  const speed = hud.speed.value;
  const sps = l.sim.params[0]?.secondsPerStep ?? 2;
  if (speed === 'pause') stepDebt = 0;
  else stepDebt = Math.min(PUMP_MAX, stepDebt + (simRateFor(speed) * dt) / sps);
  const judging = !ml.final.value && l.sim.stepIndex >= JUDGE_STEP;
  if (!pumping && !busyScore && !judging) {
    let n = Math.floor(stepDebt);
    if (!ml.final.value) n = Math.min(n, JUDGE_STEP - l.sim.stepIndex);
    if (n > 0) {
      stepDebt -= n; pumping = true;
      void l.runSteps(n, { keepHistory: true }).catch(() => {}).finally(() => { pumping = false; });
    }
  }
  // score: once a second, and at once when the judging step is reached
  clock += dt;
  if (busyScore || pumping || (!judging && clock < 1)) return;
  clock = 0; busyScore = true;
  void scoreNow(l, map).then((s) => {
    if (!s || ml.map.value !== map) return;
    ml.live.value = s;
    if (judging) recordFinal(map, s);
  }).catch(() => {}).finally(() => { busyScore = false; });
});

// A time-lapse recording through hour 26 stops exactly on the judging step so the day-one score is taken
// there, as the pump does.
setTimelapseBarrier(() => {
  const l = getLook(); const map = ml.map.value;
  if (mode.value !== 'mapgrow' || !l || !map || ml.final.value) return null;
  return {
    step: JUDGE_STEP,
    reach: async () => {
      const s = await scoreNow(l, map).catch(() => null);
      if (!s || ml.map.value !== map || ml.final.value) return;
      ml.live.value = s;
      recordFinal(map, s);
    },
  };
});

// ---------- exports ----------
function download(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'region';

export async function exportPoster(): Promise<void> {
  const l = getLook(); const map = ml.map.value;
  if (!l || !map || ml.busy.value) return;
  closePoster();
  ml.busy.value = '포스터 인쇄 중'; ml.progress.value = 0;
  try {
    const [{ renderPoster }, gel] = await Promise.all([import('../../maplab/poster.ts'), l.gelGrid()]);
    const s = ml.live.value ?? await scoreNow(l, map); // the network printed is the one on the dish now
    const blob = await renderPoster({
      map, grid: gel.grid, w: gel.w, score: s, roads: hud.overlays.value.rail, baseline: ml.baseline.value,
      onProgress: (f, what) => { ml.progress.value = f; ml.busy.value = what; },
    });
    ml.progress.value = 1;
    ml.poster.value = { url: URL.createObjectURL(blob), blob, name: `brainless-${slug(map.title)}-poster.png` };
  } finally { ml.busy.value = null; ml.progress.value = null; }
}

/** Saves the previewed poster as a PNG and says where it went. */
export function savePoster(): void {
  const p = ml.poster.value;
  if (!p) return;
  download(p.blob, p.name);
  showToast(`Poster saved to your downloads folder as ${p.name} (3600 by 4800 pixels).`);
}

export function closePoster(): void {
  const p = ml.poster.value;
  if (p) { ml.poster.value = null; window.setTimeout(() => URL.revokeObjectURL(p.url), 1000); }
}

export async function exportStl(): Promise<void> {
  const l = getLook(); const map = ml.map.value;
  if (!l || !map || ml.busy.value) return;
  ml.busy.value = '릴리프 가공 중';
  try {
    const [{ networkStl, checkStl }, gel] = await Promise.all([import('../../maplab/stl.ts'), l.gelGrid()]);
    const buf = networkStl(gel.grid, gel.w, { towns: map.foodNodes });
    const c = checkStl(buf);
    if (!c.ok) { showToast('릴리프가 깔끔하게 닫히지 않아 저장하지 않았습니다.'); return; }
    download(new Blob([buf], { type: 'model/stl' }), `brainless-${slug(map.title)}-relief.stl`);
    showToast(`STL saved to your downloads folder: a ${c.size[0].toFixed(0)} by ${c.size[1].toFixed(0)} mm plate, watertight, ready to slice.`);
  } finally { ml.busy.value = null; }
}

// QA hook (tools/qa/maplab.mjs drives the real screens and reads the score from here).
declare global { interface Window { __MAPLAB__?: Record<string, unknown> } }
if (typeof window !== 'undefined') window.__MAPLAB__ = { ml, choose, grow, openMapLab, exportPoster, savePoster, closePoster, exportStl };
