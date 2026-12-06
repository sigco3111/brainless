// The Blob (PLAN M7 part 1): one persistent organism. This module owns its record (name, birth, journal,
// last seen), the live stepping in harness order, snapshots to IndexedDB (every BLOB_SNAPSHOT_MS of real
// time, on tab hide and on pagehide, through core/save), .blob export and import, device-loss recovery,
// and the catch-up hook on load. The dish itself is the 'blob' preset (src/data/blob.ts, D-022).
import { effect, signal } from '@preact/signals';
import {
  SaveStore, SnapshotScheduler, assignState, captureGpu, downloadBytes, packSnapshot, pickFile, restoreGpu,
  stateEntries, stateFromEntries, unpackSnapshot, watchDeviceLoss, type Snapshot, type SnapshotReason,
} from '../../core/save/index.ts';
import { hud, mode } from '../../app/state.ts';
import { getLook, goToMenu, onDishFrame, paintLightVisual, setInputBlocked, setToolHook, showToast, startBlobDish } from '../../app/shell.ts';
import type { Look } from '../../app/tools.ts';
import { simRateFor } from '../../app/speed.ts';
import type { FoodKind } from '../../render/food.ts';
import { BLOB_DEFAULT_SPEED, BLOB_DRY_HUMIDITY, BLOB_DRY_TAU_HOURS, BLOB_FLOOR_AGENTS, BLOB_FLOOR_GRACE_HOURS, BLOB_SNAPSHOT_MS } from '../../data/blob.ts';
import { awaySimSeconds, catchUp, type CatchUpProgress, type CatchUpResult } from './catchup.ts';
import { neverDiesCheck, statusOf, type BlobStatus } from './rules.ts';
import { TimelapsePlayer, nextRender, timelapseFrames, type FrameSource, type KeyframeStore } from './timelapse.ts';
import { TIMELAPSE_FPS, canRecordMp4, encodeFrames, fadeAt, timelapseActive, type TimelapseFormat } from '../../app/timelapse.ts';
import { fitEven } from '../../core/recorder/index.ts';
import { scaleParams, setFlowExp, transferState } from '../../sim/physarum/rescale.ts';
import { PhysarumSim } from '../../sim/physarum/sim.ts';
import { createVoPlayer, stinger, type VoPlayer } from '../../audio/index.ts';
export type { BlobStatus } from './rules.ts';

/** Snapshot format of the Blob (bump on any change to the saved fields; old saves are refused with a message). */
export const BLOB_FORMAT = 1;
/** File signature of .blob files and IndexedDB records (8 ASCII characters). */
export const BLOB_MAGIC = 'BRNBLOB1';
const DB_NAME = 'brainless';
const SLOT = 'blob';
/** Repeats of the same kind of event within this many sim seconds fold into one journal line. */
const FOLD_SECONDS = 30 * 60;
/** A colony this big (agents) counts as a piece of the Blob in split and fuse events. */
const PIECE_AGENTS = 1500;
const MAX_EVENTS = 400;
/** Most steps one pump call may run (keeps the frame responsive at 100x). */
const PUMP_MAX = 600;

export type BlobEventKind = 'born' | 'named' | 'fed' | 'watered' | 'lit' | 'dormant' | 'revived' | 'split' | 'fused' | 'sporulated' | 'exported' | 'imported'
  | 'found' | 'finished' | 'hungry' | 'away';
export interface BlobEvent { kind: BlobEventKind; simSeconds: number; realMs: number; count?: number; note?: string }
export interface BlobRecord {
  format: number;
  name: string;
  /** Real time it was named (ms since the epoch). */
  bornAt: number;
  /** Real time of the last snapshot (ms since the epoch); the catch-up hook measures time away from it. */
  lastSeen: number;
  simSeconds: number;
  stepIndex: number;
  events: BlobEvent[];
}
/** 'away': the catch-up and the time-lapse are running (the dish does not step, the tools rest). */
export type BlobPhase = 'idle' | 'loading' | 'naming' | 'live' | 'away' | 'error';
/** The time-lapse as it plays: position 0..1, the sim time shown, and whether it is easing into the live dish. */
export interface TimelapseView { u: number; simSeconds: number; start: number; end: number; easing: boolean; paused: boolean }

export const bl = {
  phase: signal<BlobPhase>('idle'),
  record: signal<BlobRecord | null>(null),
  status: signal<BlobStatus>('active'),
  alive: signal(0),
  simSeconds: signal(0),
  /** Real time of the last finished snapshot (0 = none this session). */
  lastSaved: signal(0),
  saves: signal(0),
  busy: signal<string | null>(null),
  error: signal<string | null>(null),
  /** The last catch-up on load (for the while-you-were-away line). */
  away: signal<CatchUpResult | null>(null),
  /** The catch-up in progress (null when none). */
  catchup: signal<CatchUpProgress | null>(null),
  /** The time-lapse in progress (null when none). */
  timelapse: signal<TimelapseView | null>(null),
  /** True while a recorded time-lapse can be replayed. */
  canReplay: signal(false),
  /** Sim step and seconds the last restore put back (QA compares them with the snapshot's record). */
  restored: signal<{ step: number; simSeconds: number; alive: number } | null>(null),
};

let liveLook: Look | null = null;
let store: SaveStore | null = null;
let scheduler: SnapshotScheduler | null = null;

