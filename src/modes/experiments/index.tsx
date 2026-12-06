// The Experiments campaign, levels 1 to 9 (PLAN M4 tasks 2, 5 and 9; levels 5 to 9 in M5). Registers the levels with the
// app shell's notebook index and runs the flow for each one:
//   brief    the paper card (ink illustration, plain-English setup, citation) and the PI's memo as a
//            microcassette transcript (no audio yet); level 4 adds the country picker
//   run      setup actions (water the sclerotium, place the maze's food blocks, set out the tablets,
//            lay the bitter bridge, fuse, start the pulses), the clock, the guidance card narrating the
//            science, the level's detector live or on the final meta (runner.ts, labs.ts)
//   results  the journal plate (src/ui/results/plate.tsx), the medal, the PI's reaction, unlocks,
//            progress saved (progress.ts)
import './experiments.css';
import { signal } from '@preact/signals';
import { currentExperimentId, getLook, goToMenu, onDishFrame, onExperimentStart, registerExperiment, startExperiment } from '../../app/shell.ts';
import { hud, mode, resultsSlot, type PillId, type ToolId } from '../../app/state.ts';
import { NO_TRAY_CONFIG, trayConfig } from '../../ui/hud/tray-config.ts';
// Corridor names (α₂, β₁) in the serif; the mono falls back to a system face for Greek (Plex Mono has none).
import '@fontsource/literata/greek-400.css';
import '@fontsource/literata/greek-700.css';
import type { Look } from '../../app/tools.ts';
import { dishToScreen } from '../../app/tools.ts';
import { levelById, type LevelDef } from '../../data/levels/index.ts';
import { HIGHWAY_COUNTRIES, loadHighwayMap, type HighwayCountryId, type HighwayMap } from '../../data/maps/index.ts';
import { MAZE } from '../../data/maze.ts';
import { BriefView, ResultsView } from './views.tsx';
import { HIGHWAY_STROKES, LIGHT_STROKES, LevelRun, type Kind } from './runner.ts';
import { buildPlate, type RunRecord } from './plates.ts';
import { loadProgress, recordRun, saveProgress, type Progress } from './progress.ts';
import { reactionFor } from './medals.ts';

interface ExpSpec {
  kind: Kind; level: string; preset: string; seed: number; tools: readonly ToolId[];
  /** Overlay pills the level uses (E8): the comparison its plate draws, the light it lays down, the town names. */
  pills: readonly PillId[];
  /** One subtitle style on the notebook list (E10): authors, year, journal. */
  source: string;
}

/** How the maze describes the tweezers: they carry the food blocks, not oats. */
const MAZE_TRAY = {
  verbs: { tweezers: 'set a food block down on a glowing exit' },
  tips: { tweezers: '간 귀리 한천 블록을 들어 미로의 출구에 놓으세요. 가까이 가면 제자리에 딱 붙습니다.' },
} as const;

/** Tokyo's projector: a budget of light the player lays as mountains (docs/AGENCY.md). */
const TOKYO_TRAY = {
  verbs: { projector: `paint a strip of light, ${LIGHT_STROKES} strokes a run,` },
  tips: { projector: `Paint light where you would put a mountain or a lake: the mold keeps off it, so the network has to go round. ${LIGHT_STROKES} strokes a run.` },
} as const;

/** Highways' projector: two strokes to close a pass or guard a coast (docs/AGENCY.md). */
const HIGHWAY_TRAY = {
  verbs: { projector: `paint a strip of light, ${HIGHWAY_STROKES} strokes a run,` },
  tips: { projector: `Paint light over a mountain pass to close it, or along a coast to keep the mold inland. ${HIGHWAY_STROKES} strokes a run.` },
} as const;

/**
 * Tray tools per level (level JSON `tools` mapped to the tray; lightBox and camera are views, not tray
 * objects). Tweezers stay off the Tokyo and Highways dishes: their oats are the experiment's towns.
 */
