// Beat the Mold results plate (ART_BIBLE 8, SF8 grammar): the two networks side by side, then the
// three Tero metrics as axes with both dots and the real network's value as a diamond (Tokyo: the
// paper's rail; a Map Lab region: its real roads), a verdict stamp and personal bests. Single-weight ink on paper.
import { goToMenu } from '../../app/shell.ts';
import { Button, Label, Pencil, Stamp, Tape, cx } from '../../ui/kit/kit.tsx';
import { MapFigure } from './map.tsx';
import { METRICS, trackLength, type MetricId } from './score.ts';
import { startBeat, type BeatResult } from './state.ts';

const RANGE: Record<MetricId, [number, number]> = { tl: [1, 3], md: [0.6, 1.2], ft: [0, 1] };
const fmt = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : 'n/a');

function Axis(p: { id: MetricId; you: number; mold: number; rail: number; railName: string; win: boolean; tie: boolean; best: boolean }) {
  const m = METRICS.find((x) => x.id === p.id)!;
  const vals = [p.you, p.mold, p.rail].filter(Number.isFinite);
  const lo = Math.min(RANGE[p.id][0], ...vals); const hi = Math.max(RANGE[p.id][1], ...vals);
  const X0 = 40; const X1 = 560;
  const x = (v: number) => X0 + ((v - lo) / (hi - lo || 1)) * (X1 - X0);
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  return (
    <div class={cx('bl-bm-axis', p.win && 'is-win')} data-metric={p.id}>
      <div class="bl-bm-axis-name">
        <span class="bl-bm-axis-title">{m.name} <span class="bl-bm-axis-short">{m.short}</span></span>
        <span class="bl-bm-axis-note">{m.note}, {m.better === 'low' ? 'lower' : 'higher'} is better</span>
      </div>
      <svg viewBox="0 0 600 64" class="bl-bm-axis-svg" aria-hidden="true">
        <line x1={X0} y1="30" x2={X1} y2="30" class="bl-bm-ax" />
        {ticks.map((t) => <g><line x1={x(t)} y1="25" x2={x(t)} y2="35" class="bl-bm-ax" /><text x={x(t)} y="56" class="bl-bm-tick">{t.toFixed(2)}</text></g>)}
        <text x={m.better === 'low' ? X0 : X1} y="12" class={cx('bl-bm-better', m.better === 'high' && 'is-right')}>더 좋음</text>
        <path d={m.better === 'low' ? `M${X0 + 52} 8 l-8 0` : `M${X1 - 52} 8 l8 0`} class="bl-bm-ax" />
        {Number.isFinite(p.rail) && <path d={`M${x(p.rail)} 21 l8 9 l-8 9 l-8 -9 Z`} class="bl-bm-dia" />}
        {Number.isFinite(p.mold) && <circle cx={x(p.mold)} cy="30" r="8" class="bl-bm-dot-mold" />}
        {Number.isFinite(p.you) && <circle cx={x(p.you)} cy="30" r="7" class="bl-bm-dot-you" />}
      </svg>
      <div class="bl-bm-axis-vals">
        <span><i class="bl-bm-k is-you" />나 <b data-you={p.id}>{fmt(p.you)}</b></span>
        <span><i class="bl-bm-k is-mold" />점균 <b data-mold={p.id}>{fmt(p.mold)}</b></span>
        <span><i class="bl-bm-k is-rail" />{p.railName} {fmt(p.rail)}</span>
        {p.win ? <Pencil class="bl-bm-mark">내가 이김</Pencil> : p.tie ? <Pencil class="bl-bm-mark">무승부</Pencil> : null}
        {p.best && <Pencil class="bl-bm-mark is-best">신기록</Pencil>}
      </div>
    </div>
  );
}

export function ResultsPlate(p: { r: BeatResult }) {
  const { map: bm, you, mold, edges, cmp, bests, improved } = p.r;
  const km = (d: number): string => `${Math.round(d * bm.kmPerUnit).toLocaleString('en-US')} km`;
  const rail = bm.ref; const n = bm.towns.length;
  return (
    <div class="bl-bm-plate bl-card bl-paper" data-beat-results>
      <Tape x="8%" y="-0.7rem" angle={-4} />
      <Tape x="calc(92% - 4rem)" y="-0.6rem" angle={3} />
      <div class="bl-bm-plate-head">
        <div>
          <Label>점균을 이겨라, 플레이트 1</Label>
          <h2 class="bl-h2">{bm.title}: you against the mold</h2>
        </div>
        <Stamp angle={-7} class="bl-bm-verdict">{p.r.verdict}</Stamp>
      </div>
      <div class="bl-bm-figs">
        <MapFigure id="bl-bm-fig-you" bm={bm} kind="you" edges={edges} title="A. 내 네트워크" caption={`${km(trackLength(edges, bm.towns))} of straight ${bm.token ? 'road' : 'track'}, ${edges.length} links`} />
        <MapFigure id="bl-bm-fig-mold" bm={bm} kind="mold" graph={mold.graph} title="B. 점균, 26시간째" caption={`${km(mold.score.totalLength)} of tube, ${mold.reached} of ${n} towns joined`} />
      </div>
      <div class="bl-bm-axes">
        {METRICS.map((m) => (
          <Axis id={m.id} you={you[m.id]} mold={mold.score[m.id]} rail={rail[m.id]} railName={rail.name} win={cmp.wins.includes(m.id)} tie={cmp.ties.includes(m.id)} best={improved.includes(m.id) && bests.runs > 1} />
        ))}
      </div>
      <div class="bl-bm-plate-foot">
        <Pencil class="bl-bm-bests">
          Your bests over {bests.runs} {bests.runs === 1 ? 'try' : 'tries'}: cost {fmt(bests.tl ?? NaN)}, travel {fmt(bests.md ?? NaN)}, fault tolerance {fmt(bests.ft ?? NaN)}, most wins {bests.wins ?? 0} of 3
        </Pencil>
        <p class="bl-bm-cite">All three are measured against the shortest tree through the same towns (Tero et al. 2010, Science). The diamond is {rail.note}. The mold is read off its visible tubes at hour 26, as the Tokyo experiment does.{bm.token ? ' 최고 기록은 이 지역별로 저장됩니다.' : ''}</p>
        <div class="bl-bm-plate-actions">
          <Button onClick={() => void startBeat(bm.token)}>다시 그리기</Button>
          <Button quiet hotkey="Esc" onClick={() => goToMenu()}>노트로 돌아가기</Button>
        </div>
      </div>
    </div>
  );
}
