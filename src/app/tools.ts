// The tool tray's effect on the dish (PLAN M4 task 3): the same sim painters src/debug and the look
// use. Oat = sim.addFood, water / light / salt = sim.paint (humidity, light, repel), scalpel = sim.cut.
// Pointer positions become dish units by a ray from the camera onto the agar plane, so tools work in
// Macro and Bench alike. Light the player paints is also drawn: it goes into the floor's level mask
// (R = light on the agar), the same texture the Tokyo light mask uses.
// M5 tray (PLAN M5 task 7): food tablets = sim.addFood with the tablet's P and C; bitter bridge =
// a persistent quinine strip (sim.addBitterBridge) plus a rendered agar slab (render/level.ts BridgeStrips); fuse = an attractant strip that
// draws two plasmodia together (sim.fusePlasmodia); the environment controller and the strain selector act
// through hooks (sim.setPulseSchedule; setStrain still falls back as noted at its hook).
import { rasterToRects } from '../maplab/region.ts';
/** Oat crumb radius for food stencils (dish units, drawn about 3 mm long): small enough that letters read. */
const STENCIL_CRUMB_R = 0.0035;
import * as THREE from 'three/webgpu';
import { AGAR_TOP, DISH_R } from '../render/floor.ts';
import type { LookApi, LookShellApi } from '../render/look.ts';
import { OAT_SCALE, SaltMarks, TABLET_RATIOS } from '../render/food.ts';
import { BridgeStrips } from '../render/level.ts';
import { strainById } from '../data/strains.ts';
import { withOverrides, type Params } from '../sim/physarum/params.ts';
import type { PulseSchedule, ToolId } from './state.ts';

export type Look = LookApi & LookShellApi;
export interface DishPoint { x: number; y: number }

/** Brush sizes in dish units (the dish is 1 wide; DISH_R = 0.47). */
export const TOOL_SPEC: Record<ToolId, { radius: number; drag: boolean }> = {
  tweezers: { radius: 0.012, drag: false },
  pipette: { radius: 0.03, drag: true },
  projector: { radius: 0.028, drag: true },
  salt: { radius: 0.018, drag: false },
  scalpel: { radius: 0.004, drag: true },
  // A tablet is a little bigger than an oat flake's footprint.
  tablets: { radius: 0.013, drag: false },
  // Half width of the strip: the paper's bridge was 15 mm wide on a far bigger dish; this is about 2.7 mm.
  bridge: { radius: 0.014, drag: true },
  fuse: { radius: 0.01, drag: true },
  env: { radius: 0, drag: false },
  strain: { radius: 0, drag: false },
  // One drop of food colouring from a pipette, about 3 mm across on a 9 cm dish (a 1 mm drop was too small to see).
  dye: { radius: 0.016, drag: false },
};

/** Nutrient in one tablet (P + C), the same total as an oat flake from the tweezers (60 + 30). */
export const TABLET_TOTAL = 90;
/** Repellent strength painted under a bitter bridge (0..1; sim.paint repel, scaled by wRepel times h). */
export const BRIDGE_REPEL = 0.8;

/**
 * Hooks the sim side may expose (M5 behavior work). Each is optional: the tray checks for it and
 * falls back as noted, so the UI works before the behavior models land.
 */
export interface SimToolHooks {
  /** Periodic cold or dry pulses (level 8, D7): PhysarumSim.setPulseSchedule (minutes converted to sim seconds). null stops them. */
  setPulseSchedule?(s: PulseSchedule | null): void;
  /** Join the two plasmodia at a and b (level 7 transfer by fusion): PhysarumSim.fusePlasmodia. */
  fusePlasmodia?(a: DishPoint, b: DishPoint): void;
  /** A persistent quinine strip the mold can habituate to: PhysarumSim.addBitterBridge. */
  addBitterBridge?(a: DishPoint, b: DishPoint, halfWidth: number): void;
  /** TODO(setStrain): switch the strain (params and gel tint). Fallback: genome written into every lane's params. */
  setStrain?(id: string): void;
}
const hooksOf = (look: Look): SimToolHooks => {
  const sim = look.sim;
  const own = sim as unknown as SimToolHooks;
  return {
    setPulseSchedule: (s) => sim.setPulseSchedule(s ? { interval: s.intervalMin * 60, duration: s.durationMin * 60, kind: s.kind, count: s.count } : null),
    fusePlasmodia: (a, b) => { sim.fusePlasmodia(a.x, a.y, b.x, b.y); },
    addBitterBridge: (a, b, halfWidth) => { sim.addBitterBridge(a.x, a.y, b.x, b.y, halfWidth, 'quinine'); },
    ...(typeof own.setStrain === 'function' ? { setStrain: own.setStrain.bind(sim) } : {}),
  };
};
/** True when the sim exposes the pulse scheduler (the env card says so when it does not). */
export const hasPulseHook = (look: Look | null): boolean => !!look && typeof hooksOf(look).setPulseSchedule === 'function';

