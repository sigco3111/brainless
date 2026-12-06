// The app shell (PLAN M4 task 1): owns the live dish (one look build at a time on the shared canvas),
// switches modes, drives the HUD state from the sim clock, and routes pointer and key input to the
// tools. Public hooks for the level flow are re-exported from src/app/index.ts.
import { effect, signal } from '@preact/signals';
import { audioContext } from '../audio/engine.ts';
import type { Look } from './tools.ts';
import { TOOL_SPEC, ToolApplier, placementProblem, screenToDish, type DishPoint } from './tools.ts';
import { ALL_TOOLS, LINE_TOOLS, PANEL_TOOLS, SANDBOX_TOOLS, hud, loading, menuPage, mode, prefersReducedMotion, renderScaleOf, resultsSlot, settings, updateSettings, type Guidance, type Mode, type PillId, type PulseSchedule, type ToolId, type ViewId } from './state.ts';
import { AchievedMeter, SPEEDS, adaptStepCap, ceilingFrom, simRateFor, type SpeedId } from './speed.ts';
import { mazeWall, organismSense, petriLid, sfx, shot } from './sfx.ts';
import { TOOL_ACTIONS, keys, keysVersion, type GameAction } from './keys.ts';
import { keyLabel } from '../core/input/index.ts';
import { needsBenchmark, runBenchmark, tierForMs } from './quality.ts';
import type { AttackKind } from './stress.ts';
import { ColonyState } from '../sim/physarum/colonies/tracker.ts';
import { BLOB_DEFAULT_SPEED } from '../data/blob.ts';
import { frameOrTimeout } from '../render/async-pipelines.ts';

// ---------- experiments registry (the level flow registers real levels over these) ----------
export interface ExperimentDef {
  id: string;
  number: number;
  title: string;
  /** Short citation for the notebook index. */
  source: string;
  /** Look preset that builds the dish (src/render/presets.ts). Without one the entry is listed but closed. */
  preset?: string;
  /** Extra look query (e.g. "seed=2"). */
  query?: string;
  /** Tools on the tray for this level (default all). */
  tools?: readonly ToolId[];
}

const experiments = new Map<string, ExperimentDef>();
/** Adds or replaces an experiment in the notebook index. */
export function registerExperiment(def: ExperimentDef): void { experiments.set(def.id, def); }
export function listExperiments(): ExperimentDef[] { return [...experiments.values()].sort((a, b) => a.number - b.number); }

for (const d of [
  { id: 'first-contact', number: 1, title: '첫 만남', source: 'Physarum 먹이 탐색 생물학' },
  { id: 'maze', number: 2, title: '미로', source: 'Nakagaki, Yamada and Toth 2000, Nature', preset: 'maze', query: 'seed=1', tools: ['tweezers'] },
  { id: 'tokyo', number: 3, title: 'Tokyo', source: 'Tero et al. 2010, Science', preset: 'tokyo', query: 'seed=2', tools: ['projector', 'scalpel'] },
  { id: 'highways', number: 4, title: 'Highways', source: 'Adamatzky and colleagues, motorway bioevaluation' },
  { id: 'memory', number: 5, title: '뇌 없는 기억', source: 'Reid et al. 2012, PNAS' },
  { id: 'diet', number: 6, title: '균형 잡힌 식단', source: 'Dussutour et al. 2010, PNAS' },
  { id: 'ignore', number: 7, title: '무시하는 법 배우기', source: 'Boisseau, Vogel and Dussutour 2016' },
  { id: 'anticipate', number: 8, title: '올 줄 알았다', source: 'Saigusa et al. 2008, Phys. Rev. Lett.' },
  { id: 'haste', number: 9, title: '서두르면 망친다', source: 'Latty and Beekman 2011' },
] satisfies ExperimentDef[]) registerExperiment(d);

// ---------- the live dish ----------
let canvas: HTMLCanvasElement | null = null;
let look: Look | null = null;
let applier: ToolApplier | null = null;
let currentDish = '';
let currentExperiment: string | null = null;
const startCbs: ((levelId: string, look: Look) => void)[] = [];
const frameCbs = new Set<(look: Look, dt: number) => void>();

/** The level flow hears every experiment start (after its dish is ready). */
export function onExperimentStart(cb: (levelId: string, look: Look) => void): () => void {
  startCbs.push(cb);
  return () => { const i = startCbs.indexOf(cb); if (i >= 0) startCbs.splice(i, 1); };
}
/** Per-frame hook (HUD labels, level scripts). Returns an unsubscribe. */
export function onDishFrame(cb: (look: Look, dt: number) => void): () => void { frameCbs.add(cb); return () => frameCbs.delete(cb); }
export function getLook(): Look | null { return look; }
export function getCanvas(): HTMLCanvasElement | null { return canvas; }
export function currentExperimentId(): string | null { return currentExperiment; }

/** URL params the app forwards to every dish (QA sizes, seeds). */
const FORWARD = ['w', 'h', 'cap', 'size', 'asyncpipe', 'cwd'];
function dishQuery(q: string): string {
  const out = new URLSearchParams(q);
  const page = new URLSearchParams(location.search);
  for (const k of FORWARD) if (page.has(k) && !out.has(k)) out.set(k, page.get(k)!);
  out.set('results', '0');
  // M8 S2: every dish opens on the desk; the run mode then eases the camera down into it.
  out.set('view', 'bench');
  return out.toString();
}

