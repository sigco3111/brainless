// Map Lab region builder (PLAN M6 task 2): any window on Earth becomes a HighwayMap (the same shape
// Level 4 ships for its five countries), so the whole Highways pipeline (preset, live scoring, overlays,
// detector, results plate) runs on it unchanged.
//
//   cities -> oats       GeoNames places inside the window, nearby places folded into the biggest one
//                        (urban areas), the biggest N kept with a minimum spacing on the dish
//   water  -> light      Natural Earth land and lakes rasterised on a 512 grid; outside the window (and
//                        outside the clip outline when the region is a country or state) is lit too
//   terrain -> light     high ground relative to the region (coarse global elevation) is lit, as the
//                        papers lit mountains so the mold keeps to the valleys
//   roads -> real graph  Natural Earth expressways and major highways in the window, snapped to a grid,
//                        cities joined to the nearest road, dangling spurs pruned, degree-2 chains merged
//
// The lit raster becomes rectangle polygons (FieldPainter polygons and the detector's litMask both take
// them). Pure: the caller loads the world data (world.ts) and passes it in.
import type { Graph, GraphEdge } from '../analysis/graph.ts';
import { computeMetrics } from '../analysis/metrics.ts';
import { gabrielGraph, mstGraph, rngGraph, similarity } from '../analysis/proximity.ts';
import type { BaselineScore, HighwayMap, HighwayMetrics, HighwayNode, Vec2 } from '../data/maps/index.ts';

export const EARTH_KM = 6371.0088;
export const DISH_R = 0.47;
/** The window's circle sits at this fraction of the dish radius. */
export const FIT = 0.92;
export const MASK_W = 512;
const DISH_MM = 170;

export interface RegionSpec {
  /** Stable id for personal bests (e.g. "ohio", "daily-2026-11-21", "at-41.50,-81.70,300"). */
  id: string;
  name: string;
  lat: number;
  lon: number;
  radiusKm: number;
  /** Curated outline (clips.json key): the agar is cut to it, as Adamatzky cut his to the country. */
  clip?: string;
  /** Urban areas to keep (default 20). */
  nodes?: number;
  /** Light high ground (default true). */
  terrain?: boolean;
}

export interface WorldData {
  /** [lonE3, latE3, pop, name, cc, admin1], biggest first. */
  cities: [number, number, number, string, string, string][];
  /** Flat [lonE2, latE2, ...] rings and polylines. */
  land: number[][];
  lakes: number[][];
  roads: number[][];
  clips: Record<string, number[]>;
  /** 1080 x 540 u8, rows from 90N, value sqrt(metres) * 2.6. */
  elev: Uint8Array;
}

const RAD = Math.PI / 180;
/** Country code each clip outline belongs to (GeoNames cc): towns are kept only from that country. */
export const CLIP_CC: Record<string, string> = {
  uk: 'GB', usa: 'US', germany: 'DE', italy: 'IT', spain: 'ES', japan: 'JP', france: 'FR', netherlands: 'NL', ireland: 'IE',
  ohio: 'US', pennsylvania: 'US', texas: 'US', california: 'US',
};
/** GeoNames admin1 code of the state clips. */
const CLIP_ADMIN1: Record<string, string> = { ohio: 'OH', pennsylvania: 'PA', texas: 'TX', california: 'CA' };
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Lambert azimuthal equal-area about (lat0, lon0), km, y down (north up). */
export function laea(lat0: number, lon0: number): { fwd: (lat: number, lon: number) => Vec2; inv: (x: number, y: number) => Vec2 } {
  const s0 = Math.sin(lat0 * RAD); const c0 = Math.cos(lat0 * RAD);
  return {
    fwd: (lat, lon) => {
      const p = lat * RAD; const dl = wrap(lon - lon0) * RAD;
      const k = Math.sqrt(2 / Math.max(1e-9, 1 + s0 * Math.sin(p) + c0 * Math.cos(p) * Math.cos(dl)));
      return [EARTH_KM * k * Math.cos(p) * Math.sin(dl), -EARTH_KM * k * (c0 * Math.sin(p) - s0 * Math.cos(p) * Math.cos(dl))];
    },
    inv: (x, yDown) => {
      const y = -yDown;
      const rho = Math.hypot(x, y);
      if (rho < 1e-9) return [lat0, lon0];
      const c = 2 * Math.asin(Math.min(1, rho / (2 * EARTH_KM)));
      const lat = Math.asin(Math.cos(c) * s0 + (y * Math.sin(c) * c0) / rho) / RAD;
      const lon = lon0 + Math.atan2(x * Math.sin(c), rho * c0 * Math.cos(c) - y * s0 * Math.sin(c)) / RAD;
      return [lat, wrap(lon)];
    },
  };
}

