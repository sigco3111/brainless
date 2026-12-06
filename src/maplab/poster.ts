// Poster export (DESIGN section 11, PLAN M6 task 5): a 3600 x 4800 PNG (portrait, 4K or larger) of the
// grown network in a scientific-plate layout: title, the dish plate (the gel thickness rendered as
// amber ink on dark agar, the light mask as a soft vignette, towns and optionally the real roads), a
// figure caption with the scores, the date and the sources. Drawn on an offscreen 2D canvas from the
// gel thickness grid, so it does not depend on the screen size or the WebGPU canvas.
import type { HighwayMap } from '../data/maps/index.ts';
import { smoothGraph } from './smooth.ts';

export interface PosterInput {
  map: HighwayMap;
  /** Gel coverage, w x w over the dish square (look.gelGrid). */
  grid: Float32Array;
  w: number;
  score: { hours: number; road: number; overlap: number; tl: number; md: number; ft: number; reached: number; towns: number } | null;
  /** Draw the real roads under the network. */
  roads: boolean;
  /** Town-link match of random networks and the shortest tree on this region (context for the score). */
  baseline?: { rand: number; mst: number } | null;
  /** Progress (0 to 1) and what is being drawn; the renderer yields to the page between stages. */
  onProgress?: (fraction: number, what: string) => void;
}

export const POSTER_W = 3600;
export const POSTER_H = 4800;

const PAPER = '#f3eedf';
const INK = '#1f2a44';
const AGAR = '#16130e';

/** Gel thickness to amber ink (lemon thin, amber thick), alpha by coverage. */
function gelImage(grid: Float32Array, w: number, lit: Uint8Array | null): ImageData {
  const img = new ImageData(w, w);
  const d = img.data;
  for (let i = 0; i < w * w; i++) {
    const t = Math.min(1, Math.max(0, grid[i] ?? 0));
    const a = Math.min(1, Math.max(0, (t - 0.04) / 0.3));
    const k = Math.min(1, t / 0.9);
    // lemon (250, 226, 120) to amber (222, 140, 28)
    d[i * 4] = 250 - 28 * k; d[i * 4 + 1] = 226 - 86 * k; d[i * 4 + 2] = 120 - 92 * k;
    d[i * 4 + 3] = Math.round(255 * a);
    if (lit?.[i] && a < 0.05) { d[i * 4] = 70; d[i * 4 + 1] = 64; d[i * 4 + 2] = 54; d[i * 4 + 3] = 90; }
  }
  return img;
}

function litRaster(map: HighwayMap, w: number): Uint8Array {
  const out = new Uint8Array(w * w);
  for (const p of map.mask.polygons) {
    if (p.length !== 4) continue; // Map Lab masks are rectangles; country masks fall back to no shading
    const x0 = Math.floor(Math.min(p[0]![0], p[2]![0]) * w), x1 = Math.ceil(Math.max(p[0]![0], p[2]![0]) * w);
    const y0 = Math.floor(Math.min(p[0]![1], p[2]![1]) * w), y1 = Math.ceil(Math.max(p[0]![1], p[2]![1]) * w);
    for (let y = Math.max(0, y0); y < Math.min(w, y1); y++) for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) out[y * w + x] = 1;
  }
  return out;
}

const f2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '-');

const yieldFrame = () => new Promise<void>((r) => { window.setTimeout(r, 0); });