async function openStore(): Promise<SaveStore | null> {
  if (store) return store;
  if (!SaveStore.available()) return null;
  try { store = await SaveStore.open(DB_NAME); } catch (e) { console.warn('Blob store unavailable', e); store = null; }
  return store;
}

// ---------- journal ----------
function addEvent(kind: BlobEventKind, note?: string, at?: number, realMs = Date.now()): void {
  const rec = bl.record.value;
  if (!rec) return;
  const t = at ?? liveLook?.sim.simSeconds ?? rec.simSeconds;
  const events = rec.events.slice();
  const last = events[events.length - 1];
  const foldable = kind === 'fed' || kind === 'watered' || kind === 'lit' || kind === 'split' || kind === 'fused';
  // Splits and fusions come in bursts (a strand pinching off and rejoining): one line per 3 sim hours of them.
  const shape = kind === 'split' || kind === 'fused';
  const prevShape = shape ? [...events].reverse().find((e) => e.kind === kind) : undefined;
  if (prevShape && t - prevShape.simSeconds <= 3 * 3600) {
    const i = events.lastIndexOf(prevShape);
    events[i] = { ...prevShape, count: (prevShape.count ?? 1) + 1 };
  } else if (foldable && last && last.kind === kind && t - last.simSeconds <= FOLD_SECONDS) {
    events[events.length - 1] = { ...last, count: (last.count ?? 1) + 1, simSeconds: t };
  } else {
    events.push({ kind, simSeconds: t, realMs, ...(note ? { note } : {}) });
  }
  while (events.length > MAX_EVENTS) events.splice(1, 1); // keep the birth line
  bl.record.value = { ...rec, events };
}

// ---------- status ----------
/** The Blob's state for the HUD, from its colonies (the D9 state machine, rules.ts). */
export function readStatus(l: Look): BlobStatus { return statusOf(l.sim); }

/** Sim seconds since the Blob last woke (born, revived or imported). */
function sinceWake(l: Look): number {
  const rec = bl.record.value;
  const woke = rec ? [...rec.events].reverse().find((e) => e.kind === 'revived' || e.kind === 'born' || e.kind === 'imported') : undefined;
  return woke ? l.sim.simSeconds - woke.simSeconds : Infinity;
}

/**
 * The never-dies rule (DESIGN 4, D-022). The D9 state machine dries a colony only after starveHours with no
 * bite at all; a Blob that nibbles a little while its budget burns down would fade to nothing first. So
 * below BLOB_FLOOR_AGENTS, outside the grace after waking, every active colony encysts (the D9 end state:
 * dryness 1, budget kept at scleroMassFraction of its agents) and the agar under it dries, so it stays a
 * sclerotium until the player waters it.
 */
function neverDies(l: Look, st: BlobStatus): void {
  if (!bl.record.value) return;
  if (!neverDiesCheck(l.sim, st, BLOB_FLOOR_AGENTS, sinceWake(l), BLOB_FLOOR_GRACE_HOURS * 3600)) return;
  lastStatus = 'dormant';
  addEvent('dormant', 'too hungry to keep moving');
}

let lastStatus: BlobStatus | null = null;
let lastLabelStep = -1;
const prevSizes = new Map<number, number>();
let lastRelaxSim = 0;
/** After every colony update while stepping: agar drying, status changes and split and fuse events. */
function afterUpdate(l: Look): void {
  const sim = l.sim;
  const dtH = (sim.simSeconds - lastRelaxSim) / 3600;
  if (dtH > 0) { sim.relaxHumidity(BLOB_DRY_HUMIDITY, 1 - Math.exp(-dtH / BLOB_DRY_TAU_HOURS)); lastRelaxSim = sim.simSeconds; }
  const st = readStatus(l);
  if (lastStatus && st !== lastStatus) {
    if (st === 'dormant') addEvent('dormant');
    else if (st === 'reviving' && lastStatus === 'dormant') addEvent('revived');
  }
  lastStatus = st;
  neverDies(l, st);
  if (sim.lastLabeling && sim.lastLabelingStep !== lastLabelStep) {
    lastLabelStep = sim.lastLabelingStep;
    const size = (id: number) => sim.tracker.get(id)?.alive ?? 0;
    // Pieces must have been big at the previous labeling too, so a speck flickering on and off is not news.
    for (const e of sim.lastLabeling.events) {
      if (e.type === 'split' && e.children.filter((c) => size(c) >= PIECE_AGENTS).length >= 2) addEvent('split');
      else if (e.type === 'merge' && e.parents.filter((p) => (prevSizes.get(p) ?? 0) >= PIECE_AGENTS).length >= 2) addEvent('fused');
    }
    prevSizes.clear();
    for (const c of sim.tracker.colonies) prevSizes.set(c.id, c.alive);
  }
  if (sim.sporulations.length > 0 && !bl.record.value?.events.some((e) => e.kind === 'sporulated')) addEvent('sporulated');
}

