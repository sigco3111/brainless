// "While you were away" time-lapse (PLAN M7 task 4, QA shot S12). The offline catch-up (catchup.ts) records
// keyframes of the coarse dish: its thickness export (R thickness, G vein strength, B front-ness, A slime)
// packed into an rgba8 texture array, plus how much of each oat is left. Playback writes the keyframes,
// interpolated in time and upsampled, into the live dish's own export texture in place of the sim export
// (look.exportOverride), so the time-lapse is drawn by the real gel field, floor shader, lighting and props.
// The ease into the live dish crossfades the last keyframe into the live export.
//
// timelapseFrames() hands the playback out frame by frame as ImageBitmaps, the generic interface the
// MP4 and GIF recorder (built in parallel) can consume later.
import type { Look } from '../../app/tools.ts';
import type { FoodView } from '../../render/food.ts';

const PACK_WGSL = /* wgsl */ `
struct U { layer: u32, outW: u32, p0: u32, p1: u32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var dst: texture_storage_2d_array<rgba8unorm, write>;
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= u.outW || g.y >= u.outW) { return; }
  let uv = (vec2f(g.xy) + 0.5) / f32(u.outW);
  let v = textureSampleLevel(src, smp, uv, 0.0);
  textureStore(dst, vec2i(g.xy), i32(u.layer), clamp(v, vec4f(0.0), vec4f(1.0)));
}
`;

const PLAY_WGSL = /* wgsl */ `
struct U { la: u32, lb: u32, t: f32, live: f32, N: u32, p0: u32, p1: u32, p2: u32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var kf: texture_2d_array<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var liveTex: texture_2d<f32>;
@group(0) @binding(4) var dst: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= u.N || g.y >= u.N) { return; }
  let uv = (vec2f(g.xy) + 0.5) / f32(u.N);
  let a = textureSampleLevel(kf, smp, uv, i32(u.la), 0.0);
  let b = textureSampleLevel(kf, smp, uv, i32(u.lb), 0.0);
  var v = mix(a, b, u.t);
  if (u.live > 0.0) { v = mix(v, textureLoad(liveTex, vec2i(g.xy), 0), u.live); }
  textureStore(dst, vec2i(g.xy), v);
}
`;

/** One recorded moment of the away run. */
export interface Keyframe {
  simSeconds: number;
  /** Remaining fraction of each food, in the dish's food-list order. */
  food: Float32Array;
  /** The Blob was a sclerotium at this moment (dormant stretches play faster). */
  dormant?: boolean;
  /** Texture layer holding the picture (set by the store; repeats share the last layer). */
  layer?: number;
}

/** Playback weight of a stretch between two keyframes: dormant stretches get a fifth of the screen time. */
export const DORMANT_WEIGHT = 0.2;

/** Keyframes of the coarse run on the GPU (rgba8 texture array at `size` squared) plus their food state. */
export class KeyframeStore {
  readonly texture: GPUTexture;
  readonly frames: Keyframe[] = [];
  private readonly device: GPUDevice;
  private readonly pipe: GPUComputePipeline;
  private readonly ubuf: GPUBuffer;
  private readonly sampler: GPUSampler;
  private readonly view: GPUTextureView;
  private bg: { src: GPUTexture; bg: GPUBindGroup } | null = null;

  constructor(device: GPUDevice, readonly size: number, readonly capacity: number) {
    this.device = device;
    this.texture = device.createTexture({
      label: 'blob.keyframes', size: [size, size, Math.max(1, capacity)], format: 'rgba8unorm', dimension: '2d',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.view = this.texture.createView({ dimension: '2d-array' });
    this.pipe = device.createComputePipeline({ label: 'blob.kf-pack', layout: 'auto', compute: { module: device.createShaderModule({ code: PACK_WGSL }), entryPoint: 'main' } });
    this.ubuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  }

  private layers = 0;
  get full(): boolean { return this.layers >= this.capacity; }

  /** Adds a moment whose picture is the last captured one (a sleeping Blob does not change). */
  repeat(frame: Keyframe): void {
    if (this.layers === 0) return;
    this.frames.push({ ...frame, layer: this.layers - 1 });
  }

  /** Packs `src` (a thickness export, rgba16float) into the next layer. Encode in its own submit. */
  capture(enc: GPUCommandEncoder, src: GPUTexture, frame: Keyframe): void {
    if (this.full) return;
    if (!this.bg || this.bg.src !== src) {
      this.bg = {
        src, bg: this.device.createBindGroup({
          layout: this.pipe.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: { buffer: this.ubuf } }, { binding: 1, resource: src.createView() }, { binding: 2, resource: this.sampler }, { binding: 3, resource: this.view }],
        }),
      };
    }
    this.device.queue.writeBuffer(this.ubuf, 0, new Uint32Array([this.layers, this.size, 0, 0]));
    const p = enc.beginComputePass({ label: 'blob.kf-pack' });
    p.setPipeline(this.pipe); p.setBindGroup(0, this.bg.bg);
    p.dispatchWorkgroups(Math.ceil(this.size / 16), Math.ceil(this.size / 16));
    p.end();
    this.frames.push({ ...frame, layer: this.layers++ });
  }