const STAGE_TEXT: Record<string, string> = {
  fonts: '노트 펼치는 중',
  gpu: '그래픽 카드 깨우는 중',
  sim: '한천 붓는 중',
  scene: '접시 준비 중',
  assets: '실험대 배치 중',
  warm: '배양체 키우는 중',
  compile: '셰이더 준비 중',
  shaders: '셰이더 준비 중',
  bench: '그래픽 카드 측정 중',
  ready: 'Ready',
};
export const stageText = (k: string): string => STAGE_TEXT[k] ?? k;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Replaces the dish behind the UI with a new look build, with the loading screen over the swap. */
async function loadDish(query: string, title: string): Promise<Look | null> {
  if (!canvas) throw new Error('app shell not booted');
  const q = dishQuery(query);
  if (look && currentDish === q) return look;
  loading.value = { visible: true, frac: 0, stage: 'gpu', title, error: null };
  await sleep(260); // let the loading card ease in before the old dish goes
  const old = look;
  look = null; applier = null; currentDish = '';
  hud.micro.value = 'off';
  old?.dispose();
  try {
    const { startLook } = await import('../render/look.ts');
    const l = await startLook(canvas, null, {
      query: q,
      // The camera waits on the bench while the card is up, then eases into the dish (reveal), so the
      // last compile pass draws that framing behind the card.
      settleView: 'bench',
      // Progress only moves forward (a stage that discovers more work never pulls the bar back).
      onProgress: (stage, frac) => { loading.value = { ...loading.value, stage, frac: Math.max(loading.value.frac, frac) }; },
    });
    l.keysEnabled = false; // the app owns the keyboard
    applyDisplaySettings(l);
    l.onFrame = (dt) => tick(l, dt);
    look = l; applier = new ToolApplier(l); currentDish = q;
    l.microscope.onChange = (s) => {
      hud.micro.value = s;
      // Back on the dish: the camera follows the HUD's view again (it may have changed meanwhile).
      if (s === 'off') applyModeToLook();
    };
    // A fresh dish starts on the lab strain with the pulses off.
    hud.strain.value = 'default';
    hud.pulse.value = { ...hud.pulse.value, running: false };
    meter.reset();
    hud.tags.value = [];
    loadCeiling(l);
    applyModeToLook();
    applyOverlays();
    // First run (or ?bench=1): the 3 s quality benchmark, behind the loading screen.
    if (needsBenchmark(settings.value)) await benchmarkQuality(l, true);
    // The caller sets the mode and starts the level, then reveal() lifts the loading screen.
    loading.value = { ...loading.value, frac: 1, stage: 'ready' };
    holdCamera = true;
    return l;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(e);
    // No adapter (blocked driver, a VM): the same page as a browser without WebGPU.
    loading.value = { ...loading.value, visible: true, error: /WebGPU (is not available|adapter)/.test(msg) ? 'webgpu' : msg };
    return null;
  }
}

// ---------- modes ----------
/** Frame shift in Beat the Mold (negative moves the dish right). */
export const BEAT_VIEW_SHIFT = -0.19;
const RUN_MODES: ReadonlySet<Mode> = new Set(['experiment', 'sandbox', 'beat', 'mapgrow', 'blob']);
export const isRunMode = (m: Mode): boolean => RUN_MODES.has(m);

/**
 * M8 S2: lifts the loading screen over a freshly loaded dish and starts the camera's ease from the desk
 * into it. The mode is already set and the level started (that first frame can be a long one), so the
 * move starts on a settled frame instead of being eaten by the hitch.
 */
let holdCamera = false;
async function reveal(): Promise<void> {
  if (!holdCamera && !loading.value.visible) return; // the dish was reused: nothing to lift
  for (let i = 0; i < 2; i++) await frameOrTimeout(); // S10: a hidden page gets no frames
  loading.value = { ...loading.value, visible: false };
  holdCamera = false;
  applyModeToLook();
  petriLid();
}

function applyModeToLook(): void {
  if (!look) return;
  const m = mode.value;
  const run = isRunMode(m);
  // Leaving a run (menu, results) closes the microscope at once; while it is open it owns the camera.
  if (!run && hud.micro.value !== 'off') { if (look.microscope.active) look.microscope.exit({ instant: true }); hud.micro.value = 'off'; }
  if (run && look.microscope.active) { applySpeed(); return; }
  // Beat the Mold: the dish sits right of the player's notebook map.
  look.world.viewShift = m === 'menu' ? 0.2 : m === 'beat' ? BEAT_VIEW_SHIFT : run ? 0 : 0.12;
  if (!run || holdCamera) { look.world.setView('bench'); look.world.setLightBox(false); }
  else { look.world.setView(hud.view.value); look.world.setLightBox(hud.lightBox.value); }
  // Reduce motion: cut straight to the new framing instead of the eased camera move.
  if (prefersReducedMotion()) look.world.snapCamera();
  applySpeed();
}

function applySpeed(): void {
  if (!look) return;
  const run = isRunMode(mode.value);
  // Behind the menus the dish keeps growing at 1x (one sim hour per real minute) whatever the run clock
  // was set to: at 10x a menu left open for 20 minutes ran the culture through 200 sim hours, far past its
  // oats, and it withered on the title screen (O5). At 1x it is still foraging and growing after 20 minutes.
  const id: SpeedId = run ? hud.speed.value : '1x';
  look.paused = id === 'pause';
  look.simRate = simRateFor(id);
}

export async function boot(c: HTMLCanvasElement): Promise<void> {
  canvas = c;
  installInput();
  effect(() => { void mode.value; void hud.speed.value; void hud.view.value; void hud.lightBox.value; applyModeToLook(); });
  effect(() => { void hud.overlays.value; applyOverlays(); });
  effect(() => { void settings.value; if (look) applyDisplaySettings(look); });
  effect(() => { document.documentElement.classList.toggle('bl-reduce-motion', prefersReducedMotion()); });
  installResume();
  // Microscope armed: the HUD draws an objective reticle in place of the pointer.
  effect(() => { if (canvas) canvas.style.cursor = hud.micro.value === 'pick' ? 'none' : ''; });
  if (!(await webgpuUsable())) {
    loading.value = { ...loading.value, visible: true, error: 'webgpu' };
    return;
  }
  const l = await loadDish('preset=growth&seed=3&view=bench&warm=1600', '실험실 준비 중');
  if (l) { await enterGate(); menuPage.value = 'home'; mode.value = 'menu'; await reveal(); }
}