const unflat = (f: readonly number[], s = 100): Vec2[] => { const out: Vec2[] = []; for (let i = 0; i + 1 < f.length; i += 2) out.push([f[i]! / s, f[i + 1]! / s]); return out; };

/** A clip outline's window: projection centre at its bbox centre, radius its farthest point (plus 3%). */
export function clipWindow(world: WorldData, clip: string): { lat: number; lon: number; radiusKm: number } {
  const ring = unflat(world.clips[clip] ?? []);
  if (ring.length < 3) throw new Error(`no clip outline "${clip}"`);
  let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
  for (const [lo, la] of ring) { a = Math.min(a, lo); b = Math.max(b, lo); c = Math.min(c, la); d = Math.max(d, la); }
  const lat = (c + d) / 2; const lon = (a + b) / 2;
  const P = laea(lat, lon);
  let r = 0;
  for (const [lo, la] of ring) { const [x, y] = P.fwd(la, lo); r = Math.max(r, Math.hypot(x, y)); }
  return { lat, lon, radiusKm: r * 1.03 };
}

/** Even-odd scanline fill of rings (dish units) into a w x w grid (value 1). */
function fillRings(rings: readonly Vec2[][], w: number, out: Uint8Array): void {
  const rows: number[][] = Array.from({ length: w }, () => []);
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [x0, y0] = r[j]!; const [x1, y1] = r[i]!;
      if (y0 === y1) continue;
      const ya = Math.min(y0, y1) * w - 0.5; const yb = Math.max(y0, y1) * w - 0.5;
      for (let y = Math.max(0, Math.ceil(ya)); y <= Math.min(w - 1, Math.floor(yb)); y++) {
        if (y === yb) continue; // half-open
        const t = ((y + 0.5) / w - y0) / (y1 - y0);
        rows[y]!.push((x0 + t * (x1 - x0)) * w - 0.5);
      }
    }
  }
  for (let y = 0; y < w; y++) {
    const xs = rows[y]!.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k]!)); const xb = Math.min(w - 1, Math.floor(xs[k + 1]!));
      for (let x = xa; x <= xb; x++) out[y * w + x] = (out[y * w + x] ?? 0) ^ 1;
    }
  }
}

/** Lit raster to rectangles (runs merged down while they line up), as 4-vertex polygons. */
export function rasterToRects(lit: Uint8Array, w: number): Vec2[][] {
  const out: Vec2[][] = [];
  let open = new Map<string, { x0: number; x1: number; y0: number }>();
  const close = (r: { x0: number; x1: number; y0: number }, y1: number) => {
    const X0 = r.x0 / w, X1 = r.x1 / w, Y0 = r.y0 / w, Y1 = y1 / w;
    out.push([[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]]);
  };
  for (let y = 0; y <= w; y++) {
    const next = new Map<string, { x0: number; x1: number; y0: number }>();
    if (y < w) {
      let x = 0;
      while (x < w) {
        if (!lit[y * w + x]) { x++; continue; }
        const x0 = x; while (x < w && lit[y * w + x]) x++;
        const key = `${x0},${x}`;
        const prev = open.get(key);
        if (prev) { next.set(key, prev); open.delete(key); } else next.set(key, { x0, x1: x, y0: y });
      }
    }
    for (const r of open.values()) close(r, y);
    open = next;
  }
  return out;
}