const ray = new THREE.Raycaster();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -AGAR_TOP);
const hit = new THREE.Vector3();

/** Screen point (CSS px in the canvas) to dish units, or null when it misses the agar. */
export function screenToDish(look: Look, canvas: HTMLCanvasElement, clientX: number, clientY: number): DishPoint | null {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, look.world.camera);
  if (!ray.ray.intersectPlane(plane, hit)) return null;
  const p = { x: hit.x + 0.5, y: hit.z + 0.5 };
  return Math.hypot(p.x - 0.5, p.y - 0.5) <= DISH_R - 0.01 ? p : null;
}

/**
 * Placement rules for oats and tablets (T4): not on top of other food, not hanging over the rim, and not
 * where the HUD hides it (the caller passes the screen rects of the tray and the drawers). Returns the
 * reason in plain English, or null when the spot is fine.
 */
export function placementProblem(look: Look, canvas: HTMLCanvasElement, p: DishPoint, r: number, blockers: readonly DOMRect[]): string | null {
  const size = look.sim.size;
  const half = r * OAT_SCALE * 0.75; // a flake's footprint radius, about
  if (Math.hypot(p.x - 0.5, p.y - 0.5) > DISH_R - half) return '가장자리에 너무 가깝습니다. 조금 더 안쪽에 떨어뜨리세요.';
  for (const f of look.sim.food) {
    const fr = (f.r / size) * OAT_SCALE * 0.75;
    if (Math.hypot(p.x - f.x / size, p.y - f.y / size) < (half + fr) * 0.8) return '이미 먹이가 있습니다. 빈 한천에 떨어뜨리세요.';
  }
  for (const [dx, dy] of [[0, 0], [half, 0], [-half, 0], [0, half], [0, -half]] as const) {
    const s = dishToScreen(look, canvas, { x: p.x + dx, y: p.y + dy });
    if (s && blockers.some((b) => s.x >= b.left && s.x <= b.right && s.y >= b.top && s.y <= b.bottom)) return '그 자리는 트레이 아래입니다. 보이는 곳에 떨어뜨리세요.';
  }
  return null;
}

/** Dish units to CSS px in the canvas (for labels and flashes); null when behind the camera. */
export function dishToScreen(look: Look, canvas: HTMLCanvasElement, p: DishPoint, out = new THREE.Vector3()): { x: number; y: number } | null {
  out.set(p.x - 0.5, AGAR_TOP, p.y - 0.5).project(look.world.camera);
  if (out.z > 1) return null;
  const r = canvas.getBoundingClientRect();
  return { x: r.left + ((out.x + 1) / 2) * r.width, y: r.top + ((1 - out.y) / 2) * r.height };
}

/** Player light drawn on the agar: paints into the floor's level mask R channel. */
class LightMask {
  private tex: THREE.DataTexture | null = null;
  private data: Uint8Array | Uint8ClampedArray | null = null;
  private size = 0;
  private pool = 1;
  constructor(private readonly look: Look) {}

  private ensure(): boolean {
    if (this.tex) return true;
    const U = this.look.world.floor.uniforms;
    const cur = U.levelMask.value as THREE.DataTexture | null;
    const img = cur?.image as { data?: Uint8Array | Uint8ClampedArray; width?: number } | undefined;
    if (cur && img?.data && (img.width ?? 0) >= 64) {
      this.tex = cur; this.data = img.data; this.size = img.width!;
    } else {
      this.size = 512;
      this.data = new Uint8Array(this.size * this.size * 4);
      this.tex = new THREE.DataTexture(this.data, this.size, this.size, THREE.RGBAFormat, THREE.UnsignedByteType);
      this.tex.colorSpace = THREE.NoColorSpace;
      this.tex.minFilter = THREE.LinearFilter; this.tex.magFilter = THREE.LinearFilter;
      this.tex.needsUpdate = true;
      U.levelMask.value = this.tex;
    }
    if (U.lightPool.value <= 0) U.lightPool.value = this.pool;
    return true;
  }