/**
 * 1.0.1: browsers keep a page silent until the first click, so the first loading screen ends on an
 * "Enter the lab" button: that click starts the music and the welcome line with the menu instead of
 * half a minute later (the blind critic heard 28 s of silence). Skipped when sound already runs, and for
 * automated QA (webdriver) unless the page is being filmed (?film=1), where the film tool clicks it.
 */
export const entryGate = signal(false);
async function enterGate(): Promise<void> {
  const automated = navigator.webdriver && !new URLSearchParams(location.search).has('film');
  if (automated || audioContext()) return;
  entryGate.value = true;
  await new Promise<void>((done) => {
    const go = (): void => { window.removeEventListener('pointerdown', go); window.removeEventListener('keydown', go); done(); };
    window.addEventListener('pointerdown', go);
    window.addEventListener('keydown', go);
  });
  entryGate.value = false;
}

/** Main menu over the current dish (no reload). */
export function goToMenu(page: 'home' | 'experiments' | 'settings' | 'credits' = 'home'): void {
  hud.tool.value = null;
  hud.guidanceOverride.value = null;
  resultsSlot.value = null;
  menuPage.value = page;
  mode.value = 'menu';
}

/** Sandbox: the growth dish with every tool. Reuses the menu's dish when it is the growth preset. */
export async function startSandbox(): Promise<void> {
  const l = currentDish.includes('preset=growth') ? look : await loadDish('preset=growth&seed=3&view=macro&warm=600', '새 접시 준비 중');
  if (!l) return;
  currentExperiment = null;
  hud.toolsAllowed.value = ALL_TOOLS;
  hud.guidanceOverride.value = null;
  hud.view.value = 'macro'; hud.lightBox.value = false;
  hud.speed.value = '10x';
  mode.value = 'sandbox';
  if (loading.value.visible) await reveal();
}

/** Starts a registered experiment by id. Resolves false if it has no dish yet. */
export async function startExperiment(levelId: string): Promise<boolean> {
  const def = experiments.get(levelId);
  if (!def?.preset) return false;
  const l = await loadDish(`preset=${def.preset}&view=macro${def.query ? `&${def.query}` : ''}`, `Experiment ${def.number}: ${def.title}`);
  if (!l) return false;
  currentExperiment = def.id;
  hud.toolsAllowed.value = def.tools ?? ALL_TOOLS.filter((t) => !SANDBOX_TOOLS.has(t));
  hud.tool.value = null;
  hud.guidanceOverride.value = null;
  hud.view.value = 'macro'; hud.lightBox.value = false;
  hud.speed.value = '10x';
  mode.value = 'experiment';
  for (const cb of startCbs) cb(def.id, l);
  await reveal();
  return true;
}

/** Beat the Mold's old notebook stub (kept for the QA hooks; Beat now has its own layer). */
export function openStub(m: 'beat'): void { mode.value = m; }

/** The Blob's tray (DESIGN 4): oats, water and light. */
export const BLOB_TOOLS: readonly ToolId[] = ['tweezers', 'pipette', 'projector'];

/**
 * The Blob (PLAN M7, src/modes/blob): its one dish (the 'blob' preset), in the 'blob' run mode. The mode
 * restores the saved organism into this dish before it steps. `fresh` rebuilds the dish even when it is
 * already loaded (an import or a new Blob).
 */
export async function startBlobDish(fresh = false): Promise<Look | null> {
  if (fresh) currentDish = '';
  const l = await loadDish('preset=blob&view=macro&seed=1', '블롭');
  if (!l) return null;
  currentExperiment = null;
  hud.toolsAllowed.value = BLOB_TOOLS;
  hud.tool.value = null;
  hud.guidanceOverride.value = null;
  resultsSlot.value = null;
  hud.view.value = 'macro'; hud.lightBox.value = false;
  hud.speed.value = BLOB_DEFAULT_SPEED;
  mode.value = 'blob';
  await reveal();
  return l;
}

/** Redraws player light on the agar from a lit raster (w x w over the dish), after a restore. */
export function paintLightVisual(lit: Uint8Array, w: number): void { applier?.light.paintGrid(lit, w); }

/** Map Lab tools: light (to close a pass), salt and the scalpel for the stress test, tweezers for extra towns. */
export const MAPLAB_TOOLS: readonly ToolId[] = ['tweezers', 'projector', 'salt', 'scalpel'];

/**
 * Map Lab (PLAN M6, src/modes/maplab): a fresh dish for the region token (src/maplab/regions.ts) with the
 * Level 4 settings, in the 'mapgrow' run mode. Real roads and town names start on.
 */
export async function startMapLabDish(token: string, title: string): Promise<Look | null> {
  const l = await loadDish(`preset=maplab&view=macro&seed=2&region=${encodeURIComponent(token)}`, `Map Lab: ${title}`);
  if (!l) return null;
  currentExperiment = null;
  hud.toolsAllowed.value = MAPLAB_TOOLS;
  hud.tool.value = null;
  hud.guidanceOverride.value = null;
  resultsSlot.value = null;
  hud.view.value = 'macro'; hud.lightBox.value = false;
  hud.speed.value = '100x';
  hud.overlays.value = { ...hud.overlays.value, rail: true, labels: true };
  mode.value = 'mapgrow';
  await reveal();
  return l;
}

/**
 * Beat the Mold (D-018, src/modes/beat): a fresh Tokyo dish (the Tokyo experiment's scenario) in the
 * 'beat' run mode, no tools on the tray. `run` makes each attempt a new dish. With a Map Lab region token
 * (M8) the dish is that region's Map Lab dish instead. Resolves the look or null.
 */