// ---------- stepping (harness order, like Map Lab) ----------
let stepDebt = 0;
let pumping: Promise<void> | null = null;
let holdPump = false;
let statusClock = 0;
onDishFrame((l, dt) => {
  if (l !== liveLook) return;
  l.externalStepping = true; // the Blob never free-runs: it steps here, or not at all
  if (mode.value !== 'blob' || bl.phase.value !== 'live') return;
  statusClock += dt;
  if (statusClock >= 0.25) {
    statusClock = 0;
    bl.status.value = readStatus(l); bl.alive.value = l.sim.aliveTotal; bl.simSeconds.value = l.sim.simSeconds;
  }
  const speed = hud.speed.value;
  const sps = l.sim.params[0]?.secondsPerStep ?? 2;
  if (speed === 'pause' || timelapseActive()) { stepDebt = 0; return; }
  stepDebt = Math.min(PUMP_MAX, stepDebt + (simRateFor(speed) * dt) / sps);
  if (holdPump || pumping) return;
  const n = Math.floor(stepDebt);
  if (n <= 0) return;
  stepDebt -= n;
  pumping = l.runSteps(n, { keepHistory: true, onUpdate: () => afterUpdate(l) })
    .catch((e: unknown) => console.warn('Blob step failed', e))
    .finally(() => { pumping = null; });
});

async function pumpIdle(): Promise<void> { while (pumping) await pumping; }

// ---------- snapshots ----------
/** Captures the dish and record into a Snapshot (the pump holds while the GPU copy is taken). */
async function capture(): Promise<Snapshot | null> {
  const l = liveLook; const rec = bl.record.value;
  if (!l || !rec || l !== getLook()) return null;
  holdPump = true;
  try {
    await pumpIdle();
    const gpu = await captureGpu(l.device, l.sim.persistBuffers());
    const cpu = {
      sim: l.sim.persistCpu(),
      run: l.run ? { foodWeights: l.run.foodWeights, setHLog: l.run.setHLog } : null,
      foodKinds: [...l.foodKinds],
      relax: lastRelaxSim,
    };
    const entries = { ...gpu, ...stateEntries('cpu', cpu) }; // encodes (copies) the CPU state now
    const next: BlobRecord = { ...rec, lastSeen: Date.now(), simSeconds: l.sim.simSeconds, stepIndex: l.sim.stepIndex };
    bl.record.value = next;
    return { meta: { format: BLOB_FORMAT, blob: next }, entries };
  } finally { holdPump = false; }
}

async function pack(snap: Snapshot): Promise<Uint8Array> { return packSnapshot(snap, { magic: BLOB_MAGIC, level: 1 }); }

async function writeStore(bytes: Uint8Array, rec: BlobRecord): Promise<void> {
  const s = await openStore();
  if (!s) return;
  await s.put(SLOT, { formatVersion: BLOB_FORMAT, savedAt: Date.now(), meta: { name: rec.name, simSeconds: rec.simSeconds, lastSeen: rec.lastSeen }, bytes });
}

/** Snapshots now: GPU capture, compression in a worker, IndexedDB write. */
export async function saveNow(_reason: SnapshotReason = 'manual'): Promise<Uint8Array | null> {
  const snap = await capture();
  if (!snap) return null;
  const bytes = await pack(snap);
  await writeStore(bytes, snap.meta.blob as BlobRecord);
  bl.saves.value++; bl.lastSaved.value = Date.now();
  return bytes;
}

function startScheduler(): void {
  if (scheduler) return;
  scheduler = new SnapshotScheduler({
    intervalMs: snapshotMs(),
    save: async (r) => { if (bl.phase.value === 'live') await saveNow(r); },
  });
  scheduler.start();
}
function stopScheduler(): void { scheduler?.stop(); scheduler = null; }
/** Snapshot interval: BLOB_SNAPSHOT_MS, or ?blobsnap=<ms> for QA. */
function snapshotMs(): number {
  const q = Number(new URLSearchParams(location.search).get('blobsnap'));
  return Number.isFinite(q) && q >= 1000 ? q : BLOB_SNAPSHOT_MS;
}

// ---------- restore ----------
function check(snap: Snapshot): BlobRecord {
  const f = Number(snap.meta.format);
  if (!(f >= 1)) throw new Error('This file is not a Blob.');
  if (f > BLOB_FORMAT) throw new Error('This Blob was saved by a newer build of the game.');
  const rec = snap.meta.blob as BlobRecord | undefined;
  if (!rec || typeof rec.name !== 'string') throw new Error('This Blob file has no record.');
  return rec;
}

/** Writes a snapshot into a freshly built Blob dish (same preset, size and capacity). */
async function restoreInto(l: Look, snap: Snapshot): Promise<BlobRecord> {
  const rec = check(snap);
  l.externalStepping = true;
  await restoreGpu(l.device, snap.entries, l.sim.persistBuffers());
  const cpu = stateFromEntries('cpu', snap.entries) as { sim: Record<string, unknown>; run: Record<string, unknown> | null; foodKinds: [number, FoodKind][]; relax?: number };
  l.sim.restoreCpu(cpu.sim, assignState);
  bl.restored.value = { step: l.sim.stepIndex, simSeconds: l.sim.simSeconds, alive: l.sim.aliveTotal };
  if (l.run && cpu.run) assignState(l.run, cpu.run, ['foodWeights', 'setHLog']);
  l.foodKinds.clear();
  for (const [id, k] of cpu.foodKinds ?? []) l.foodKinds.set(id, k);
  lastRelaxSim = cpu.relax ?? l.sim.simSeconds;
  // Player light: redraw it on the agar from the restored light channel.
  const f32 = snap.entries['gpu.fieldsF32'];
  if (f32) {
    const lf = l.sim.fields.get('light');
    const vals = new Float32Array(f32.buffer, f32.byteOffset + lf.byteOffset, lf.w * lf.h);
    const lit = new Uint8Array(lf.w * lf.h);
    let any = false;
    for (let i = 0; i < lit.length; i++) if ((vals[i] ?? 0) > 0.3) { lit[i] = 1; any = true; }
    if (any) paintLightVisual(lit, lf.w);
  }
  l.gel.resetHistory();
  l.syncFood();
  lastStatus = readStatus(l); lastLabelStep = l.sim.lastLabelingStep;
  bl.status.value = lastStatus; bl.alive.value = l.sim.aliveTotal; bl.simSeconds.value = l.sim.simSeconds;
  return rec;
}