export async function renderPoster(p: PosterInput): Promise<Blob> {
  const stage = async (f: number, what: string) => { p.onProgress?.(f, what); await yieldFrame(); };
  await stage(0.05, '활자 맞추는 중');
  await Promise.all(['700 120px Literata', '400 60px Literata', 'italic 400 60px Literata', '500 52px "IBM Plex Mono"'].map((f) => document.fonts.load(f).catch(() => null)));
  const c = document.createElement('canvas');
  c.width = POSTER_W; c.height = POSTER_H;
  const g = c.getContext('2d');
  if (!g) throw new Error('poster: no 2D canvas');
  const M = 260; // page margin
  g.fillStyle = PAPER; g.fillRect(0, 0, POSTER_W, POSTER_H);
  // faint graph-paper grid
  g.strokeStyle = 'rgba(31, 42, 68, 0.05)'; g.lineWidth = 3;
  for (let x = M; x <= POSTER_W - M; x += 90) { g.beginPath(); g.moveTo(x, M); g.lineTo(x, POSTER_H - M); g.stroke(); }
  for (let y = M; y <= POSTER_H - M; y += 90) { g.beginPath(); g.moveTo(M, y); g.lineTo(POSTER_W - M, y); g.stroke(); }

  // header
  g.fillStyle = INK; g.textBaseline = 'alphabetic';
  g.font = '500 52px "IBM Plex Mono"';
  g.fillText('플레이트 1 . PHYSARUM POLYCEPHALUM', M, M + 40);
  g.font = '700 150px Literata';
  g.fillText(p.map.title, M, M + 230, POSTER_W - 2 * M);
  g.font = 'italic 400 64px Literata';
  g.fillStyle = 'rgba(31, 42, 68, 0.8)';
  g.fillText(`A transport network grown by a brainless slime mold between ${p.map.nodes.length} towns`, M, M + 330, POSTER_W - 2 * M);

  await stage(0.2, '한천 붓는 중');
  // the plate
  const S = POSTER_W - 2 * M; const top = M + 420;
  const cxp = M + S / 2, cyp = top + S / 2, R = S * 0.5;
  g.save();
  g.beginPath(); g.arc(cxp, cyp, R, 0, Math.PI * 2); g.closePath();
  g.fillStyle = AGAR; g.fill();
  g.clip();
  // dish units: the dish circle (centre 0.5, radius 0.47) fills the plate circle
  const unit = R / 0.47;
  const ox = cxp - 0.5 * unit, oy = cyp - 0.5 * unit;
  const lit = litRaster(p.map, p.w);
  const tmp = document.createElement('canvas'); tmp.width = p.w; tmp.height = p.w;
  tmp.getContext('2d')!.putImageData(gelImage(p.grid, p.w, lit), 0, 0);
  // geography: coasts and lake shores faint, the region's outline crisp (as on the dish)
  if (p.map.geo) {
    const lines = (ls: readonly (readonly [number, number])[][], style: string, wpx: number) => {
      g.strokeStyle = style; g.lineWidth = wpx; g.lineJoin = 'round'; g.lineCap = 'round';
      for (const l of ls) { g.beginPath(); l.forEach(([x, y], i) => (i ? g.lineTo(ox + x * unit, oy + y * unit) : g.moveTo(ox + x * unit, oy + y * unit))); g.stroke(); }
    };
    lines(p.map.geo.shores, 'rgba(243, 238, 223, 0.22)', 4);
    lines(p.map.geo.outline, 'rgba(243, 238, 223, 0.6)', 7);
  }
  if (p.roads) {
    await stage(0.35, '실제 도로 잉크 칠하는 중');
    g.strokeStyle = 'rgba(150, 196, 255, 0.85)'; g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round';
    g.setLineDash([26, 18]);
    const roads = smoothGraph(p.map.roads.graph);
    for (const e of roads.edges) {
      const path = e.path ?? [[roads.nodes[e.a]!.x, roads.nodes[e.a]!.y], [roads.nodes[e.b]!.x, roads.nodes[e.b]!.y]];
      g.beginPath();
      path.forEach(([x, y], i) => (i ? g.lineTo(ox + x * unit, oy + y * unit) : g.moveTo(ox + x * unit, oy + y * unit)));
      g.stroke();
    }
    g.setLineDash([]);
  }
  await stage(0.5, '네트워크 인쇄 중');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  // soft glow, then the network itself through a blur of about one grid cell so its edges are smooth
  const cell = unit / p.w;
  g.filter = `blur(${(cell * 1.6).toFixed(1)}px)`; g.globalAlpha = 0.6;
  g.drawImage(tmp, ox, oy, unit, unit);
  g.filter = `blur(${(cell * 0.55).toFixed(1)}px)`; g.globalAlpha = 1;
  g.drawImage(tmp, ox, oy, unit, unit);
  g.filter = 'none';
  // towns
  g.font = '500 40px "IBM Plex Mono"';
  for (const n of p.map.nodes) {
    const x = ox + n.x * unit, y = oy + n.y * unit;
    g.fillStyle = '#f6e7c0'; g.beginPath(); g.arc(x, y, n.capital ? 16 : 11, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 3; g.stroke();
    g.fillStyle = 'rgba(246, 231, 192, 0.85)';
    g.fillText(n.name, x + 22, y - 16);
  }
  g.restore();
  // dish rim
  g.strokeStyle = INK; g.lineWidth = 6; g.beginPath(); g.arc(cxp, cyp, R, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(31, 42, 68, 0.35)'; g.lineWidth = 3; g.beginPath(); g.arc(cxp, cyp, R + 22, 0, Math.PI * 2); g.stroke();

  await stage(0.7, '설명 쓰는 중');
  // caption
  let y = top + S + 170;
  g.fillStyle = INK; g.font = '700 70px Literata';
  g.fillText('그림 1.', M, y);
  g.font = '700 70px Literata';
  const s = p.score;
  const cap = s
    ? `Network at ${Math.floor(s.hours)} sim hours, ${s.reached} of ${s.towns} towns linked. Town links shared with the real roads: ${(s.road * 100).toFixed(0)}%.`
    : '접시에서 자란 네트워크.';
  const lead = g.measureText('그림 1.').width + 30;
  g.font = '400 58px Literata';
  g.fillText(cap, M + lead, y, POSTER_W - 2 * M - lead);
  y += 120;
  g.font = '500 50px "IBM Plex Mono"';
  const r = p.map.roads.metrics;
  const cols = [M, M + 900, M + 1700, M + 2500];
  const row = (cells: string[], yy: number, alpha = 1) => { g.fillStyle = `rgba(31, 42, 68, ${alpha})`; cells.forEach((t, i) => g.fillText(t, cols[i]!, yy)); };
  row(['', '비용 (TL)', '이동 (MD)', '고장 내성 (FT)'], y, 0.6);
  row([s ? `Mold, hour ${Math.floor(s.hours)}` : '점균', s ? f2(s.tl) : '-', s ? f2(s.md) : '-', s ? f2(s.ft) : '-'], y + 80);
  row(['실제 도로', f2(r.tl), f2(r.md), f2(r.ft)], y + 160, 0.8);
  g.strokeStyle = 'rgba(31, 42, 68, 0.35)'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(M, y + 25); g.lineTo(POSTER_W - M, y + 25); g.stroke();
  if (p.baseline && s) {
    g.font = 'italic 400 46px Literata'; g.fillStyle = 'rgba(31, 42, 68, 0.8)';
    g.fillText(`For scale: random networks on these towns match ${(p.baseline.rand * 100).toFixed(0)}% of town links, the shortest tree ${(p.baseline.mst * 100).toFixed(0)}%.`, M, y + 260, POSTER_W - 2 * M);
  }
  // footer
  g.font = '400 40px "IBM Plex Mono"'; g.fillStyle = 'rgba(31, 42, 68, 0.7)';
  const date = new Date().toISOString().slice(0, 10);
  g.fillText(`Grown in BRAINLESS, ${date}. Cost and travel are relative to the minimum spanning tree (Tero et al. 2010, Science).`, M, POSTER_H - M - 60, POSTER_W - 2 * M);
  g.fillText('마을: GeoNames (CC BY 4.0). 육지, 호수, 도로: Natural Earth. 고도: AWS Terrain Tiles.', M, POSTER_H - M, POSTER_W - 2 * M);
  await stage(0.8, '플레이트 저장 중');
  return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('poster: PNG encode failed'))), 'image/png'));
}