export async function startBeatDish(run: number, region: string | null = null): Promise<Look | null> {
  const l = await loadDish(region
    ? `preset=maplab&view=macro&seed=2&region=${encodeURIComponent(region)}&beat=${run}`
    : `preset=tokyo&view=macro&seed=2&beat=${run}`, '점균을 이겨라');
  if (!l) return null;
  currentExperiment = null;
  hud.toolsAllowed.value = [];
  hud.tool.value = null;
  hud.guidanceOverride.value = null;
  resultsSlot.value = null;
  hud.view.value = 'macro'; hud.lightBox.value = false;
  hud.speed.value = '10x';
  mode.value = 'beat';
  await reveal();
  return l;
}

// ---------- HUD controls ----------
export function setSpeed(id: SpeedId): void { hud.speed.value = id; }
export function setView(v: ViewId): void {
  if (hud.micro.value !== 'off') exitMicroscope();
  hud.view.value = v;
}

// ---------- M7 microscope (render/microscope-control.ts) ----------
/** Microscope chip and key 3: arm it (the next click on a tube dives in), or leave it. */
export function toggleMicroscope(): void {
  if (hud.micro.value === 'off') armMicroscope(); else exitMicroscope();
}
/** Arms the microscope: tools go down, the next click on a tube puts it under the objective. */
export function armMicroscope(): void {
  if (!look || !isRunMode(mode.value) || hud.micro.value !== 'off') return;
  hud.tool.value = null;
  if (hud.view.value === 'bench') hud.view.value = 'macro';
  hud.micro.value = 'pick';
  void look.microscope.preparePick().catch(() => {});
}
/** Leaves the microscope (or disarms it), easing back to the dish. */
export function exitMicroscope(instant = false): void {
  const m = hud.micro.value;
  if (m === 'off') return;
  if (m === 'pick' || !look?.microscope.active) { hud.micro.value = 'off'; return; }
  look.microscope.exit({ instant });
}
/** True when the pointer is over a tube (the HUD's objective reticle). */
export function microHover(clientX: number, clientY: number): boolean {
  if (!look || !canvas) return false;
  const p = screenToDish(look, canvas, clientX, clientY);
  return !!p && look.microscope.isTube(p.x, p.y);
}
async function enterMicroscopeAt(p: DishPoint): Promise<void> {
  if (!look) return;
  const ok = await look.microscope.enter(p.x, p.y, { reduceMotion: settings.value.reduceMotion });
  if (!ok) showToast('맨 한천입니다. 노란 관을 클릭해 안을 들여다보세요.');
}
export function toggleLightBox(): void { hud.lightBox.value = !hud.lightBox.value; shot('lightbox-click', 'toggle'); }
export function selectTool(t: ToolId | null): void {
  if (t && !hud.toolsAllowed.value.includes(t)) return;
  if (hud.micro.value === 'pick') hud.micro.value = 'off';
  else if (hud.micro.value !== 'off') return;
  hud.tool.value = hud.tool.value === t ? null : t;
}
export function setOverlay(p: PillId, on: boolean): void { hud.overlays.value = { ...hud.overlays.value, [p]: on }; }

function applyOverlays(): void {
  if (!look) return;
  const o = hud.overlays.value;
  // Map levels (Tokyo, Highways) carry a real network and named places.
  const tokyo = look.level === 'tokyo' || look.level === 'highways';
  hud.pillsAvailable.value = new Set<PillId>(['mst', 'gabriel', 'rng', 'delaunay', 'light', ...(tokyo ? (['rail', 'labels'] as const) : [])]);
  for (const n of ['rail', 'mst', 'gabriel', 'rng', 'delaunay'] as const) {
    if (n === 'rail' && !tokyo) continue;
    if (o[n] || look.overlay.has(n)) look.setOverlay(n, o[n]);
  }
  applier?.light.setVisible(o.light);
}

// ---------- per-frame: clock, achieved speed, step cap, guidance ----------
const meter = new AchievedMeter(1);
let realT = 0; let uiClock = 0; let capClock = 0; let capFrames = 0; let guideClock = 0;
/** Seconds the clock has run short of the ask in a row, and the best it reached meanwhile (T8). */
let shortFor = 0; let shortBest = 0; let speedSince = 0; let lastSpeed: SpeedId = 'pause';

// The measured ceiling per dish build (preset and field size), remembered so the chips are honest next time.
const CEILING_STORE = 'brainless.speedCeiling.v1';
function readCeilings(): Record<string, number> { try { return JSON.parse(localStorage.getItem(CEILING_STORE) ?? '{}') as Record<string, number>; } catch { return {}; } }
const dishKey = (l: Look): string => `${l.presetName}:${l.sim.size}`;
function loadCeiling(l: Look): void { const v = readCeilings()[dishKey(l)]; hud.speedCeiling.value = typeof v === 'number' && v > 0 ? v : null; }
function storeCeiling(l: Look, x: number | null): void {
  hud.speedCeiling.value = x;
  try { const all = readCeilings(); if (x === null) delete all[dishKey(l)]; else all[dishKey(l)] = Math.round(x * 10) / 10; localStorage.setItem(CEILING_STORE, JSON.stringify(all)); } catch { /* storage off */ }
}