async function loadSaved(): Promise<Snapshot | null> {
  const s = await openStore();
  if (!s) return null;
  const rec = await s.get(SLOT);
  if (!rec) return null;
  return unpackSnapshot(rec.bytes, { magic: BLOB_MAGIC });
}

const fmtDays = (s: number) => { const d = s / 86400; return d >= 1 ? `${d.toFixed(d < 10 ? 1 : 0)} sim days` : `${(s / 3600).toFixed(1)} sim hours`; };

/**
 * Applies the time away since the record's lastSeen (the catch-up hook): the Blob lives through it on a
 * coarse copy of the dish behind the "while you were away" card, the result is snapshotted at once, and
 * the recorded time-lapse plays before the dish runs live again.
 */
async function applyAway(l: Look): Promise<void> {
  const rec = bl.record.value;
  if (!rec) { bl.phase.value = 'live'; return; }
  const ms = Math.max(0, Date.now() - rec.lastSeen);
  const simAway = awaySimSeconds(ms);
  if (simAway < 60) { bl.phase.value = 'live'; return; }
  bl.phase.value = 'away';
  dropReplay();
  bl.catchup.value = { phase: 'prepare', simDone: 0, simTotal: simAway, elapsedMs: 0, k: 2 };
  let res: CatchUpResult;
  try {
    await pumpIdle();
    const t0Real = rec.lastSeen; const t0Sim = l.sim.simSeconds;
    res = await catchUp({
      look: l, sim: l.sim, sinceWake: sinceWake(l),
      // journal entries at their sim time, with the real time they would have happened at (6 sim s per real s)
      log: (k, note, t) => addEvent(k, note, t, Math.round(t0Real + (((t ?? t0Sim) - t0Sim) / 6) * 1000)),
      onProgress: (p) => { bl.catchup.value = p; },
    }, ms);
  } catch (e) {
    console.error('catch-up failed', e);
    bl.catchup.value = null; bl.phase.value = 'live';
    showToast('떨어져 있던 시간을 시뮬레이션하지 못했습니다. 블롭은 두고 간 상태에서 이어집니다.');
    return;
  }
  lastRelaxSim = l.sim.simSeconds;
  lastStatus = readStatus(l); lastLabelStep = l.sim.lastLabelingStep;
  bl.status.value = lastStatus; bl.alive.value = l.sim.aliveTotal; bl.simSeconds.value = l.sim.simSeconds;
  addEvent('away', `${fmtDays(res.simulated)} caught up`);
  bl.away.value = res; bl.catchup.value = null;
  await saveNow('manual');
  returnCue(readStatus(l) === 'dormant');
  if (res.keyframes && res.keyframes.frames.length > 1) {
    replay = { store: res.keyframes, res };
    bl.canReplay.value = true;
    await playTimelapse(l);
  }
  bl.phase.value = 'live';
  if (res.wentDormant) showToast(`${rec.name} dried into a sclerotium while you were away. A few drops of water will wake it.`);
}

// ---------- the welcome back cue ----------
let voNow: VoPlayer | null = null;
/**
 * The return cue (audio pass assets): the blob-welcome music stinger, then the PI's BLOB-WELCOME memo, or
 * BLOB-DORMANT when the Blob is a sclerotium. Plays as the time-lapse starts (or on return without one).
 */
function returnCue(dormant: boolean): void {
  stinger('blob-welcome');
  voNow?.dispose();
  const v = createVoPlayer(dormant ? 'BLOB-DORMANT' : 'BLOB-WELCOME');
  voNow = v;
  const t0 = performance.now();
  let started = false;
  const stop = effect(() => {
    const st = v.state.value;
    if (!started && st === 'ready') {
      started = true;
      // a beat after the stinger opens, so the memo does not step on it
      window.setTimeout(() => { if (voNow === v) v.play(); }, Math.max(0, 1200 - (performance.now() - t0)));
    } else if (st === 'ended' || st === 'missing' || performance.now() - t0 > 20000 && st !== 'playing') {
      queueMicrotask(() => { stop(); if (voNow === v) { v.dispose(); voNow = null; } });
    }
  });
}

// ---------- the "while you were away" time-lapse ----------
/** Recorded away run kept for replay while the mode is open (keyframes on the GPU, about 1 MB each). */
let replay: { store: KeyframeStore; res: CatchUpResult } | null = null;
let tl: { l: Look; player: TimelapsePlayer; t: number; dur: number; easing: boolean; paused: boolean; done: () => void } | null = null;
const EASE_S = 1.6;
/** True while exportAwayVideo drives its own playback (the on-screen one holds). */
let exporting = false;