  destroy(): void { this.texture.destroy(); this.ubuf.destroy(); }
}

/** An event shown as a notebook note at its moment of the time-lapse. */
export interface TimelapseNote { simSeconds: number; text: string }

/**
 * Plays a KeyframeStore into the live dish: setTime(u) picks the moment (0..1 over the recorded span),
 * setLive(a) crossfades toward the live export. While attached, the look draws the keyframes instead of the
 * sim export.
 */
export class TimelapsePlayer {
  private readonly device: GPUDevice;
  private readonly pipe: GPUComputePipeline;
  private readonly ubuf: GPUBuffer;
  private readonly liveCopy: GPUTexture;
  private readonly bg: GPUBindGroup;
  private readonly words = new ArrayBuffer(32);
  private u = 0;
  private live = 0;
  private foodTemplate: FoodView[];
  private lastFoodKey = '';

  constructor(private readonly look: Look, readonly store: KeyframeStore) {
    const device = look.device;
    this.device = device;
    const N = look.sim.size;
    this.liveCopy = device.createTexture({ label: 'blob.live-copy', size: [N, N], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.pipe = device.createComputePipeline({ label: 'blob.kf-play', layout: 'auto', compute: { module: device.createShaderModule({ code: PLAY_WGSL }), entryPoint: 'main' } });
    this.ubuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.bg = device.createBindGroup({
      layout: this.pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.ubuf } }, { binding: 1, resource: store.texture.createView({ dimension: '2d-array' }) },
        { binding: 2, resource: sampler }, { binding: 3, resource: this.liveCopy.createView() }, { binding: 4, resource: look.sim.thickness.createView() },
      ],
    });
    const size = look.sim.size;
    this.foodTemplate = look.sim.food.map((f) => ({ id: f.id, kind: look.foodKinds.get(f.id) ?? 'oat', ratio: f.P0 / Math.max(1e-6, f.P0 + f.C0), x: f.x / size, y: f.y / size, radius: f.r / size, remaining: 1 }));
  }

  /** Recorded span in sim seconds (first to last keyframe). */
  get span(): { start: number; end: number } {
    const f = this.store.frames;
    return { start: f[0]?.simSeconds ?? 0, end: f[f.length - 1]?.simSeconds ?? 0 };
  }

  /** Cumulative playback weight at each keyframe (0 .. 1), so dormant stretches pass quickly. */
  private warpCache: Float64Array | null = null;
  private get warp(): Float64Array {
    if (this.warpCache && this.warpCache.length === this.store.frames.length) return this.warpCache;
    const f = this.store.frames;
    const c = new Float64Array(Math.max(1, f.length));
    for (let i = 1; i < f.length; i++) c[i] = c[i - 1]! + (f[i - 1]!.dormant && f[i]!.dormant ? DORMANT_WEIGHT : 1) * (f[i]!.simSeconds - f[i - 1]!.simSeconds);
    const tot = c[c.length - 1]! || 1;
    for (let i = 0; i < c.length; i++) c[i] = c[i]! / tot;
    this.warpCache = c;
    return c;
  }

  /** Sim time at playback position u (0..1), through the warp. */
  simAt(u: number): number {
    const f = this.store.frames;
    if (f.length < 2) return f[0]?.simSeconds ?? 0;
    const x = Math.max(0, Math.min(1, u));
    let i = 0;
    while (i < f.length - 2 && this.warp[i + 1]! <= x) i++;
    const w0 = this.warp[i]!; const w1 = this.warp[i + 1]!;
    const t = w1 > w0 ? (x - w0) / (w1 - w0) : 0;
    return f[i]!.simSeconds + (f[i + 1]!.simSeconds - f[i]!.simSeconds) * Math.max(0, Math.min(1, t));
  }

  attach(): void {
    this.look.exportOverride = (enc) => this.encode(enc);
    this.look.gel.resetHistory();
  }

  detach(): void {
    if (this.look.exportOverride) this.look.exportOverride = null;
    this.look.syncFood();
  }

  setTime(u: number): void { this.u = Math.max(0, Math.min(1, u)); this.syncFood(); }
  setLive(a: number): void { this.live = Math.max(0, Math.min(1, a)); if (this.live > 0) this.look.syncFood(); }

  private frameAt(): { a: number; b: number; t: number } {
    const n = this.store.frames.length;
    if (n <= 1) return { a: 0, b: 0, t: 0 };
    const target = this.simAt(this.u);
    const f = this.store.frames;
    let i = 0;
    while (i < n - 2 && f[i + 1]!.simSeconds <= target) i++;
    const s0 = f[i]!.simSeconds; const s1 = f[i + 1]!.simSeconds;
    return { a: i, b: i + 1, t: s1 > s0 ? Math.max(0, Math.min(1, (target - s0) / (s1 - s0))) : 0 };
  }

  private syncFood(): void {
    if (this.live > 0) return;
    const { a, b, t } = this.frameAt();
    const fa = this.store.frames[a]?.food; const fb = this.store.frames[b]?.food;
    if (!fa || !fb) return;
    const views = this.foodTemplate.map((v, i) => ({ ...v, remaining: (fa[i] ?? 1) * (1 - t) + (fb[i] ?? 1) * t }));
    const key = views.map((v) => v.remaining.toFixed(3)).join(',');
    if (key === this.lastFoodKey) return;
    this.lastFoodKey = key;
    this.look.world.food.sync(views);
  }

  private encode(enc: GPUCommandEncoder): void {
    const sim = this.look.sim;
    if (this.live > 0) {
      sim.encodeExport(enc);
      enc.copyTextureToTexture({ texture: sim.thickness }, { texture: this.liveCopy }, [sim.size, sim.size]);
    }
    const { a, b, t } = this.frameAt();
    const u32 = new Uint32Array(this.words); const f32 = new Float32Array(this.words);
    const fr = this.store.frames;
    u32[0] = fr[a]?.layer ?? 0; u32[1] = fr[b]?.layer ?? 0; f32[2] = t; f32[3] = this.live; u32[4] = sim.size;
    this.device.queue.writeBuffer(this.ubuf, 0, this.words);
    const p = enc.beginComputePass({ label: 'blob.kf-play' });
    p.setPipeline(this.pipe); p.setBindGroup(0, this.bg);
    p.dispatchWorkgroups(Math.ceil(sim.size / 16), Math.ceil(sim.size / 16));
    p.end();
  }

  destroy(): void {
    this.detach();
    void this.device.queue.onSubmittedWorkDone().then(() => { this.liveCopy.destroy(); this.ubuf.destroy(); });
  }
}