function learnCeiling(l: Look, dt: number): void {
  const id = hud.speed.value;
  if (id !== lastSpeed) { lastSpeed = id; speedSince = 0; shortFor = 0; shortBest = 0; }
  speedSince += dt;
  const asked = SPEEDS.find((q) => q.id === id)?.x ?? 0;
  // Skip the first seconds after a change (the meter's window still holds the old speed) and anything
  // while the microscope, a menu or a level setup stop holds the clock.
  if (l.paused || asked <= 0 || speedSince < 2 || hud.micro.value !== 'off' || !isRunMode(mode.value)) { shortFor = 0; shortBest = 0; return; }
  const x = meter.x;
  const c = ceilingFrom(asked, x);
  const old = hud.speedCeiling.value;
  if (c === null) {
    // It met the ask: a stored ceiling under this speed was stale (a busier GPU at the time).
    if (old !== null && x > old * 1.1) storeCeiling(l, x >= 900 ? null : Math.max(old, x));
    shortFor = 0; shortBest = 0; return;
  }
  shortFor += dt; shortBest = Math.max(shortBest, c);
  // Three seconds short in a row: a real ceiling, not a stall. Rises at once, falls slowly.
  if (shortFor >= 3) { storeCeiling(l, old === null || shortBest > old ? shortBest : old * 0.8 + shortBest * 0.2); shortFor = 0; shortBest = 0; }
}

function tick(l: Look, dt: number): void {
  realT += dt;
  meter.push(realT, l.sim.simSeconds);
  capClock += dt; capFrames++;
  if (capClock >= 1) {
    const st = l.capStats;
    // With GPU timestamps the look budgets steps itself (budgetSpf); the frame-rate controller is the fallback.
    if (l.budgetSpf > 0) l.maxSpf = l.budgetSpf;
    else l.maxSpf = adaptStepCap(l.maxSpf, capFrames / capClock, st.frames ? st.clipped / st.frames : 0);
    st.frames = 0; st.clipped = 0; capClock = 0; capFrames = 0;
  }
  learnCeiling(l, dt);
  applier?.frame();
  uiClock += dt;
  if (uiClock >= 0.1) {
    uiClock = 0;
    hud.simSeconds.value = l.sim.simSeconds;
    hud.achievedX.value = l.paused ? 0 : meter.x;
  }
  guideClock += dt;
  if (guideClock >= 0.5) { guideClock = 0; hud.autoGuidance.value = readPhase(l); }
  orgClock += dt;
  if (orgClock >= 0.25) { senseOrganism(l, orgClock); orgClock = 0; }
  for (const cb of frameCbs) cb(l, dt);
}

// ---------- M8 S7: organism sonification feed ----------
let orgClock = 0; let orgAlive = -1; let orgSim = 0; let orgGrowth = 0;
function senseOrganism(l: Look, dt: number): void {
  const alive = l.sim.aliveTotal; const cap = Math.max(1, l.sim.agents.capacity);
  const simDt = l.sim.simSeconds - orgSim; orgSim = l.sim.simSeconds;
  const g = orgAlive > 0 && dt > 0 ? (alive - orgAlive) / Math.max(1, orgAlive) / dt : 0;
  orgAlive = alive;
  orgGrowth = orgGrowth * 0.7 + g * 0.3;
  const m = mode.value;
  const micro = hud.micro.value === 'on';
  const closeness = !isRunMode(m) ? (m === 'menu' ? 0.35 : 0.2) : micro ? 1.3 : hud.view.value === 'macro' ? 1 : 0.6;
  organismSense({ density: Math.min(1, alive / cap), growth: orgGrowth, rate: l.paused ? 0 : Math.max(0, simDt / dt), simSeconds: l.sim.simSeconds, closeness });
}

let lastPhase = '';
let lastGuide: Guidance | null = null;

/**
 * What the dish is doing now, from the organism the player sees (T7): which oats it is feeding on at
 * the moment (their nutrient falling over the last sim half hour), which are eaten out, and whether
 * its mass is growing or pulling back. The old reader counted every oat ever bitten, so it claimed
 * "7 of 11 oats" while the network shrank to a fragment.
 */
interface PhaseTrack { look: Look | null; samples: { t: number; alive: number; rem: Map<number, number> }[]; peak: number }
const track: PhaseTrack = { look: null, samples: [], peak: 0 };
const FEED_WINDOW_S = 1800;