/** Time-lapse length in real seconds: 10 to 18 s, longer for longer absences. */
export function timelapseSeconds(simSpan: number): number { return Math.max(10, Math.min(18, 8 + 1.5 * (simSpan / 86400))); }

function dropReplay(): void {
  if (tl) finishTimelapse();
  replay?.store.destroy();
  replay = null; bl.canReplay.value = false;
}

function playTimelapse(l: Look): Promise<void> {
  if (!replay) return Promise.resolve();
  if (tl) finishTimelapse();
  const player = new TimelapsePlayer(l, replay.store);
  player.attach(); player.setTime(0);
  const dur = timelapseSeconds(player.span.end - player.span.start);
  return new Promise((resolve) => {
    tl = { l, player, t: 0, dur, easing: false, paused: false, done: resolve };
    publishTimelapse();
  });
}

function publishTimelapse(): void {
  if (!tl) { bl.timelapse.value = null; return; }
  const u = tl.easing ? 1 : Math.min(1, tl.t / tl.dur);
  const s = tl.player.span;
  bl.timelapse.value = { u, simSeconds: tl.player.simAt(u), start: s.start, end: s.end, easing: tl.easing, paused: tl.paused };
}

function finishTimelapse(): void {
  if (!tl) return;
  const t = tl; tl = null;
  t.player.destroy();
  t.l.gel.resetHistory();
  bl.timelapse.value = null;
  t.done();
}

onDishFrame((l, dt) => {
  if (!tl || l !== tl.l || exporting) return;
  if (!tl.paused) tl.t += dt;
  if (!tl.easing) {
    tl.player.setTime(tl.t / tl.dur);
    if (tl.t >= tl.dur + 0.35) { tl.easing = true; tl.t = 0; }
  } else {
    const a = Math.min(1, tl.t / EASE_S);
    tl.player.setLive(a * a * (3 - 2 * a));
    if (a >= 1) { finishTimelapse(); return; }
  }
  publishTimelapse();
});

/** Skips to the ease into the live dish. */
export function skipTimelapse(): void { if (tl && !tl.easing) { tl.easing = true; tl.t = 0; tl.paused = false; } }

/** Plays the recorded time-lapse again (from the panel, or from the start while it plays). */
export async function replayTimelapse(): Promise<void> {
  const l = liveLook;
  if (!l || !replay) return;
  if (tl) { tl.t = 0; tl.easing = false; tl.paused = false; tl.player.setLive(0); publishTimelapse(); return; }
  if (bl.phase.value !== 'live') return;
  bl.phase.value = 'away';
  await pumpIdle();
  await playTimelapse(l);
  bl.phase.value = 'live';
}

/** QA: holds the time-lapse at position u (0..1), or releases it (null). */
function holdTimelapse(u: number | null): void {
  if (!tl) return;
  if (u === null) { tl.paused = false; publishTimelapse(); return; }
  tl.paused = true; tl.easing = false; tl.t = u * tl.dur; tl.player.setLive(0); tl.player.setTime(u); publishTimelapse();
}

/** The recorded time-lapse as frames for the recorder (null when there is none): one ImageBitmap per frame. */
export function timelapseFrameSource(fps = 30): FrameSource | null {
  const l = liveLook;
  if (!l || !replay || tl) return null;
  const player = new TimelapsePlayer(l, replay.store);
  const seconds = timelapseSeconds(player.span.end - player.span.start);
  const src = timelapseFrames(l, player, { seconds, fps });
  return {
    ...src,
    async *frames() {
      player.attach();
      try { yield* src.frames(); } finally { player.destroy(); }
    },
  };
}

/**
 * Saves the recorded time-lapse as a video through the recorder (encodeFrames): MP4, or a GIF where the
 * browser cannot write H.264. Each frame is drawn by the live look and composed with a small caption.
 */