  /**
   * Capsule into R (max blend). The feather is wide and centred on the sim's light edge (r), so the floor
   * draws a soft pool of light whose half-bright line is where the organism starts to feel it.
   */
  paint(a: DishPoint, b: DishPoint, r: number): void {
    if (!this.ensure() || !this.data || !this.tex) return;
    const n = this.size; const d = this.data;
    const feather = Math.max(1.5 / n, r * 0.8);
    const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - r - feather) * n)); const x1 = Math.min(n - 1, Math.ceil((Math.max(a.x, b.x) + r + feather) * n));
    const y0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - r - feather) * n)); const y1 = Math.min(n - 1, Math.ceil((Math.max(a.y, b.y) + r + feather) * n));
    const bx = b.x - a.x; const by = b.y - a.y; const bb = Math.max(1e-12, bx * bx + by * by);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const u = (x + 0.5) / n; const v = (y + 0.5) / n;
        const t = Math.max(0, Math.min(1, ((u - a.x) * bx + (v - a.y) * by) / bb));
        const dist = Math.hypot(u - a.x - bx * t, v - a.y - by * t);
        const k = 1 - Math.min(1, Math.max(0, (dist - r + feather * 0.5) / feather));
        if (k <= 0) continue;
        const i = (y * n + x) * 4;
        d[i] = Math.max(d[i]!, Math.round(255 * k * k * (3 - 2 * k)));
      }
    }
    this.tex.needsUpdate = true;
  }

  /** A lit raster (w x w over the dish square) into R (max blend), for stencils. */
  paintGrid(lit: Uint8Array, w: number): void {
    if (!this.ensure() || !this.data || !this.tex) return;
    const n = this.size; const d = this.data;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (lit[Math.floor((y / n) * w) * w + Math.floor((x / n) * w)]) d[(y * n + x) * 4] = 255;
    }
    this.tex.needsUpdate = true;
  }

  setVisible(on: boolean): void {
    const U = this.look.world.floor.uniforms;
    if (on) { if (U.lightPool.value <= 0) U.lightPool.value = this.pool; }
    else { if (U.lightPool.value > 0) this.pool = U.lightPool.value; U.lightPool.value = 0; }
  }
}

/** Applies tools to one look. Created per dish. */
export class ToolApplier {
  readonly light: LightMask;
  private bridges: BridgeStrips | null = null;
  /** Salt pinches on the agar and the sim step each was dropped at (the brine fades with repelDecay). */
  private salt: SaltMarks | null = null;
  private saltSteps: number[] = [];
  /** Lane params before the first strain change (strains apply on top of these, not on each other). */
  private baseParams: Params[] | null = null;
  constructor(readonly look: Look) { this.light = new LightMask(look); }

  /**
   * Stencil (D-018): light over the lit raster (painted to the sim as merged rectangles and drawn on
   * the agar), or oats at the given dish points. Returns how many painters or oats were laid.
   */
  stencil(lit: Uint8Array | null, w: number, oats: readonly { x: number; y: number }[]): number {
    const sim = this.look.sim;
    if (lit) {
      const rects = rasterToRects(lit, w);
      for (const polygon of rects) sim.paint({ channel: 'light', shape: { polygon }, value: 1, mode: 'max' });
      this.light.paintGrid(lit, w);
      return rects.length;
    }
    for (const p of oats) sim.addFood(p.x, p.y, STENCIL_CRUMB_R, 40, 20);
    this.look.syncFood();
    return oats.length;
  }

