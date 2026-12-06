// Lab clock speeds (DESIGN 3 and 10, PLAN M4 task 4). Pure, no DOM, no GPU.
//
// "1x" is one simulated minute per real second (SIM_SECONDS_PER_X). The real organism moves about
// a centimetre an hour, so true real time would look frozen; at 10x a 26-hour Tokyo run takes about
// 2.6 minutes, inside DESIGN's 3 to 8 minute run. The chips ask for a rate; the clock shows the rate
// ACHIEVED, measured from the sim clock, because the GPU caps the steps per frame.

export const SIM_SECONDS_PER_X = 60;

export type SpeedId = 'pause' | '1x' | '10x' | '100x' | '1000x';

export const SPEEDS: readonly { id: SpeedId; x: number; label: string; key: string }[] = [
  { id: 'pause', x: 0, label: 'Pause', key: 'Space' },
  { id: '1x', x: 1, label: '1x', key: '' },
  { id: '10x', x: 10, label: '10x', key: '' },
  { id: '100x', x: 100, label: '100x', key: '' },
  { id: '1000x', x: 1000, label: '1000x', key: '' },
];

/** Sim seconds per real second for a speed (0 when paused). */
export function simRateFor(id: SpeedId): number {
  return (SPEEDS.find((s) => s.id === id)?.x ?? 0) * SIM_SECONDS_PER_X;
}

/** "Hour 26" for the clock face, plus minutes for the mono readout. */
export function clockParts(simSeconds: number): { hour: number; minute: number } {
  const s = Math.max(0, simSeconds);
  return { hour: Math.floor(s / 3600), minute: Math.floor((s % 3600) / 60) };
}

/** Achieved speed in "x" over a trailing window of (real, sim) samples. */
export class AchievedMeter {
  private samples: { real: number; sim: number }[] = [];
  constructor(private readonly window = 1.0) {}

  push(realSeconds: number, simSeconds: number): void {
    const last = this.samples[this.samples.length - 1];
    // A sim clock that runs backwards (a new dish) restarts the window.
    if (last && simSeconds < last.sim) this.samples = [];
    this.samples.push({ real: realSeconds, sim: simSeconds });
    while (this.samples.length > 2 && realSeconds - this.samples[1]!.real >= this.window) this.samples.shift();
  }

  /** Achieved x, or 0 before there is a usable window. */
  get x(): number {
    const a = this.samples[0]; const b = this.samples[this.samples.length - 1];
    if (!a || !b || b.real - a.real < 0.2) return 0;
    return (b.sim - a.sim) / (b.real - a.real) / SIM_SECONDS_PER_X;
  }

  reset(): void { this.samples = []; }
}

/** "9.8x", "120x", "1000x": two significant figures under 100. */
export function formatX(x: number): string {
  if (x <= 0) return '0x';
  if (x < 10) return `${x.toFixed(1)}x`;
  return `${Math.round(x)}x`;
}

/**
 * Adapts the per-frame step cap to keep the frame rate up. `bound` is the fraction of frames in the
 * window whose steps were clipped by the cap. The cap only moves while it is what limits the clock:
 * a slow frame with few steps (a busy GPU, a big render) says nothing about the step budget, and
 * shrinking then collapsed the cap to its floor and the top speeds ran slower than 10x (critic r00).
 * Shrinks below 40 fps, grows above 50 (fast forward trades a little smoothness for speed).
 */
export function adaptStepCap(cap: number, fps: number, bound = 1, min = 4, max = 512): number {
  if (bound < 0.5) return cap;
  if (fps < 40) return Math.max(min, Math.floor(cap * 0.85));
  if (fps > 50) return Math.min(max, Math.max(cap + 1, Math.round(cap * 1.12)));
  return cap;
}

/**
 * The most a dish has been measured to reach (its ceiling, in x) after running capped: the achieved
 * speed when it fell short of the ask, else null (the ask was met, so the ceiling is at least that).
 */
export function ceilingFrom(askedX: number, achievedX: number): number | null {
  if (askedX <= 0 || achievedX <= 0) return null;
  return achievedX < askedX * 0.9 ? achievedX : null;
}

export interface SpeedChip { id: SpeedId; label: string; tip: string }

/**
 * The chips the clock offers, honest to the dish (T8): every speed it reaches, then one top chip.
 * With no measured ceiling yet the top chip is "Max" (it asks for 1000x). A speed the dish cannot
 * reach (its ceiling under 90% of it) is not offered, except 1x and 10x; the top chip then reads what it achieves.
 */
export function offeredSpeeds(ceiling: number | null, ids: readonly SpeedId[] = SPEEDS.map((s) => s.id)): SpeedChip[] {
  const out: SpeedChip[] = [];
  const top = ids[ids.length - 1]!;
  for (const id of ids) {
    const q = SPEEDS.find((s) => s.id === id)!;
    if (id === 'pause') { out.push({ id, label: q.label, tip: '시계를 멈춥니다.' }); continue; }
    // 1x and 10x always stay (a slow or busy machine still gets the everyday speeds); 100x and up go when out of reach.
    const reach = ceiling === null || ceiling >= q.x * 0.9 || q.x <= 10;
    if (id !== top && reach) { out.push({ id, label: q.label, tip: `${q.x} simulated minutes per second.` }); continue; }
    if (id === top) {
      const label = ceiling !== null && !reach ? `Max ${formatX(ceiling)}` : q.x >= 1000 ? 'Max' : q.label;
      out.push({ id, label, tip: ceiling !== null && !reach ? `About ${formatX(ceiling)}: as fast as this dish runs on your graphics card.` : '이 접시가 그래픽 카드에서 낼 수 있는 가장 빠른 속도.' });
    }
  }
  return out;
}
