// Map Lab regions: the curated list, the daily challenge (seeded by the UTC date), custom windows, and
// a cached map builder. A region travels in the dish URL as a curated id, "daily-YYYY-MM-DD", or a
// URL-encoded RegionSpec JSON (custom windows from the picker).
import type { HighwayMap } from '../data/maps/index.ts';
import { buildRegionMap, clipWindow, type RegionSpec, type WorldData } from './region.ts';
import { loadWorld } from './world.ts';

export interface CuratedRegion { id: string; name: string; blurb: string; clip?: string; lat?: number; lon?: number; radiusKm?: number; nodes?: number }

/** Curated regions (TECH section 4: 8 to 12 plus a few surprises). Clipped ones fit their outline. */
export const CURATED: readonly CuratedRegion[] = [
  { id: 'ohio', name: 'Ohio', clip: 'ohio', blurb: '클리블랜드, 콜럼버스, 신시내티 사이의 주간 고속도로를 설계하게 해 보세요.', nodes: 16 },
  { id: 'pennsylvania', name: 'Pennsylvania', clip: 'pennsylvania', blurb: '필라델피아에서 애팔래치아 산등성이를 넘어 피츠버그까지.', nodes: 16 },
  { id: 'uk', name: '영국', clip: 'uk', blurb: 'Adamatzky와 Jones가 2010년에 한천 위에서 키운 곳입니다.' },
  { id: 'usa', name: '미국', clip: 'usa', blurb: '본토 48개 주: 주간 고속도로망을 찾아낼까요?', nodes: 24 },
  { id: 'germany', name: 'Germany', clip: 'germany', blurb: '아우토반, 생물학적으로 평가 (Adamatzky and Schubert 2012).' },
  { id: 'italy', name: 'Italy', clip: 'italy', blurb: '산맥이 척추처럼 뻗은 길고 가느다란 반도.' },
  { id: 'spain', name: 'Spain', clip: 'spain', blurb: '마드리드가 중심인 고원.' },
  { id: 'france', name: 'France', clip: 'france', blurb: '모든 길은 파리로 통합니다. 모든 관도 그럴까요?' },
  { id: 'japan', name: '일본 (혼슈)', clip: 'japan', blurb: '가운데는 산, 해안에는 도시.' },
  { id: 'ireland', name: 'Ireland', clip: 'ireland', blurb: '동쪽 해안에 더블린이 있는 작은 섬.', nodes: 12 },
  { id: 'texas', name: 'Texas', clip: 'texas', blurb: '텍사스 트라이앵글과 텅 빈 서부.' },
  { id: 'california', name: 'California', clip: 'california', blurb: '두 산맥 벽 사이의 센트럴 밸리.' },
  { id: 'tokyo-area', name: '광역 도쿄', lat: 35.75, lon: 139.75, radiusKm: 110, blurb: '모든 것이 시작된 곳으로, 거리 높이에서.' },
  { id: 'nile-delta', name: '나일 삼각주', lat: 30.7, lon: 31.1, radiusKm: 170, blurb: '두 사막 사이 초록 부채꼴 위의 수백만 명.' },
  { id: 'benelux', name: '저지대 국가', lat: 51.4, lon: 4.9, radiusKm: 190, blurb: '유럽에서 가장 촘촘한 도시 그물.' },
  { id: 'se-australia', name: '오스트레일리아 남동부', lat: -35.2, lon: 147.5, radiusKm: 650, blurb: '시드니, 캔버라, 멜버른, 그레이트디바이딩산맥.', nodes: 14 },
];

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

/** Today's UTC date as YYYY-MM-DD. */
export const utcDate = (d = new Date()): string => d.toISOString().slice(0, 10);

/**
 * The daily challenge: a window around a randomly chosen big city (population 500,000 or more), radius
 * 150 to 700 km, seeded by the UTC date so everyone gets the same region. Draws again until the window
 * holds at least 8 towns.
 */
export function dailySpec(world: WorldData, date: string): RegionSpec {
  const r = rng(hash(`brainless-daily-${date}`));
  const big = world.cities.filter((c) => c[2] >= 500_000);
  for (let tries = 0; tries < 40; tries++) {
    const c = big[Math.floor(r() * big.length)]!;
    const radiusKm = Math.round(150 + r() * 550);
    const spec: RegionSpec = { id: `daily-${date}`, name: `Around ${c[3]}`, lat: c[1] / 1000 + (r() - 0.5) * 0.6, lon: c[0] / 1000 + (r() - 0.5) * 0.6, radiusKm, nodes: 18 };
    try { if (buildRegionMap(spec, world).nodes.length >= 8) return spec; } catch { /* too few towns: draw again */ }
  }
  return { id: `daily-${date}`, name: 'Ohio', ...clipWindow(world, 'ohio'), clip: 'ohio' };
}

/** Resolves a region token (curated id, daily-YYYY-MM-DD, or RegionSpec JSON) to a spec. */
export function resolveSpec(world: WorldData, token: string): RegionSpec {
  if (token.startsWith('{')) return JSON.parse(token) as RegionSpec;
  const daily = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(token);
  if (daily) return dailySpec(world, daily[1]!);
  const c = CURATED.find((x) => x.id === token) ?? CURATED[0]!;
  const win = c.clip ? clipWindow(world, c.clip) : { lat: c.lat!, lon: c.lon!, radiusKm: c.radiusKm! };
  return { id: c.id, name: c.name, ...win, ...(c.clip ? { clip: c.clip } : {}), ...(c.nodes ? { nodes: c.nodes } : {}) };
}

/** A custom window from the picker, named after the biggest town in it. */
export function customSpec(world: WorldData, lat: number, lon: number, radiusKm: number): RegionSpec {
  const r = Math.round(radiusKm);
  let name = '열린 땅';
  for (const c of world.cities) {
    const dLat = c[1] / 1000 - lat; const dLon = (c[0] / 1000 - lon) * Math.cos((lat * Math.PI) / 180);
    if (Math.hypot(dLat, dLon) * 111 < radiusKm * 0.8) { name = `Around ${c[3]}`; break; }
  }
  return { id: `at-${lat.toFixed(2)},${lon.toFixed(2)},${r}`, name, lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100, radiusKm: r };
}

const maps = new Map<string, HighwayMap>();
/** The region's map (cached per token). */
export async function mapForRegion(token: string): Promise<HighwayMap> {
  const hit = maps.get(token);
  if (hit) return hit;
  const world = await loadWorld();
  const m = buildRegionMap(resolveSpec(world, token), world);
  maps.set(token, m);
  return m;
}