const SPECS: Record<string, ExpSpec> = {
  'first-contact': { kind: 'first-contact', level: 'level1', preset: 'first-contact', seed: 1, tools: ['pipette', 'tweezers'], pills: ['mst'], source: 'Nakagaki and Guy 2008, review' },
  maze: { kind: 'maze', level: 'level2', preset: 'maze', seed: 1, tools: ['tweezers', 'pipette'], pills: [], source: 'Nakagaki et al. 2000, Nature' },
  tokyo: { kind: 'tokyo', level: 'level3', preset: 'tokyo', seed: 2, tools: ['pipette', 'projector'], pills: ['rail', 'mst', 'light', 'labels'], source: 'Tero et al. 2010, Science' },
  highways: { kind: 'highways', level: 'level4', preset: 'highways', seed: 1, tools: ['pipette', 'projector'], pills: ['rail', 'mst', 'gabriel', 'rng', 'light', 'labels'], source: 'Adamatzky et al. 2010 to 2013' },
  // Levels 5 to 9 run the D4 to D8 scenarios' multi-trial dishes (src/data/levels/lab-params.ts). The tool a
  // setup stop needs is on the tray (tablets, bridge and fuse, the environment controller).
  memory: { kind: 'memory', level: 'level5', preset: 'memory', seed: 1, tools: ['pipette'], pills: [], source: 'Reid et al. 2012, PNAS' },
  diet: { kind: 'diet', level: 'level6', preset: 'diet', seed: 2, tools: ['tablets', 'pipette'], pills: [], source: 'Dussutour et al. 2010, PNAS' },
  ignore: { kind: 'ignore', level: 'level7', preset: 'ignore', seed: 1, tools: ['bridge', 'scalpel', 'fuse', 'pipette', 'tweezers'], pills: [], source: 'Boisseau et al. 2016, Proc R Soc B' },
  anticipate: { kind: 'anticipate', level: 'level8', preset: 'anticipate', seed: 1, tools: ['env', 'pipette'], pills: [], source: 'Saigusa et al. 2008, PRL' },
  haste: { kind: 'haste', level: 'level9', preset: 'haste', seed: 1, tools: ['projector', 'pipette'], pills: ['light'], source: 'Latty and Beekman 2011, Proc R Soc B' },
};
const ORDER = ['first-contact', 'maze', 'tokyo', 'highways', 'memory', 'diet', 'ignore', 'anticipate', 'haste'];

export interface FlowState {
  phase: 'idle' | 'brief' | 'run' | 'results';
  expId: string | null;
  country: HighwayCountryId;
  rec: RunRecord | null;
}
export const flow = signal<FlowState>({ phase: 'idle', expId: null, country: 'uk', rec: null });
export const progress = signal<Progress>(loadProgress());

let current: LevelRun | null = null;
let currentMap: HighwayMap | null = null;
let unsubFrame: (() => void) | null = null;
let guideClock = 0;

function register(id: string, country?: HighwayCountryId): void {
  const s = SPECS[id]!;
  const level = levelById(s.level)!;
  registerExperiment({
    id, number: level.number, title: level.title, source: s.source,
    preset: s.preset, query: `seed=${s.seed}${s.kind === 'highways' ? `&country=${country ?? 'uk'}` : ''}`, tools: s.tools,
  });
}

function stopRun(): void {
  current?.dispose();
  current = null;
  unsubFrame?.();
  unsubFrame = null;
}

async function onStart(expId: string, look: Look): Promise<void> {
  stopRun();
  const spec = SPECS[expId];
  if (!spec) { flow.value = { ...flow.value, phase: 'idle', expId: null }; return; }
  const level = levelById(spec.level)!;
  currentMap = spec.kind === 'highways' ? await loadHighwayMap(flow.value.country) : null;
  const run = new LevelRun({ kind: spec.kind, level, look, map: currentMap, onDone: (rec) => done(expId, level, rec) });
  current = run;
  trayConfig.value = { pills: spec.pills, ...(spec.kind === 'maze' ? MAZE_TRAY : spec.kind === 'tokyo' ? TOKYO_TRAY : spec.kind === 'highways' ? HIGHWAY_TRAY : { verbs: {}, tips: {} }) };
  hud.speed.value = 'pause';
  hud.guidanceOverride.value = { phase: 'PREPARING', line: '실험용 접시를 준비하는 중입니다.' };
  await run.prepare();
  if (current !== run) return;
  flow.value = { ...flow.value, phase: 'brief', expId, rec: null };
  showBrief(expId, level, run);
  unsubFrame = onDishFrame((_l, dt) => {
    if (current !== run) return;
    run.frame(dt);
    guideClock += dt;
    if (guideClock >= 0.25 && run.phase !== 'setup') { guideClock = 0; hud.guidanceOverride.value = run.guidance(() => void run.finish()); }
  });
  hud.guidanceOverride.value = { phase: 'BRIEFING', line: `Read the brief for ${level.title}, then begin.` };
}

function showBrief(expId: string, level: LevelDef, run: LevelRun): void {
  resultsSlot.value = (
    <BriefView level={level} kind={SPECS[expId]!.kind} country={flow.value.country} map={currentMap}
      onCountry={(c) => void pickCountry(c)}
      onChoice={(id) => { run.choice = id; }}
      onBegin={() => { resultsSlot.value = null; flow.value = { ...flow.value, phase: 'run' }; run.begin(); hud.guidanceOverride.value = run.guidance(() => void run.finish()); }}
      onBack={() => goToMenu('experiments')} />
  );
}