const metricsOf = (g: Graph): HighwayMetrics => {
  const m = computeMetrics(g);
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  return { tl: r(m.tl), md: r(m.md), ft: r(m.ft), alpha: r(m.alpha), connected: m.connected, links: m.links, bridges: m.bridges };
};

/** Real road graph: snapped, cities joined, spurs pruned, degree-2 chains merged. */
export function roadGraph(polys: readonly Vec2[][], foods: readonly Vec2[], joinDist: number, grid = 1 / 320): Graph {
  const key = (p: Vec2) => `${Math.round(p[0] / grid)},${Math.round(p[1] / grid)}`;
  const idx = new Map<string, number>();
  const pos: Vec2[] = [];
  const food: number[] = [];
  const adj: Map<number, number>[] = [];
  const node = (p: Vec2): number => {
    const k = key(p);
    let i = idx.get(k);
    if (i === undefined) { i = pos.length; idx.set(k, i); pos.push([Math.round(p[0] / grid) * grid, Math.round(p[1] / grid) * grid]); food.push(-1); adj.push(new Map()); }
    return i;
  };
  const link = (a: number, b: number) => { if (a === b) return; const d = Math.hypot(pos[a]![0] - pos[b]![0], pos[a]![1] - pos[b]![1]); adj[a]!.set(b, d); adj[b]!.set(a, d); };
  // Densify to half a grid cell before snapping, so lines that touch or end on another line (Natural
  // Earth's T-junctions rarely share a vertex) land in a shared cell and join.
  for (const pl of polys) {
    let prev = node(pl[0]!);
    for (let i = 1; i < pl.length; i++) {
      const a = pl[i - 1]!; const b = pl[i]!;
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (grid * 0.5)));
      for (let k = 1; k <= n; k++) { const cur = node([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]); link(prev, cur); prev = cur; }
    }
  }
  const roadN = pos.length;
  foods.forEach((f, k) => {
    const i = pos.length; pos.push([f[0], f[1]]); food.push(k); adj.push(new Map());
    let best = -1; let bd = joinDist;
    for (let j = 0; j < roadN; j++) { const d = Math.hypot(pos[j]![0] - f[0], pos[j]![1] - f[1]); if (d < bd) { bd = d; best = j; } }
    // A road passing the town runs through it: the nearest road vertex becomes the town (a spur only
    // when that vertex is already another town), so town-to-town links stop at towns on the way.
    if (best >= 0 && food[best]! < 0) { food[best] = k; pos[i] = [pos[best]![0], pos[best]![1]]; food[i] = -2; }
    else if (best >= 0) link(i, best);
  });
  // prune dangling non-food leaves
  const alive = new Uint8Array(pos.length).fill(1);
  for (let i = 0; i < pos.length; i++) if (food[i] === -2) alive[i] = 0;
  const stack: number[] = [];
  for (let i = 0; i < pos.length; i++) if (food[i]! < 0 && adj[i]!.size <= 1) stack.push(i);
  while (stack.length) {
    const i = stack.pop()!;
    if (!alive[i] || food[i]! >= 0 || adj[i]!.size > 1) continue;
    alive[i] = 0;
    for (const j of adj[i]!.keys()) { adj[j]!.delete(i); if (food[j]! < 0 && adj[j]!.size <= 1) stack.push(j); }
    adj[i]!.clear();
  }
  // keep components with at least two foods
  const comp = new Int32Array(pos.length).fill(-1);
  const keepComp = new Set<number>();
  for (let s = 0; s < pos.length; s++) {
    if (!alive[s] || comp[s]! >= 0) continue;
    const q = [s]; comp[s] = s; let nf = 0;
    while (q.length) { const i = q.pop()!; if (food[i]! >= 0) nf++; for (const j of adj[i]!.keys()) if (comp[j]! < 0) { comp[j] = s; q.push(j); } }
    if (nf >= 2) keepComp.add(s);
  }
  const keep = (i: number) => alive[i] === 1 && keepComp.has(comp[i]!);
  // contract: graph nodes are foods and nodes of degree != 2
  const isNode = (i: number) => keep(i) && (food[i]! >= 0 || adj[i]!.size !== 2);
  const gi = new Map<number, number>();
  const nodes: Graph['nodes'] = [];
  for (let i = 0; i < pos.length; i++) if (isNode(i)) { gi.set(i, nodes.length); nodes.push({ x: pos[i]![0], y: pos[i]![1], food: food[i]! }); }
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  for (const [i, a] of gi) {
    for (const first of adj[i]!.keys()) {
      const path: [number, number][] = [[pos[i]![0], pos[i]![1]]];
      let prev = i; let cur = first; let len = adj[i]!.get(first)!;
      const visited = new Set<number>([i]);
      while (!gi.has(cur)) {
        path.push([pos[cur]![0], pos[cur]![1]]);
        visited.add(cur);
        let nx = -1;
        for (const j of adj[cur]!.keys()) if (j !== prev) { nx = j; break; }
        if (nx < 0 || visited.has(nx)) break;
        len += adj[cur]!.get(nx)!; prev = cur; cur = nx;
      }
      if (!gi.has(cur)) continue;
      path.push([pos[cur]![0], pos[cur]![1]]);
      const b = gi.get(cur)!;
      if (a === b && path.length < 3) continue;
      const k = a < b ? `${a}|${b}|${path.length}|${Math.round(len * 1e6)}` : `${b}|${a}|${path.length}|${Math.round(len * 1e6)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      edges.push({ a, b, length: len, path });
    }
  }
  return { nodes, edges };
}

/**
 * Keeps only the roads on the shortest route between neighbouring towns (Gabriel neighbours), as the
 * papers compare town-to-town motorway routes, then merges the degree-2 chains that leaves.
 */
export function routesOnly(g: Graph, foods: readonly Vec2[]): Graph {
  const n = g.nodes.length;
  const adj: [number, number][][] = Array.from({ length: n }, () => []);
  g.edges.forEach((e, k) => { adj[e.a]!.push([e.b, k]); adj[e.b]!.push([e.a, k]); });
  const foodNode = new Map<number, number>();
  g.nodes.forEach((v, i) => { if (v.food >= 0) foodNode.set(v.food, i); });
  const pairs = gabrielGraph(foods.map(([x, y]) => ({ x, y }))).edges;
  const used = new Uint8Array(g.edges.length);
  const bySource = new Map<number, number[]>();
  for (const e of pairs) { const a = foodNode.get(e.a); const b = foodNode.get(e.b); if (a === undefined || b === undefined) continue; (bySource.get(a) ?? bySource.set(a, []).get(a)!).push(b); }
  for (const [src, targets] of bySource) {
    const dist = new Float64Array(n).fill(Infinity); const via = new Int32Array(n).fill(-1); const done = new Uint8Array(n);
    dist[src] = 0;
    for (;;) { // O(n^2) Dijkstra: the contracted graphs are small
      let u = -1; let best = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i]! < best) { best = dist[i]!; u = i; }
      if (u < 0) break;
      done[u] = 1;
      for (const [v, k] of adj[u]!) { const d = best + g.edges[k]!.length; if (d < dist[v]!) { dist[v] = d; via[v] = k; } }
    }
    for (const t of targets) { let v = t; while (v !== src && via[v]! >= 0) { const e = g.edges[via[v]!]!; used[via[v]!] = 1; v = e.a === v ? e.b : e.a; } }
  }
  const polys: Vec2[][] = g.edges.filter((_, k) => used[k]).map((e) => (e.path ?? [[g.nodes[e.a]!.x, g.nodes[e.a]!.y], [g.nodes[e.b]!.x, g.nodes[e.b]!.y]]) as Vec2[]);
  // Rebuild on the same grid (paths are already snapped): towns join their own road ends exactly.
  const at: Vec2[] = foods.map((f, k) => { const i = foodNode.get(k); return i === undefined ? f : [g.nodes[i]!.x, g.nodes[i]!.y]; });
  return roadGraph(polys, at, 1 / 320);
}

/** Builds the region's map. Throws when the window holds fewer than 4 urban areas. */
export function buildRegionMap(spec: RegionSpec, world: WorldData): HighwayMap {
  const P = laea(spec.lat, spec.lon);
  const kmPerUnit = spec.radiusKm / (DISH_R * FIT);
  const toDish = (lat: number, lon: number): Vec2 => { const [x, y] = P.fwd(lat, lon); return [0.5 + x / kmPerUnit, 0.5 + y / kmPerUnit]; };
  const regR = DISH_R * FIT;
  const dLat = (spec.radiusKm / 111) * 1.4 + 1;
  const dLon = Math.min(180, dLat / Math.max(0.15, Math.cos(spec.lat * RAD)));
  const nearBox = (lo: number, la: number) => Math.abs(la - spec.lat) <= dLat && Math.abs(wrap(lo - spec.lon)) <= dLon;
  const ringsNear = (fs: readonly number[][]): Vec2[][] => {
    const out: Vec2[][] = [];
    for (const f of fs) {
      const r = unflat(f);
      if (!r.some(([lo, la]) => nearBox(lo, la))) {
        // big rings (continents) can surround the window with no vertex near it: test by bbox
        let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
        for (const [lo, la] of r) { a = Math.min(a, lo); b = Math.max(b, lo); c = Math.min(c, la); d = Math.max(d, la); }
        if (!(spec.lat >= c - dLat && spec.lat <= d + dLat && spec.lon >= a - dLon && spec.lon <= b + dLon)) continue;
      }
      out.push(r.map(([lo, la]) => toDish(la, lo)));
    }
    return out;
  };

  // ---- lit raster
  const w = MASK_W;
  const land = new Uint8Array(w * w);
  fillRings(ringsNear(world.land), w, land);
  const lake = new Uint8Array(w * w);
  fillRings(ringsNear(world.lakes), w, lake);
  let clipIn: Uint8Array | null = null;
  if (spec.clip) { clipIn = new Uint8Array(w * w); fillRings([unflat(world.clips[spec.clip] ?? []).map(([lo, la]) => toDish(la, lo))], w, clipIn); }
  const inside = new Uint8Array(w * w);
  const elevAt = (lat: number, lon: number): number => {
    const i = Math.min(1079, Math.max(0, Math.floor(((wrap(lon) + 180) / 360) * 1080)));
    const j = Math.min(539, Math.max(0, Math.floor(((90 - lat) / 180) * 540)));
    const v = world.elev[j * 1080 + i]! / 2.6;
    return v * v;
  };
  const elev = new Float32Array(w * w);
  const landElev: number[] = [];
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const dx = (x + 0.5) / w - 0.5; const dy = (y + 0.5) / w - 0.5;
    if (Math.hypot(dx, dy) > regR) continue;
    if (!land[i] || lake[i] || (clipIn && !clipIn[i])) continue;
    inside[i] = 1;
    const [la, lo] = P.inv(dx * kmPerUnit, dy * kmPerUnit);
    elev[i] = elevAt(la, lo);
    landElev.push(elev[i]!);
  }
  let terrainCut = Infinity;
  if (spec.terrain !== false && landElev.length > 0) {
    landElev.sort((p, q) => p - q);
    terrainCut = Math.max(1200, landElev[landElev.length >> 1]! + 1000);
  }

  // ---- urban areas
  const mergeKm = Math.max(12, spec.radiusKm * 0.035);
  const minSep = 0.035; // dish units between oats
  const want = spec.nodes ?? 20;
  type C = { name: string; lat: number; lon: number; pop: number; p: Vec2; merged: string[] };
  const chosen: C[] = [];
  const cc = spec.clip ? CLIP_CC[spec.clip] : undefined;
  // Coastal towns may sit a cell or two outside the simplified outline; states also check the town's
  // GeoNames state code, so a town on a border river (Huntington, West Virginia, for Ohio) stays out.
  const admin1 = spec.clip ? CLIP_ADMIN1[spec.clip] : undefined;
  const nearClip = (gx: number, gy: number): boolean => {
    if (!clipIn) return true;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (clipIn[(gy + dy) * w + gx + dx]) return true;
    return false;
  };
  for (const [lo3, la3, pop, name, code, adm] of world.cities) {
    if (cc && code !== cc) continue;
    if (admin1 && adm !== admin1) continue;
    const lat = la3 / 1000; const lon = lo3 / 1000;
    if (!nearBox(lon, lat)) continue;
    const p = toDish(lat, lon);
    const gx = Math.floor(p[0] * w); const gy = Math.floor(p[1] * w);
    if (gx < 4 || gy < 4 || gx >= w - 4 || gy >= w - 4) continue;
    // on open ground, or within a cell of it (coastal cities)
    let ok = false;
    for (let dy = -1; dy <= 1 && !ok; dy++) for (let dx = -1; dx <= 1; dx++) if (inside[(gy + dy) * w + gx + dx]) { ok = true; break; }
    if (!ok && !(clipIn && nearClip(gx, gy) && land[gy * w + gx])) continue;
    if (!nearClip(gx, gy)) continue;
    const near = chosen.find((c) => Math.hypot(c.p[0] - p[0], c.p[1] - p[1]) * kmPerUnit < mergeKm || Math.hypot(c.p[0] - p[0], c.p[1] - p[1]) < minSep);
    if (near) { near.pop += pop; if (near.merged.length < 6) near.merged.push(name); continue; }
    if (chosen.length >= want) continue;
    chosen.push({ name, lat, lon, pop, p, merged: [] });
  }
  if (chosen.length < 4) throw new Error(`only ${chosen.length} towns in this window: pick a bigger or busier area`);
  const nodes: HighwayNode[] = chosen.map((c, k) => ({
    id: `n${k}`, name: c.name, lat: Math.round(c.lat * 1e4) / 1e4, lon: Math.round(c.lon * 1e4) / 1e4,
    x: Math.round(c.p[0] * 1e5) / 1e5, y: Math.round(c.p[1] * 1e5) / 1e5, pop: c.pop,
    ...(k === 0 ? { capital: true as const } : {}), ...(c.merged.length ? { merged: c.merged } : {}),
  }));
  const foodNodes: Vec2[] = nodes.map((n) => [n.x, n.y]);

  // ---- high ground lit, except a clearing around every town (plateau cities such as Denver stay reachable)
  if (Number.isFinite(terrainCut)) {
    const clear = Math.round(0.04 * w);
    const keep = new Uint8Array(w * w);
    for (const [fx, fy] of foodNodes) {
      const cx = Math.floor(fx * w), cy = Math.floor(fy * w);
      for (let y = Math.max(0, cy - clear); y <= Math.min(w - 1, cy + clear); y++) for (let x = Math.max(0, cx - clear); x <= Math.min(w - 1, cx + clear); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= clear * clear) keep[y * w + x] = 1;
    }
    for (let i = 0; i < w * w; i++) if (inside[i] && !keep[i] && elev[i]! > terrainCut) inside[i] = 0;
  }
  const lit = new Uint8Array(w * w);
  for (let i = 0; i < w * w; i++) lit[i] = inside[i] ? 0 : 1;
  const polygons = rasterToRects(lit, w);

  // ---- real road network
  const polys: Vec2[][] = [];
  for (const f of world.roads) {
    const r = unflat(f);
    if (!r.some(([lo, la]) => nearBox(lo, la))) continue;
    let cur: Vec2[] = [];
    for (const [lo, la] of r) {
      const p = toDish(la, lo);
      const gx = Math.floor(p[0] * w); const gy = Math.floor(p[1] * w);
      const ok = Math.hypot(p[0] - 0.5, p[1] - 0.5) <= regR && gx >= 0 && gy >= 0 && gx < w && gy < w && (!clipIn || clipIn[gy * w + gx] === 1);
      if (ok) cur.push(p); else { if (cur.length > 1) polys.push(cur); cur = []; }
    }
    if (cur.length > 1) polys.push(cur);
  }
  const graph = routesOnly(roadGraph(polys, foodNodes, Math.max(0.02, 20 / kmPerUnit)), foodNodes);

  // ---- geography to draw (M8): the outline crisp, coasts and lake shores faint, inside the dish
  const inDish = (p: Vec2) => Math.hypot(p[0] - 0.5, p[1] - 0.5) <= DISH_R * 0.995;
  const cutToDish = (ring: Vec2[], closed: boolean): Vec2[][] => {
    const pts = closed && ring.length > 2 ? [...ring, ring[0]!] : ring;
    const out: Vec2[][] = []; let cur: Vec2[] = [];
    for (const p of pts) { if (inDish(p)) cur.push(p); else { if (cur.length > 1) out.push(cur); cur = []; } }
    if (cur.length > 1) out.push(cur);
    return out;
  };
  const outline: Vec2[][] = spec.clip
    ? cutToDish(unflat(world.clips[spec.clip] ?? []).map(([lo, la]) => toDish(la, lo)), true)
    : [Array.from({ length: 129 }, (_, k): Vec2 => [0.5 + regR * Math.cos((k / 128) * Math.PI * 2), 0.5 + regR * Math.sin((k / 128) * Math.PI * 2)])];
  const shores: Vec2[][] = [];
  for (const r of [...ringsNear(world.land), ...ringsNear(world.lakes)]) shores.push(...cutToDish(r, true));
  const metrics = metricsOf(graph);
  const bufferDish = 0.015;
  const pts = foodNodes.map(([x, y]) => ({ x, y }));
  const base = (g: Graph): BaselineScore => {
    const s = graph.edges.length ? similarity(g, graph, bufferDish) : { f1: 0, bNearA: 0, aNearB: 0 };
    const m = computeMetrics(g);
    return { f1: s.f1, realNear: s.bNearA, near: s.aNearB, tl: m.tl, md: m.md, ft: m.ft };
  };
  const mmPerUnit = DISH_MM / (2 * DISH_R);
  return {
    id: spec.id as HighwayMap['id'],
    title: spec.name,
    country: spec.name,
    citation: '지도 실험실 지역: GeoNames 지명 (CC BY 4.0), Natural Earth 육지, 호수, 도로 (퍼블릭 도메인), AWS Terrain Tiles 고도.',
    countryPaper: { citation: 'Adamatzky A, Akl S, Alonso-Sanz R, et al. Are motorways rational from slime mould\'s point of view? Int J Parallel, Emergent and Distributed Systems 28(3):230-248 (2013).', nodes: nodes.length, region: spec.name },
    approximate: true,
    notes: [
      `Window centre ${spec.lat.toFixed(2)}, ${spec.lon.toFixed(2)}, radius ${Math.round(spec.radiusKm)} km${spec.clip ? `, cut to the ${spec.clip} outline` : ''}.`,
      `Urban areas: GeoNames places of 30,000 or more, places within ${Math.round(mergeKm)} km folded into the biggest, the ${nodes.length} biggest kept.`,
      `Light: water, the outside of the window${spec.clip ? ' and outline' : ''}${Number.isFinite(terrainCut) ? `, and ground above ${Math.round(terrainCut)} m` : ''}.`,
      '실제 네트워크: Natural Earth 1:10m 고속도로와 주요 간선도로를 마을에 연결하고 곁가지를 정리했습니다 (OpenStreetMap보다 거칠음).',
    ],
    dishMm: DISH_MM, mmPerUnit, kmPerUnit, kmPerMm: kmPerUnit / mmPerUnit,
    projection: { type: 'laea', lat0: spec.lat, lon0: spec.lon, radiusKm: EARTH_KM, centerKm: [0, 0], kmPerUnit },
    capital: 'n0',
    nodes, foodNodes,
    mask: { channel: 'light', value: 1, mode: 'max', source: '지도 실험실 래스터 (Natural Earth 육지와 호수, 윤곽선, 지형)', polygons },
    roads: {
      source: 'Natural Earth 1:10m 도로 (고속도로, 주요 간선도로, 순환도로)', licence: 'public domain', fallback: true,
      gridKm: kmPerUnit / 1024, graph, metrics, metricsChord: metrics, motorwayOnly: { graph, metrics, metricsChord: metrics },
    },
    baselines: { bufferDish, mst: base(mstGraph(pts)), gabriel: base(gabrielGraph(pts)), rng: base(rngGraph(pts)) },
    geo: { outline, shores },
  };
}
