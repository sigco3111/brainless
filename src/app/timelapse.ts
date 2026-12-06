// Time-lapse capture (PLAN M7 task 5, DESIGN section 11): squeezes the next N sim hours of the live dish
// into a 10 to 30 second MP4 or GIF. While it records, it drives the sim itself in harness order
// (look.runSteps) at a steady compression, one frame per fixed sim interval (core/recorder stepSchedule),
// and snapshots the WebGPU canvas right after that frame's render, with a small caption burned into a
// corner (game name, mode or region, sim hour) in the art bible's two fonts, and a short fade in and out.
//
//   recordTimelapse({ simHours: 12, seconds: 10, format: 'mp4' })   -> { blob, name, ... } or null
//
// The encoder itself (core/recorder) takes any stream of frames, so the Blob's "while you were away"
// time-lapse can feed it stored frames or a replay through encodeFrames() without a live dish.
import { signal } from '@preact/signals';
import type { FrameRecorder, RecordFormat, RecorderProgress, RecorderSource } from '../core/recorder/index.ts';
import { DEFAULT_FPS, createRecorder, fitEven, probeMp4, stepSchedule } from '../core/recorder/index.ts';
import { getCanvas, getLook, showToast } from './shell.ts';
import { mode } from './state.ts';
import { timelapseCue } from './sfx.ts';
import { clockParts } from './speed.ts';
import type { Look } from './tools.ts';

export type TimelapseFormat = RecordFormat;

export interface TimelapseOptions {
  /** Sim hours to cover, starting now. */
  simHours: number;
  /** Video length in seconds (10 to 30). */
  seconds: number;
  format: TimelapseFormat;
  /** Caption line under the game name, e.g. "Sandbox" or "Map Lab: Ohio" (default from the mode). */
  label?: string;
  /** File name part: brainless-<slug>-timelapse.mp4 (default from the mode). */
  slug?: string;
  /** Fade in from and out to black over about half a second (default on). */
  fade?: boolean;
  /** Save the file when done (default on). */
  download?: boolean;
}

export interface TimelapseResult {
  blob: Blob; name: string; format: TimelapseFormat; codec: string;
  frames: number; fps: number; width: number; height: number;
  startHour: number; endHour: number;
}

export type TimelapseState =
  | { phase: 'idle' }
  | { phase: 'capture'; format: TimelapseFormat; frame: number; frames: number; hour: number; frac: number }
  | { phase: 'encode'; format: TimelapseFormat; frac: number }
  | { phase: 'done'; format: TimelapseFormat; name: string; bytes: number; url: string; note: string | null; startHour: number; endHour: number }
  | { phase: 'error'; message: string };

export const timelapse = signal<TimelapseState>({ phase: 'idle' });

/** Output frame rates: MP4 30 fps; GIF 15 fps (half the frames, still smooth, a third of the file). */
export const TIMELAPSE_FPS: Record<TimelapseFormat, number> = { mp4: DEFAULT_FPS.mp4, gif: DEFAULT_FPS.gif };
/** Largest output sizes: MP4 up to 1920 x 1080 (H.264 level 4.0), GIF about 640 px wide. */
const MAX_SIZE: Record<TimelapseFormat, [number, number]> = { mp4: [1920, 1080], gif: [640, 640] };

let active: { cancelled: boolean; rec: FrameRecorder | null } | null = null;
/** True while a time-lapse drives the dish (modes that pump the sim themselves pause their pump). */
export const timelapseActive = (): boolean => active !== null;
/** Stops the recording in progress; nothing is saved. */
export function cancelTimelapse(): void {
  if (!active) return;
  active.cancelled = true;
  active.rec?.cancel();
}

/**
 * A step a mode must not run past without acting (Map Lab judges the day-one network at exactly hour 26):
 * the time-lapse stops there, awaits `reach`, then goes on.
 */
export interface StepBarrier { step: number; reach: () => Promise<void> }
let barrierFn: (() => StepBarrier | null) | null = null;
export function setTimelapseBarrier(fn: (() => StepBarrier | null) | null): void { barrierFn = fn; }

let mp4Probe: Promise<boolean> | null = null;
/** Whether this browser can write H.264 MP4 (WebCodecs) at the time-lapse size. Cached. */
export function canRecordMp4(): Promise<boolean> {
  mp4Probe ??= probeMp4(1920, 1080, 30).then((p) => !!p || probeMp4(1280, 720, 30).then((q) => !!q)).catch(() => false);
  return mp4Probe;
}

const MODE_LABEL: Partial<Record<string, [string, string]>> = {
  sandbox: ['Sandbox', 'sandbox'], mapgrow: ['지도 실험실', 'maplab'], experiment: ['Experiment', 'experiment'], blob: ['블롭', 'blob'], beat: ['점균을 이겨라', 'beat'],
};

let lastUrl = '';
function saveBlob(blob: Blob, name: string): string {
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(blob);
  downloadUrl(lastUrl, name);
  return lastUrl;
}
/** Saves the last time-lapse again (the progress card's "Save again"). */
export function downloadUrl(url: string, name: string): void {
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}