export async function exportAwayVideo(prefer: TimelapseFormat = 'mp4'): Promise<{ name: string; bytes: number; format: TimelapseFormat } | null> {
  const l = liveLook; const rec = bl.record.value;
  if (!l || !replay || !rec || bl.busy.value) return null;
  const canvas = l.world.renderer.domElement as HTMLCanvasElement;
  const wasPhase = bl.phase.value;
  bl.phase.value = 'away';
  bl.busy.value = 'Writing the time-lapse';
  // The playback on screen (if any) holds while the export draws its own frames.
  const playing = tl;
  exporting = true;
  if (playing) { playing.paused = true; playing.player.detach(); }
  const player = new TimelapsePlayer(l, replay.store);
  try {
    await pumpIdle();
    const format: TimelapseFormat = prefer === 'mp4' && await canRecordMp4() ? 'mp4' : 'gif';
    const fps = TIMELAPSE_FPS[format];
    const [mw, mh] = format === 'mp4' ? [1920, 1080] : [640, 640];
    const { width, height } = fitEven(canvas.width, canvas.height, mw, mh);
    const seconds = timelapseSeconds(player.span.end - player.span.start);
    const frames = Math.max(2, Math.round(seconds * fps));
    const out = document.createElement('canvas');
    out.width = width; out.height = height;
    const g = out.getContext('2d', { alpha: false })!;
    player.attach();
    const blob = await encodeFrames({
      format, width, height, frames,
      source: async (i) => {
        const u = i / (frames - 1);
        player.setTime(u);
        await nextRender(l, () => composeAwayFrame(g, canvas, width, height, rec.name, player.simAt(u), fadeAt(i, frames, fps)));
        if (i % 10 === 0) bl.busy.value = `Writing the time-lapse ${Math.round((100 * i) / frames)}%`;
        return out;
      },
    });
    const name = `brainless-${slug(rec.name)}-while-you-were-away.${format}`;
    downloadBytes(new Uint8Array(await blob.arrayBuffer()), name);
    showToast(format === 'mp4' ? `Saved ${name}.` : `This browser cannot write H.264 video, so the time-lapse was saved as ${name}.`);
    return { name, bytes: blob.size, format };
  } catch (e) {
    console.error('time-lapse export failed', e);
    showToast('타임랩스를 만들지 못했습니다.');
    return null;
  } finally {
    player.destroy();
    exporting = false;
    if (playing && tl === playing) { playing.player.attach(); playing.paused = false; }
    bl.busy.value = null;
    if (!tl) bl.phase.value = wasPhase === 'away' ? 'live' : wasPhase;
  }
}