export function readPhase(l: Look): Guidance {
  const c = l.sim.tracker.colonies[0];
  const foods = l.sim.food;
  const t = l.sim.simSeconds;
  if (track.look !== l || (track.samples.length && t < track.samples[track.samples.length - 1]!.t)) { track.look = l; track.samples = []; track.peak = 0; }
  const rem = new Map<number, number>();
  for (const f of foods) rem.set(f.id, f.P + f.C);
  const last = track.samples[track.samples.length - 1];
  if (!last || t - last.t >= 60) track.samples.push({ t, alive: l.sim.aliveTotal, rem });
  while (track.samples.length > 2 && t - track.samples[1]!.t >= FEED_WINDOW_S) track.samples.shift();
  const old = track.samples[0]!;
  track.peak = Math.max(track.peak * 0.999, l.sim.aliveTotal);
  const span = t - old.t;
  // Feeding: nutrient fell over the window. Eaten out: under 5% left. Untouched: still full.
  const eatenOut = foods.filter((f) => f.P + f.C <= (f.P0 + f.C0) * 0.05).length;
  const bitten = foods.filter((f) => f.P + f.C < (f.P0 + f.C0) * 0.98).length;
  // Until there is a few sim minutes of history (a fresh dish, a dish just opened), bitten and not eaten out stands in.
  const feeding = span >= 300
    ? foods.filter((f) => (old.rem.get(f.id) ?? f.P0 + f.C0) - (f.P + f.C) > (f.P0 + f.C0) * 0.002 && f.P + f.C > (f.P0 + f.C0) * 0.05).length
    : bitten - foods.filter((f) => f.P + f.C <= (f.P0 + f.C0) * 0.05 && f.P + f.C < (f.P0 + f.C0) * 0.98).length;
  const left = foods.length - eatenOut;
  const shrinking = span >= 600 && l.sim.aliveTotal < old.alive * 0.85 && l.sim.aliveTotal < track.peak * 0.8;
  const mstAction = { label: '최단 네트워크 표시 (MST)', run: () => setOverlay('mst', !hud.overlays.value.mst) };
  const oatAction = { label: '귀리 떨어뜨리기', run: () => selectTool('tweezers') };
  const of = (n: number) => `${n} of ${foods.length} ${foods.length === 1 ? 'oat' : 'oats'}`;
  let g: Guidance;
  if (!c) g = { phase: '자리 잡는 중', line: '배양체가 한천 위에 놓였습니다. 퍼지기 시작하려면 잠시 걸립니다.', action: { label: '라이트 박스 보기', run: () => toggleLightBox() } };
  else if (l.sim.aliveTotal === 0) g = { phase: '빈 접시', line: '이 한천에는 살아 있는 것이 없습니다.', action: { label: '노트로 돌아가기', run: () => goToMenu() } };
  else if (c.state === ColonyState.SCLEROTIUM) g = { phase: 'SCLEROTIUM', line: '휴면 껍질로 말랐습니다. 물을 주면 한 시간 안에 깨어납니다.', action: { label: '피펫 집기', run: () => selectTool('pipette') } };
  else if (c.state === ColonyState.DRYING) g = { phase: '마르는 중', line: '배고프고 건조해 굳기 시작했습니다. 지금 물을 주면 계속 움직입니다.', action: { label: '피펫 집기', run: () => selectTool('pipette') } };
  else if (c.state === ColonyState.REVIVING) g = { phase: 'REVIVING', line: '물이 닿았습니다. 껍질이 부드러워지며 움직이는 원형질체로 돌아옵니다.', action: { label: '매크로로 보기', run: () => setView('macro') } };
  else if (foods.length > 0 && left === 0) g = { phase: '먹이 소진', line: `It has eaten all ${foods.length === 1 ? 'the oat' : `${foods.length} oats`} bare and is thinning out, hunting for more. Fresh oats will draw it out again.`, action: oatAction };
  else if (shrinking) g = { phase: '물러나는 중', line: feeding > 0 ? `The network is shrinking. It still feeds on ${of(feeding)} and is letting tubes to the rest wither.` : `The network is shrinking: ${eatenOut > 0 ? `${eatenOut} eaten out, ` : ''}nothing new to feed on. Fresh oats near the front will turn it round.`, action: oatAction };
  else if (feeding === 0 && bitten === 0) g = { phase: 'FORAGING', line: '부채꼴 선단이 한천을 탐색하고 있습니다. 가까이 와야 먹이를 감지합니다.', action: oatAction };
  else if (feeding === 0) g = { phase: 'SEARCHING', line: `No oat is feeding it right now${eatenOut > 0 ? ` (${eatenOut} eaten out)` : ''}. The front is spreading out to look for more.`, action: oatAction };
  else if (feeding < left) g = { phase: '먹이 연결 중', line: `It is feeding on ${of(feeding)} now and thickening the tubes between them.`, action: mstAction };
  else g = { phase: 'NETWORK', line: `It feeds on every oat left (${left}). Tubes nobody uses are being pruned away.`, action: { label: '라이트 박스 열기', run: () => toggleLightBox() } };
  // Keep the same object while nothing changed so the card does not re-render.
  const key = `${g.phase}|${g.line}`;
  if (key === lastPhase && lastGuide) return lastGuide;
  lastPhase = key; lastGuide = g;
  return g;
}

// ---------- input: tools on the dish, keys ----------
export interface CutLine { a: { x: number; y: number }; b: { x: number; y: number } }
type FxListener = (kind: 'flash' | 'cut', x: number, y: number, cut?: CutLine | null) => void;
const fxListeners = new Set<FxListener>();
/** The HUD's effects layer listens here (click flashes, the scalpel line). */
export function onDishFx(cb: FxListener): () => void { fxListeners.add(cb); return () => fxListeners.delete(cb); }
const fx: FxListener = (k, x, y, c) => { for (const f of fxListeners) f(k, x, y, c); };

let toolHook: ((tool: ToolId, p: DishPoint) => boolean) | null = null;
/** Level scripts: handle a tool click on the dish (return true to skip the tool's default effect). */
export function setToolHook(fn: ((tool: ToolId, p: DishPoint) => boolean) | null): void { toolHook = fn; }

/** Key hint per tool (the HUD's tray labels); kept in step with the player's bindings (src/app/keys.ts). */
export const TOOL_KEY_OF: Record<ToolId, string> = { tweezers: 'Q', pipette: 'W', projector: 'E', salt: 'R', scalpel: 'T', tablets: 'Y', bridge: 'U', fuse: 'I', env: 'O', strain: 'P', dye: 'A' };
function syncToolHints(): void { void keysVersion.value; for (const t of TOOL_ACTIONS) TOOL_KEY_OF[t] = keyLabel(keys.primary(t)); }
syncToolHints();
keys.onChange(syncToolHints);
const TOOL_SET: ReadonlySet<string> = new Set(TOOL_ACTIONS);

// ---------- live stress test (M5 task 9): the panel hears every attack made with the tools ----------
const attackCbs = new Set<(kind: AttackKind, simSeconds: number) => void>();
/** The stress test panel listens here: scalpel cuts, salt crystals and light strokes on the dish. */
export function onAttack(cb: (kind: AttackKind, simSeconds: number) => void): () => void { attackCbs.add(cb); return () => attackCbs.delete(cb); }
function attack(kind: AttackKind): void { const t = look?.sim.simSeconds ?? 0; for (const cb of attackCbs) cb(kind, t); }