// ---------- caption and fades ----------
const SERIF = "'Literata', Georgia, serif";
const MONO = "'IBM Plex Mono', Consolas, monospace";

interface Caption { label: string; hour: number }

/** Draws the dish canvas into the output frame, then the caption (bottom left) and the fade. */
function compose(g: CanvasRenderingContext2D, src: HTMLCanvasElement, w: number, h: number, cap: Caption, fade: number): void {
  g.fillStyle = '#1c2329';
  g.fillRect(0, 0, w, h);
  g.drawImage(src, 0, 0, w, h);
  const u = h / 1080;
  const pad = Math.round(36 * u);
  const titlePx = Math.max(11, Math.round(30 * u));
  const linePx = Math.max(9, Math.round(19 * u));
  const { hour, minute } = clockParts(cap.hour * 3600);
  const line = `${cap.label.toUpperCase()}   HOUR ${hour}:${String(minute).padStart(2, '0')}`;
  g.font = `600 ${titlePx}px ${SERIF}`;
  const tw = g.measureText('BRAINLESS').width + titlePx * 0.15 * 8;
  g.font = `500 ${linePx}px ${MONO}`;
  const lw = g.measureText(line).width;
  const boxW = Math.max(tw, lw) + pad * 1.2; const boxH = titlePx + linePx + pad * 1.1;
  const grad = g.createLinearGradient(0, h - boxH - pad, 0, h);
  grad.addColorStop(0, 'rgba(18, 22, 26, 0)'); grad.addColorStop(1, 'rgba(18, 22, 26, 0.55)');
  g.fillStyle = grad;
  g.fillRect(0, h - boxH - pad, boxW + pad, boxH + pad);
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#f3eedf';
  g.font = `600 ${titlePx}px ${SERIF}`;
  if ('letterSpacing' in g) (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${(titlePx * 0.15).toFixed(1)}px`;
  g.fillText('BRAINLESS', pad, h - pad - linePx * 1.55);
  if ('letterSpacing' in g) (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${(linePx * 0.08).toFixed(1)}px`;
  g.fillStyle = 'rgba(243, 238, 223, 0.82)';
  g.font = `500 ${linePx}px ${MONO}`;
  g.fillText(line, pad, h - pad);
  if ('letterSpacing' in g) (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
  if (fade < 1) { g.fillStyle = `rgba(0, 0, 0, ${(1 - fade).toFixed(3)})`; g.fillRect(0, 0, w, h); }
}

/** Fade multiplier for frame i of n (0 = black): about half a second at each end. */
export function fadeAt(i: number, n: number, fps: number): number {
  const k = Math.max(1, Math.round(fps * 0.5));
  const s = (t: number) => t * t * (3 - 2 * t);
  return Math.min(1, s(Math.min(1, i / k)), s(Math.min(1, (n - 1 - i) / k)));
}

// ---------- the live dish ----------
/** Runs n sim steps in harness order, stopping at a mode's barrier step to let it act. */
async function drive(l: Look, n: number): Promise<void> {
  while (n > 0) {
    const b = barrierFn?.() ?? null;
    const at = l.sim.stepIndex;
    const k = b && at < b.step && at + n >= b.step ? b.step - at : n;
    await l.runSteps(k, { keepHistory: true });
    n -= k;
    if (b && at < b.step && l.sim.stepIndex >= b.step) await b.reach();
  }
}

/** Resolves on the next drawn frame of l, after running `capture` inside that frame's task. */
function onNextRender(l: Look, capture: () => Promise<void>): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let done = false;
    const timer = window.setTimeout(() => { if (done) return; done = true; l.renderListeners.delete(cb); reject(new Error('접시 그리기가 멈춰서 타임랩스가 중단되었습니다.')); }, 8000);
    const cb = () => {
      if (done) return;
      done = true; window.clearTimeout(timer); l.renderListeners.delete(cb);
      capture().then(resolve, reject);
    };
    l.renderListeners.add(cb);
  });
}

async function waitIdle(l: Look): Promise<void> {
  const t0 = performance.now();
  while (l.stepsInFlight() > 0) {
    if (performance.now() - t0 > 20000) throw new Error('The dish is busy; try again in a moment.');
    await new Promise((r) => window.setTimeout(r, 16));
  }
}

/**
 * Records the next `simHours` of the live dish as a `seconds` long time-lapse. Resolves the file (also
 * saved unless download is false), or null when cancelled. Progress is in the `timelapse` signal.
 */