async function pickCountry(c: HighwayCountryId): Promise<void> {
  if (c === flow.value.country) return;
  flow.value = { ...flow.value, country: c };
  register('highways', c);
  await startExperiment('highways');
}

function done(expId: string, level: LevelDef, rec: RunRecord): void {
  const p = recordRun(progress.value, level.id, rec.medal, level.unlocks, expId === 'highways' ? { country: flow.value.country } : {});
  progress.value = p;
  saveProgress(p);
  flow.value = { ...flow.value, phase: 'results', rec };
  const next = ORDER[ORDER.indexOf(expId) + 1];
  const data = buildPlate(level, rec, currentMap);
  hud.guidanceOverride.value = { phase: rec.medal ? 'RESULTS' : '아직 아님', line: rec.medal ? `${level.medals[rec.medal].label}. The plate is open on the bench.` : '플레이트가 실험대에 펼쳐져 있습니다. 다시 실행해 보세요.' };
  resultsSlot.value = (
    <ResultsView data={data} level={level} medal={rec.medal} reaction={reactionFor(rec.medal, level.id, rec.metrics)}
      next={next && rec.medal ? () => void startExperiment(next) : null}
      again={() => void restart(expId)}
      back={() => goToMenu('experiments')} />
  );
}

async function restart(expId: string): Promise<void> {
  // A fresh dish: force a reload by bumping the query.
  const s = SPECS[expId]!;
  register(expId, flow.value.country);
  const level = levelById(s.level)!;
  registerExperiment({ id: expId, number: level.number, title: level.title, source: s.source, preset: s.preset, query: `seed=${s.seed}&run=${Date.now() % 100000}${s.kind === 'highways' ? `&country=${flow.value.country}` : ''}`, tools: s.tools });
  await startExperiment(expId);
}

/** Debug and playthrough hooks (tools/qa/playthrough.mjs). */
export interface LevelDebug {
  flow: () => { phase: FlowState['phase']; expId: string | null; country: string; medal: string | null; pass: boolean | null; metrics: Record<string, unknown> | null; levelPhase: string | null; waitingFood: boolean; earlyFood: boolean; watered: boolean; waitingTool: string | null; step: number | null };
  screenOf: (x: number, y: number) => { x: number; y: number } | null;
  sclerotium: () => { x: number; y: number } | null;
  exits: () => { x: number; y: number }[];
}

declare global { interface Window { __LEVEL__?: LevelDebug } }

export function installExperiments(): void {
  for (const id of ORDER) register(id, 'uk');
  const last = progress.value.levels.level4?.country;
  if (last && (HIGHWAY_COUNTRIES as readonly string[]).includes(last)) { flow.value = { ...flow.value, country: last as HighwayCountryId }; register('highways', flow.value.country); }
  onExperimentStart((id, look) => { void onStart(id, look); });
  // Leaving the run (the notebook, the sandbox, another mode) ends the level.
  mode.subscribe((m) => {
    if (m !== 'experiment' && current) { stopRun(); flow.value = { ...flow.value, phase: 'idle' }; }
    if (m !== 'experiment' && trayConfig.value !== NO_TRAY_CONFIG) trayConfig.value = NO_TRAY_CONFIG;
  });
  window.__LEVEL__ = {
    flow: () => {
      const f = flow.value;
      return {
        phase: f.phase, expId: f.expId ?? currentExperimentId(), country: f.country, medal: f.rec?.medal ?? null, pass: f.rec ? f.rec.pass : null,
        metrics: f.rec ? (f.rec.metrics as Record<string, unknown>) : null, levelPhase: current?.phase ?? null,
        waitingFood: current?.waitingFood ?? false, earlyFood: current?.earlyFood ?? false, watered: current?.watered ?? false,
        waitingTool: current?.waitingHold?.tool ?? null, step: getLook()?.sim.stepIndex ?? null,
      };
    },
    screenOf: (x, y) => { const l = getLook(); const c = document.querySelector('canvas'); return l && c ? dishToScreen(l, c, { x, y }) : null; },
    sclerotium: () => {
      const l = getLook(); if (!l) return null;
      const c = l.sim.tracker.colonies[0]; const lw = l.sim.size / 8;
      return c ? { x: (c.cx + 0.5) / lw, y: (c.cy + 0.5) / lw } : null;
    },
    exits: () => MAZE.foodBlocks.map((b) => ({ x: b.center[0], y: b.center[1] })),
  };
}