/** A finite run of frames (the generic recorder interface: frames() yields one ImageBitmap per frame). */
export interface FrameSource {
  width: number;
  height: number;
  fps: number;
  count: number;
  frames(): AsyncGenerator<ImageBitmap, void, void>;
}

/**
 * Resolves after the look's next drawn frame, running `grab` inside that frame's task (a WebGPU canvas
 * only holds its picture until the task ends).
 */
export function nextRender<T>(look: Look, grab: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => { look.renderListeners.delete(cb); reject(new Error('접시 그리기가 멈췄습니다.')); }, 8000);
    const cb = () => { window.clearTimeout(timer); look.renderListeners.delete(cb); try { resolve(grab()); } catch (e) { reject(e as Error); } };
    look.renderListeners.add(cb);
  });
}

/**
 * The time-lapse as a FrameSource: each frame is drawn by the live look at playback position i / (n - 1)
 * and grabbed from its canvas in the same task. `onFrame(u)` lets the caller update an overlay per frame.
 */
export function timelapseFrames(look: Look, player: TimelapsePlayer, opts: { seconds: number; fps?: number; onFrame?: (u: number) => void }): FrameSource {
  const fps = opts.fps ?? 30;
  const count = Math.max(2, Math.round(opts.seconds * fps));
  const canvas = look.world.renderer.domElement as HTMLCanvasElement;
  return {
    width: canvas.width, height: canvas.height, fps, count,
    async *frames() {
      for (let i = 0; i < count; i++) {
        const u = i / (count - 1);
        player.setTime(u);
        opts.onFrame?.(u);
        yield await nextRender(look, () => createImageBitmap(canvas));
      }
    },
  };
}