/** Toast when a dye drop missed the plasmodium (bare agar takes no dye: it is masked away). */
async function checkDyeLanding(l: Look, p: DishPoint): Promise<void> {
  const { grid, w } = await l.gelGrid();
  const r = Math.max(1, Math.round(0.008 * w));
  const cx = Math.floor(p.x * w); const cy = Math.floor(p.y * w);
  let cov = 0;
  for (let y = Math.max(0, cy - r); y <= Math.min(w - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) cov = Math.max(cov, grid[y * w + x] ?? 0);
  if (cov < 0.15) showToast('염료가 맨 한천에 스며들었습니다. 점균 위에 떨어뜨려야 흐르는 모습이 보입니다.');
}
/**
 * Pins a short label to the dish at (x, y) for `seconds` of real time (T3: each effect is named while
 * it is active). The same key replaces its label (a sugar cube keeps one label while it dissolves).
 */
export function tagDish(key: string, x: number, y: number, text: string, seconds = 6): void {
  const until = performance.now() + seconds * 1000;
  hud.tags.value = [...hud.tags.value.filter((t) => t.key !== key && t.until > performance.now()), { key, x, y, text, until }];
}
let toastTimer = 0;
export function showToast(text: string): void {
  hud.toast.value = text;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { hud.toast.value = null; }, 3200);
}

let pulseHook: ((s: PulseSchedule | null) => boolean) | null = null;
/** Level scripts: take the environment controller's schedule instead of the sim (return true when handled). */
export function setPulseHook(fn: ((s: PulseSchedule | null) => boolean) | null): void { pulseHook = fn; }

/** Environment controller: sends the schedule to the sim. False when the sim has no pulse hook yet. */
export function applyPulseSchedule(): boolean {
  const s = hud.pulse.value;
  if (pulseHook?.(s.running ? s : null)) { hud.toolUses.value++; return true; }
  return applier?.setPulseSchedule(s.running ? s : null) ?? false;
}
/** Stencil from the toy box: light over the bright parts, or oats on them. Returns the count laid. */
export function layStencil(lit: Uint8Array | null, w: number, oats: readonly { x: number; y: number }[]): number {
  const n = applier?.stencil(lit, w, oats) ?? 0;
  if (n > 0) { hud.toolUses.value++; if (lit) attack('light'); }
  return n;
}
/** Strain selector: switches the dish's strain. */
export function applyStrain(id: string): void {
  hud.strain.value = id;
  applier?.setStrain(id);
}

/** A modal card is up (the Blob's name card): the dish takes no pointer input and no game keys. Esc still works. */
let inputBlocked = false;
export function setInputBlocked(on: boolean): void { inputBlocked = on; }

function installInput(): void {
  let active: { tool: ToolId; last: DishPoint; start: DishPoint; sx: number; sy: number; id: number } | null = null;
  let lastPaint = 0;
  const onCanvas = (e: PointerEvent) => e.target === canvas;
  window.addEventListener('pointerdown', (e) => {
    if (inputBlocked) return;
    // Microscope armed: this click picks the tube (or says it missed); while it is open the dish takes no input.
    const micro = hud.micro.value;
    if (micro !== 'off' && look && canvas && onCanvas(e) && isRunMode(mode.value)) {
      e.stopImmediatePropagation();
      if (micro !== 'pick' || e.button !== 0) return;
      const p = screenToDish(look, canvas, e.clientX, e.clientY);
      fx('flash', e.clientX, e.clientY);
      if (!p) { showToast('접시 밖입니다. 노란 관을 클릭해 안을 들여다보세요.'); return; }
      sfx('tap');
      void enterMicroscopeAt(p);
      return;
    }
    const tool = hud.tool.value;
    if (!look || !applier || !canvas || !tool || PANEL_TOOLS.has(tool) || !isRunMode(mode.value) || !onCanvas(e) || e.button !== 0) return;
    e.stopPropagation(); // no pan while a tool is in hand
    const p = screenToDish(look, canvas, e.clientX, e.clientY);
    if (!p) { fx('flash', e.clientX, e.clientY); return; }
    // A level script may take the click instead (the maze's food blocks snap to the exits).
    if (toolHook?.(tool, p)) { hud.toolUses.value++; if (look.level === 'maze') mazeWall(); else sfx('drop'); fx('flash', e.clientX, e.clientY); return; }
    if (tool === 'tweezers' || tool === 'tablets') {
      const blockers = [...document.querySelectorAll('.bl-tray-felt, .bl-tray .bl-toolcard, .bl-toy-felt, .bl-toy-caption, .bl-guide, .bl-clock, .bl-topright > *')].map((el) => el.getBoundingClientRect());
      const why = placementProblem(look, canvas, p, TOOL_SPEC[tool].radius, blockers);
      if (why) { showToast(why); fx('flash', e.clientX, e.clientY); return; }
    }
    canvas.setPointerCapture(e.pointerId);
    active = { tool, last: p, start: p, sx: e.clientX, sy: e.clientY, id: e.pointerId };
    if (!LINE_TOOLS.has(tool)) {
      applier.tabletIndex = hud.tabletRatio.value;
      applier.begin(tool, p);
      if (tool === 'dye') { void checkDyeLanding(look, p).catch(() => {}); tagDish('dye', p.x, p.y, '식용 색소: 흐르는 모습 보기', 8); }
      else if (tool === 'salt') { attack('salt'); tagDish(`salt-${hud.toolUses.value}`, p.x, p.y, '소금: 소금물을 피한다', 5); }
      else if (tool === 'projector') { attack('light'); tagDish('light', p.x, p.y, '빛: 멀어진다', 6); }
      if ((tool === 'tweezers' || tool === 'tablets') && Object.entries(hud.overlays.value).some(([k, v]) => v && k !== 'light' && k !== 'rail' && k !== 'labels')) look.refreshProximity();
      if (tool === 'salt') shot('salt-sprinkle', 'paint');
      // Light gets the light box's switch click, not the pipette's wet drip (critic r02 spot check).
      else if (tool === 'projector') shot('lightbox-click', 'tap');
      else sfx(tool === 'tweezers' || tool === 'tablets' ? 'drop' : 'paint');
      hud.toolUses.value++;
    }
    fx('flash', e.clientX, e.clientY);
  }, { capture: true });
  window.addEventListener('pointermove', (e) => {
    if (!active || !look || !applier || !canvas || e.pointerId !== active.id) return;
    if (LINE_TOOLS.has(active.tool)) { fx('cut', e.clientX, e.clientY, { a: { x: active.sx, y: active.sy }, b: { x: e.clientX, y: e.clientY } }); return; }
    if (active.tool !== 'pipette' && active.tool !== 'projector') return;
    const p = screenToDish(look, canvas, e.clientX, e.clientY);
    if (!p) return;
    applier.stroke(active.tool, active.last, p);
    active.last = p;
    if (performance.now() - lastPaint > 120) { lastPaint = performance.now(); sfx('paint'); }
  }, { capture: true });
  const end = (e: PointerEvent) => {
    if (!active || e.pointerId !== active.id) return;
    if (LINE_TOOLS.has(active.tool) && look && applier && canvas) {
      const p = screenToDish(look, canvas, e.clientX, e.clientY);
      if (p) { applier.line(active.tool, active.start, p); if (active.tool === 'scalpel') attack('cut'); sfx(active.tool === 'scalpel' ? 'cut' : 'paint'); hud.toolUses.value++; fx('flash', e.clientX, e.clientY); }
      fx('cut', 0, 0, null);
    }
    active = null;
  };
  window.addEventListener('pointerup', end, { capture: true });
  window.addEventListener('pointercancel', end, { capture: true });

  let speedBeforePause: SpeedId = '10x';
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Typing in a field (the Blob's name) takes keys, but Esc still steps back (S9).
    if (e.target instanceof HTMLInputElement) { if (e.key !== 'Escape') return; e.target.blur(); }
    const m = mode.value;
    if (keyCapture && e.key !== 'Escape') return; // the settings page is listening for a new key
    if (e.key === 'Escape') {
      if (keyCapture) return;
      if (hud.micro.value !== 'off') { exitMicroscope(); sfx('page'); return; }
      if (isRunMode(m) && hud.tool.value) { hud.tool.value = null; return; }
      if (m === 'menu' && menuPage.value !== 'home') { menuPage.value = 'home'; sfx('page'); return; }
      if (m !== 'menu' && m !== 'boot') { goToMenu(); sfx('page'); }
      return;
    }
    if (!isRunMode(m) || keyCapture || inputBlocked) return;
    const a: GameAction | null = keys.actionFor(e.key);
    if (!a) return;
    if (a === 'viewBench') setView('bench');
    else if (a === 'viewMacro') setView('macro');
    else if (a === 'microscope') toggleMicroscope();
    else if (a === 'lightBox') toggleLightBox();
    else if (a === 'pause') {
      e.preventDefault();
      if (hud.speed.value === 'pause') setSpeed(speedBeforePause);
      else { speedBeforePause = hud.speed.value; setSpeed('pause'); }
    } else if (TOOL_SET.has(a)) selectTool(a as ToolId);
    else return;
    sfx('tick');
  });
}