  /** Single click or the start of a stroke. */
  begin(tool: ToolId, p: DishPoint): void {
    const sim = this.look.sim;
    const r = TOOL_SPEC[tool].radius;
    if (tool === 'tweezers') {
      sim.addFood(p.x, p.y, r, 60, 30);
      this.look.syncFood();
    } else if (tool === 'tablets') {
      const t = TABLET_RATIOS[Math.max(0, Math.min(TABLET_RATIOS.length - 1, this.tabletIndex))]!;
      const id = sim.addFood(p.x, p.y, r, TABLET_TOTAL * t.protein, TABLET_TOTAL * (1 - t.protein));
      this.look.foodKinds.set(id, 'tablet');
      this.look.syncFood();
    } else if (tool === 'salt') {
      sim.paint({ channel: 'repel', shape: { circle: [p.x, p.y, r] }, value: 1, mode: 'max' });
      if (!this.salt) { this.salt = new SaltMarks(); this.look.world.scene.add(this.salt.group); }
      this.salt.add(p.x, p.y, r, this.saltSteps.length + 1);
      this.saltSteps.push(sim.stepIndex);
    } else if (tool === 'pipette' || tool === 'projector') {
      this.stroke(tool, p, p);
    } else if (tool === 'dye') {
      this.look.dropDye(p.x, p.y, r);
    }
  }

  /** Per frame: salt grains dissolve and their brine ring fades with the repellent they painted. */
  frame(): void {
    if (!this.salt) return;
    const sim = this.look.sim;
    const decay = Math.min(0.5, Math.max(0, sim.params[0]?.repelDecay ?? 0.002));
    this.salt.setBacklight(this.look.world.floor.uniforms.lightBox.value);
    this.saltSteps.forEach((s0, i) => this.salt!.update(i, Math.pow(1 - decay, Math.max(0, sim.stepIndex - s0))));
  }

  /** Drag segment for the painting tools. */
  stroke(tool: ToolId, a: DishPoint, b: DishPoint): void {
    const r = TOOL_SPEC[tool].radius;
    if (tool === 'pipette') this.look.sim.paint({ channel: 'humidity', shape: { capsule: [a.x, a.y, b.x, b.y, r] }, value: 1, mode: 'max' });
    else if (tool === 'projector') {
      this.look.sim.paint({ channel: 'light', shape: { capsule: [a.x, a.y, b.x, b.y, r] }, value: 1, mode: 'max' });
      this.light.paint(a, b, r);
    }
  }

  /** Scalpel: one cut along the dragged line. */
  cut(a: DishPoint, b: DishPoint): void {
    this.look.sim.cut(a.x, a.y, b.x, b.y, TOOL_SPEC.scalpel.radius);
  }

  /** Food tablet ratio in hand (index into TABLET_RATIOS). */
  tabletIndex = 3;

  /** Line tools on release: scalpel cuts, the bitter bridge lays a strip, the fuse joins two plasmodia. */
  line(tool: ToolId, a: DishPoint, b: DishPoint): void {
    if (tool === 'scalpel') { this.cut(a, b); return; }
    const r = TOOL_SPEC[tool].radius;
    const hooks = hooksOf(this.look);
    if (tool === 'bridge') {
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.01) return;
      if (hooks.addBitterBridge) hooks.addBitterBridge(a, b, r);
      else this.look.sim.paint({ channel: 'repel', shape: { capsule: [a.x, a.y, b.x, b.y, r] }, value: BRIDGE_REPEL, mode: 'max' });
      if (!this.bridges) { this.bridges = new BridgeStrips(); this.look.world.scene.add(this.bridges.group); }
      this.bridges.add(a, b, r);
    } else if (tool === 'fuse') {
      if (hooks.fusePlasmodia) hooks.fusePlasmodia(a, b);
      else this.look.sim.paint({ channel: 'humidity', shape: { capsule: [a.x, a.y, b.x, b.y, r] }, value: 1, mode: 'max' });
    }
  }

  /** Environment controller: hands the schedule to the sim (null stops). False when the sim has no hook yet. */
  setPulseSchedule(s: PulseSchedule | null): boolean {
    const hooks = hooksOf(this.look);
    if (!hooks.setPulseSchedule) return false;
    hooks.setPulseSchedule(s);
    return true;
  }

  /** Strain selector: the sim's own hook when it has one, else the genome over the dish's starting params. */
  setStrain(id: string): void {
    const hooks = hooksOf(this.look);
    if (hooks.setStrain) { hooks.setStrain(id); return; }
    const s = strainById(id);
    if (!s) return;
    const sim = this.look.sim;
    this.baseParams ??= sim.params.map((p) => ({ ...p }));
    sim.params.forEach((p, i) => Object.assign(p, withOverrides(this.baseParams![i]!, s.genome).params));
    sim.writeParams();
  }
}