export async function recordTimelapse(o: TimelapseOptions): Promise<TimelapseResult | null> {
  const l = getLook(); const canvas = getCanvas();
  if (!l || !canvas) throw new Error('There is no dish to record.');
  if (active) throw new Error('A time-lapse is already recording.');
  const run = { cancelled: false, rec: null as FrameRecorder | null };
  active = run;
  const prevExternal = l.externalStepping;
  try {
    let format = o.format;
    let note: string | null = null;
    if (format === 'mp4' && !(await canRecordMp4())) {
      format = 'gif';
      note = '이 브라우저는 H.264 영상을 인코딩할 수 없어 타임랩스를 GIF로 저장했습니다.';
    }
    const seconds = Math.max(1, Math.min(60, o.seconds));
    const sps = l.sim.params[0]?.secondsPerStep ?? 2;
    const [defLabel, defSlug] = MODE_LABEL[mode.value] ?? ['Lab', 'lab'];
    const label = o.label ?? defLabel; const slug = o.slug ?? defSlug;
    const fade = o.fade ?? true;
    const setup = (f: TimelapseFormat) => {
      const fps = TIMELAPSE_FPS[f];
      const [mw, mh] = MAX_SIZE[f];
      const size = fitEven(canvas.width, canvas.height, mw, mh);
      const onProgress = (p: RecorderProgress) => { if (p.stage === 'finish' && p.total > 0) timelapse.value = { phase: 'encode', format: f, frac: p.done / p.total }; };
      return createRecorder({ format: f, width: size.width, height: size.height, fps, onProgress });
    };
    let rec: FrameRecorder;
    try { rec = await setup(format); } catch (e) {
      if (format !== 'mp4') throw e;
      format = 'gif';
      note = '영상 인코더가 시작되지 않아 타임랩스를 GIF로 저장했습니다.';
      rec = await setup(format);
    }
    const { fps, width, height } = rec;
    const frames = Math.round(seconds * fps);
    const schedule = stepSchedule((o.simHours * 3600) / sps, frames);
    run.rec = rec;

    // The output frame is composed on a 2D canvas: the dish, then the caption and fade.
    const out = document.createElement('canvas');
    out.width = width; out.height = height;
    const g = out.getContext('2d', { alpha: false })!;
    await Promise.all([document.fonts.load(`600 30px ${SERIF}`), document.fonts.load(`500 19px ${MONO}`)]).catch(() => {});

    timelapse.value = { phase: 'capture', format, frame: 0, frames, hour: l.sim.simSeconds / 3600, frac: 0 };
    timelapseCue();
    await waitIdle(l);
    l.externalStepping = true;
    const capStart = l.sim.simSeconds / 3600;
    for (let i = 0; i < frames; i++) {
      if (run.cancelled) break;
      if (getLook() !== l) throw new Error('The dish changed, so the time-lapse stopped.');
      if (schedule[i]! > 0) await drive(l, schedule[i]!);
      if (run.cancelled) break;
      await onNextRender(l, () => {
        compose(g, canvas, width, height, { label, hour: l.sim.simSeconds / 3600 }, fade ? fadeAt(i, frames, fps) : 1);
        return rec.addFrame(out);
      });
      if (i % 3 === 0 || i === frames - 1) timelapse.value = { phase: 'capture', format, frame: i + 1, frames, hour: l.sim.simSeconds / 3600, frac: (i + 1) / frames };
    }
    const capEnd = l.sim.simSeconds / 3600;
    l.externalStepping = prevExternal;
    if (run.cancelled) { rec.cancel(); timelapse.value = { phase: 'idle' }; return null; }

    timelapse.value = { phase: 'encode', format, frac: 0 };
    const blob = await rec.finish();
    const name = `brainless-${slug}-timelapse.${format}`;
    const url = o.download === false ? URL.createObjectURL(blob) : saveBlob(blob, name);
    timelapse.value = { phase: 'done', format, name, bytes: blob.size, url, note, startHour: capStart, endHour: capEnd };
    timelapseCue();
    if (note) showToast(note);
    return { blob, name, format, codec: rec.codec, frames: rec.frames, fps, width, height, startHour: capStart, endHour: capEnd };

  } catch (e) {
    l.externalStepping = prevExternal;
    if (run.cancelled) { timelapse.value = { phase: 'idle' }; return null; }
    run.rec?.cancel();
    const message = e instanceof Error ? e.message : String(e);
    timelapse.value = { phase: 'error', message };
    throw e;
  } finally {
    if (active === run) active = null;
  }
}

/**
 * Encodes any stream of frames (stored Blob snapshots, a replay) into a time-lapse file with the same
 * settings as recordTimelapse. Each frame is drawn by `draw(g, i)` onto a width x height 2D canvas, or
 * given as a ready RecorderSource.
 */
export async function encodeFrames(o: { format: TimelapseFormat; width: number; height: number; frames: number; source: (i: number) => Promise<RecorderSource> | RecorderSource }): Promise<Blob> {
  const fps = TIMELAPSE_FPS[o.format];
  const rec = await createRecorder({ format: o.format, width: o.width, height: o.height, fps });
  for (let i = 0; i < o.frames; i++) await rec.addFrame(await o.source(i));
  return rec.finish();
}

declare global { interface Window { __TIMELAPSE__?: Record<string, unknown> } }
if (typeof window !== 'undefined') window.__TIMELAPSE__ = { recordTimelapse, cancelTimelapse, canRecordMp4, timelapse };