// ---------- M8 settings: display, quality benchmark, key capture ----------
/** Render scale, frame cap and overlay palette from the settings, on the live dish. */
function applyDisplaySettings(l: Look): void {
  const s = settings.value;
  l.setRenderScale(renderScaleOf(s));
  l.minFrameMs = s.frameCap > 0 ? 1000 / s.frameCap : 0;
  l.setOverlayPalette(s.colorblind ? 'colorblind' : 'default');
}

export const benchState = { running: false };
/**
 * The 3 s quality benchmark (STUDIO_PIPELINE 6.4) on the live dish: times whole frames (sim, gel,
 * scene, post, awaited on the GPU) at the High scale and picks Low, Medium, High or Ultra. During
 * loading it reports into the loading screen; from the settings page it runs over the menu.
 */
export async function benchmarkQuality(l: Look | null = look, inLoading = false): Promise<number | null> {
  if (!l || benchState.running) return null;
  benchState.running = true;
  try {
    const ms = await runBenchmark(l, 3, (f) => { if (inLoading) loading.value = { ...loading.value, stage: 'bench', frac: 0.97 + 0.025 * f }; });
    if (ms !== null) updateSettings({ benchMs: ms, quality: tierForMs(ms), qualitySource: 'auto' });
    return ms;
  } finally {
    benchState.running = false;
    applyDisplaySettings(l);
  }
}

/** True when WebGPU can run here (?nogpu=1 forces the unavailable page for QA). */
async function webgpuUsable(): Promise<boolean> {
  if (new URLSearchParams(location.search).get('nogpu') === '1') return false;
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!gpu) return false;
  try { return !!(await gpu.requestAdapter({ powerPreference: 'high-performance' })); } catch { return false; }
}

/** While the settings page waits for a new key, the game ignores the keyboard. */
let keyCapture = false;
export function setKeyCapture(on: boolean): void { keyCapture = on; }

// ---------- M8 S8: tab-away and refocus ----------
/**
 * Hidden tabs get no animation frames, so the dish simply stops (the frame step is clamped to 0.1 s and
 * the audio context suspends). On return: the achieved-speed meter restarts (no spike from the gap),
 * the canvas is re-fitted (the window may have changed size meanwhile) and the camera and speed are
 * re-applied. Counts are kept for QA.
 */
export const resumeStats = { hidden: 0, shown: 0, lastHiddenMs: 0 };
function installResume(): void {
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = performance.now(); resumeStats.hidden++; organismSense(null); return; }
    resumeStats.shown++;
    resumeStats.lastHiddenMs = hiddenAt ? performance.now() - hiddenAt : 0;
    meter.reset();
    orgAlive = -1;
    window.dispatchEvent(new Event('resize'));
    applyModeToLook();
  });
}