/** Draws one exported frame: the dish, then BRAINLESS, the Blob's name and the day in the bottom left. */
function composeAwayFrame(g: CanvasRenderingContext2D, src: HTMLCanvasElement, w: number, h: number, name: string, sim: number, fade: number): void {
  g.fillStyle = '#1c2329'; g.fillRect(0, 0, w, h);
  g.drawImage(src, 0, 0, w, h);
  const u = h / 1080; const pad = Math.round(36 * u);
  const titlePx = Math.max(11, Math.round(30 * u)); const linePx = Math.max(9, Math.round(19 * u));
  const d = Math.floor(sim / 86400) + 1; const hh = Math.floor((sim % 86400) / 3600); const mm = Math.floor((sim % 3600) / 60);
  const line = `${name.toUpperCase()}   WHILE YOU WERE AWAY   DAY ${d}, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const grad = g.createLinearGradient(0, h - titlePx * 4, 0, h);
  grad.addColorStop(0, 'rgba(18, 22, 26, 0)'); grad.addColorStop(1, 'rgba(18, 22, 26, 0.55)');
  g.fillStyle = grad; g.fillRect(0, h - titlePx * 4, w * 0.7, titlePx * 4);
  g.fillStyle = '#f3eedf'; g.font = `600 ${titlePx}px 'Literata', Georgia, serif`;
  g.fillText('BRAINLESS', pad, h - pad - linePx * 1.55);
  g.fillStyle = 'rgba(243, 238, 223, 0.82)'; g.font = `500 ${linePx}px 'IBM Plex Mono', Consolas, monospace`;
  g.fillText(line, pad, h - pad);
  if (fade < 1) { g.fillStyle = `rgba(0, 0, 0, ${(1 - fade).toFixed(3)})`; g.fillRect(0, 0, w, h); }
}

function installHooks(l: Look): void {
  setToolHook((tool) => {
    if (mode.value !== 'blob') return false;
    if (bl.phase.value === 'away') return true; // the dish rests while the time away plays out
    if (tool === 'tweezers') addEvent('fed');
    else if (tool === 'pipette') addEvent('watered');
    else if (tool === 'projector') addEvent('lit');
    return false; // the tool still acts on the dish
  });
  watchDeviceLoss(l.deviceLost, () => {
    if (liveLook !== l) return;
    console.warn('GPU device lost: restoring the Blob from its last snapshot');
    liveLook = null; bl.phase.value = 'idle';
    void openBlob();
  });
}

// ---------- entry points ----------
let opening = false;
/** Opens The Blob from the menu: restores the saved organism (or asks for a name the first time). */
export async function openBlob(): Promise<void> {
  if (opening) return;
  opening = true;
  try {
    const cur = getLook();
    if (cur && cur === liveLook && bl.record.value && bl.phase.value === 'live') {
      await startBlobDish();
      startScheduler();
      await applyAway(cur);
      return;
    }
    stopScheduler();
    dropReplay();
    bl.phase.value = 'loading'; bl.error.value = null; bl.away.value = null;
    let snap: Snapshot | null = null;
    try { snap = await loadSaved(); } catch (e) { console.warn('Blob save unreadable', e); bl.error.value = 'The saved Blob could not be read, so a fresh dish was set out.'; }
    const l = await startBlobDish(true);
    if (!l) { bl.phase.value = 'error'; return; }
    liveLook = l; l.externalStepping = true;
    installHooks(l);
    if (snap) {
      bl.record.value = await restoreInto(l, snap);
      startScheduler();
      await applyAway(l);
      void saveNow('manual');
    } else {
      bl.record.value = null;
      lastRelaxSim = l.sim.simSeconds;
      bl.phase.value = 'naming';
    }
  } catch (e) {
    console.error(e);
    bl.phase.value = 'error'; bl.error.value = e instanceof Error ? e.message : String(e);
  } finally { opening = false; }
}

/** Names a new Blob (first visit) and starts its life. */
export async function nameBlob(name: string): Promise<void> {
  const l = liveLook;
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!l || !clean) return;
  const now = Date.now();
  bl.record.value = { format: BLOB_FORMAT, name: clean, bornAt: now, lastSeen: now, simSeconds: l.sim.simSeconds, stepIndex: l.sim.stepIndex, events: [] };
  addEvent('born');
  addEvent('named', clean);
  lastStatus = readStatus(l);
  bl.phase.value = 'live';
  startScheduler();
  await saveNow('manual');
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'blob';

/** Saves the Blob as a .blob file (and to IndexedDB). */
export async function exportBlob(): Promise<void> {
  const rec = bl.record.value;
  if (!rec || bl.busy.value) return;
  bl.busy.value = '접시 포장 중';
  try {
    addEvent('exported');
    const bytes = await saveNow('manual');
    if (!bytes) return;
    downloadBytes(bytes, `${slug(rec.name)}.blob`);
    showToast(`Saved ${rec.name} as a .blob file (${(bytes.byteLength / 1048576).toFixed(1)} MB).`);
  } finally { bl.busy.value = null; }
}

/** Replaces the current Blob with one from .blob bytes. */
export async function importBytes(bytes: Uint8Array): Promise<void> {
  bl.busy.value = '접시 푸는 중';
  try {
    const snap = await unpackSnapshot(bytes, { magic: BLOB_MAGIC });
    check(snap);
    stopScheduler();
    bl.phase.value = 'loading';
    const l = await startBlobDish(true);
    if (!l) { bl.phase.value = 'error'; return; }
    liveLook = l; l.externalStepping = true;
    installHooks(l);
    bl.record.value = await restoreInto(l, snap);
    addEvent('imported');
    bl.phase.value = 'live';
    startScheduler();
    await saveNow('manual');
    showToast(`${bl.record.value?.name ?? '블롭'} is back on the bench.`);
  } catch (e) {
    showToast(e instanceof Error ? e.message : '그 파일을 블롭으로 읽을 수 없습니다.');
    if (!liveLook) bl.phase.value = 'error';
    else if (bl.phase.value === 'loading') bl.phase.value = bl.record.value ? 'live' : 'naming';
  } finally { bl.busy.value = null; }
}

/** Opens the file picker for a .blob file. */
export async function importBlob(): Promise<void> {
  const f = await pickFile('.blob');
  if (f) await importBytes(f.bytes);
}

/** Back to the notebook (snapshots first). */
export function leaveBlob(): void {
  if (bl.phase.value === 'live') void scheduler?.trigger('manual');
  goToMenu();
}

// Leaving the Blob (Esc, the Notebook button, another mode): one last snapshot, then the clock stops for
// it; the time until it is opened again counts as time away.
let wasBlob = false;
effect(() => {
  const m = mode.value;
  if (wasBlob && m !== 'blob') dropReplay();
  if (wasBlob && m !== 'blob' && bl.phase.value === 'live' && scheduler) {
    const s = scheduler;
    void s.trigger('manual').finally(() => { if (mode.value !== 'blob' && scheduler === s) stopScheduler(); });
  }
  wasBlob = m === 'blob';
});
// The run HUD (clock, tray, views) steps aside while the time away plays out (blob.css).
effect(() => {
  const on = mode.value === 'blob' && bl.phase.value === 'away';
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('bl-blob-away-on', on);
});

// First visit (release blocker): the name card is modal. Until the Blob has a name the run HUD is dimmed
// and inert, the dish takes no clicks or tool keys, and the clock reads paused (nothing is stepping it
// yet; it used to say "running at 0x" under a lit 100x). Naming it (or importing one) starts the clock
// at the Blob's default speed.
let wasNaming = false;
effect(() => {
  const on = mode.value === 'blob' && bl.phase.value === 'naming';
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('bl-blob-naming-on', on);
    document.querySelector('[data-layer="hud"]')?.toggleAttribute('inert', on);
  }
  setInputBlocked(on);
  if (on) { hud.tool.value = null; hud.speed.value = 'pause'; hud.lightBox.value = false; }
  else if (wasNaming && mode.value === 'blob' && hud.speed.value === 'pause') hud.speed.value = BLOB_DEFAULT_SPEED;
  wasNaming = on;
});

/**
 * QA fidelity check: runs `ms` of time away on the live dish with coarse factor k (1 = the full dish, the
 * reference) and reports what happened. The caller restores the dish between runs (importBytes).
 */
async function catchUpProbe(ms: number, k: number, over: Record<string, number> = {}): Promise<Record<string, unknown> | null> {
  const l = liveLook;
  if (!l || bl.phase.value !== 'live') return null;
  bl.phase.value = 'away';
  try {
    await pumpIdle();
    if (k === 0) {
      // diagnostic: agents on each food disk, full dish, right after the transfer, and after 4 x 100 coarse steps
      const onFood = async (sim: PhysarumSim) => {
        const e = await captureGpu(l.device, sim.persistBuffers().filter((b) => b.name === 'gpu.agentPos' || b.name === 'gpu.agentState'));
        const pos = new Float32Array(e['gpu.agentPos']!.buffer); const st = new Uint32Array(e['gpu.agentState']!.buffer);
        const n = sim.food.map(() => 0);
        for (let i = 0; i < st.length; i++) {
          if (!(st[i]! & 1)) continue;
          sim.food.forEach((f, j) => { if (Math.hypot(pos[i * 2]! - f.x, pos[i * 2 + 1]! - f.y) <= f.r) n[j]!++; });
        }
        return n;
      };
      const out: Record<string, unknown> = { full: await onFood(l.sim) };
      const full = l.sim; const fullParams = full.params.map((p) => ({ ...p }));
      const c = new PhysarumSim(l.device, { size: full.size / 2, capacity: Math.ceil(full.agents.capacity / 4), seed: 7, params: { ...scaleParams(fullParams[0]!, 2), ...over }, labelThreshold: full.labelThreshold });
      await transferState(l.device, full, c, { dstParams: [{ ...scaleParams(fullParams[0]!, 2), ...over }] });
      out.coarse0 = await onFood(c);
      const steps: unknown[] = [];
      const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
      for (let s = 0; s < 9; s++) {
        const enc = l.device.createCommandEncoder(); c.encodeSteps(enc, 100); l.device.queue.submit([enc.finish()]);
        await l.device.queue.onSubmittedWorkDone(); await c.update({ labelEverySteps: 100 });
        steps.push({ bites: sum(c.food.map((f) => f.recentBites ?? 0)), on: sum(await onFood(c)), alive: c.aliveTotal });
      }
      out.coarse = steps;
      const fsteps: unknown[] = [];
      for (let s = 0; s < (over.fullRun ? 4 : 0); s++) {
        await l.runSteps(200, { keepHistory: true });
        fsteps.push({ bites: full.food.map((f) => f.recentBites ?? 0), on: await onFood(full), alive: full.aliveTotal, budget: full.tracker.colonies.map((x) => Math.round(x.massBudget)) });
      }
      out.fullRun = fsteps;
      c.destroy();
      return out;
    }
    if (k < 0) {
      // round trip to a coarse dish of factor -k and straight back, then the full dish runs the absence
      const full = l.sim; const fullParams = full.params.map((p) => ({ ...p }));
      const base = await captureGpu(l.device, full.persistBuffers());
      const c = new PhysarumSim(l.device, { size: full.size / -k, capacity: Math.ceil(full.agents.capacity / (k * k)), seed: 7, params: scaleParams(fullParams[0]!, -k), labelThreshold: full.labelThreshold });
      await transferState(l.device, full, c, { dstParams: [scaleParams(fullParams[0]!, -k)], srcEntries: base });
      await transferState(l.device, c, full, { dstParams: fullParams, dstBase: base });
      c.destroy();
      k = 1;
    }
    const trace: number[][] = [];
    let nextT = 0;
    const r = await catchUp({
      look: l, sim: l.sim, sinceWake: sinceWake(l), log: () => {}, k, frames: 0,
      trace: (sim, m) => {
        if (sim.simSeconds < nextT) return;
        nextT = sim.simSeconds + 1800;
        const budget = sim.tracker.colonies.reduce((a, c) => a + c.massBudget, 0);
        trace.push([sim.simSeconds / 3600, sim.aliveTotal * m, budget * m, sim.food.reduce((a, f) => a + f.P + f.C, 0)]);
      },
    }, ms);
    const th = await l.sim.readThickness(8, true);
    let cov = 0; for (const v of th.grid) if (v > 0.15) cov++;
    return {
      k, wallMs: r.wallMs, simulated: r.simulated, after: r.after, eaten: r.eaten, alive: l.sim.aliveTotal, coverage: cov / th.grid.length,
      food: l.sim.food.map((f) => (f.P + f.C) / (f.P0 + f.C0)), notes: r.notes.map((n) => ({ kind: n.kind, h: n.simSeconds / 3600 })),
      grid: Array.from(th.grid), w: th.w, trace,
    };
  } finally { bl.phase.value = 'live'; }
}

// QA hook (tools/qa/blob.mjs).
declare global { interface Window { __BLOB__?: Record<string, unknown> } }
/** QA: moves the stored snapshot's last-seen time back by `ms` (a fake absence). The mode must not be open. */
async function shiftLastSeen(ms: number): Promise<number | null> {
  const s = await openStore();
  const rec = s ? await s.get(SLOT) : null;
  if (!s || !rec) return null;
  const snap = await unpackSnapshot(rec.bytes, { magic: BLOB_MAGIC });
  const b = snap.meta.blob as BlobRecord;
  const next: BlobRecord = { ...b, lastSeen: b.lastSeen - ms };
  const bytes = await pack({ meta: { ...snap.meta, blob: next }, entries: snap.entries });
  await writeStore(bytes, next);
  const cur = bl.record.value;
  if (cur && cur.name === next.name && cur.bornAt === next.bornAt) bl.record.value = { ...cur, lastSeen: cur.lastSeen - ms };
  return next.lastSeen;
}

if (typeof window !== 'undefined') {
  window.__BLOB__ = {
    bl, openBlob, nameBlob, saveNow, exportBlob, importBytes, readStatus, getScheduler: () => scheduler,
    shiftLastSeen, leaveBlob, skipTimelapse, replayTimelapse, holdTimelapse, timelapseFrameSource, timelapseSeconds, exportAwayVideo, catchUpProbe, setFlowExp,
  };
}
