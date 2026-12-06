// Brief and results screens of the level flow (notebook UI kit, ART_BIBLE 8). The PI's memos are
// microcassette cards: the tape plays through the audio core's VO player when the line's file
// exists, and the card shows the transcript only while it does not (ANTIGRAVITY_COMPARISON item 7).
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { effect } from '@preact/signals';
import { Button, Label, Pencil, Tape, cx } from '../../ui/kit/kit.tsx';
import type { LevelDef } from '../../data/levels/index.ts';
import { HIGHWAY_COUNTRIES, type HighwayCountryId, type HighwayMap } from '../../data/maps/index.ts';
import { ResultsPlate, type PlateData } from '../../ui/results/plate.tsx';
import { BRIEF_CHOICES, type Kind } from './runner.ts';
import type { MedalTier } from './medals.ts';
import { parseVoScript, spokenSeconds } from './vo.ts';
import { useVoMemo, type VoPlayer } from '../../audio/index.ts';
import { resultsCue, sfx } from '../../app/sfx.ts';
import VO_MD from '../../../docs/VO_SCRIPT.md?raw';
import card1 from '../../../assets/art/cards/level1.jpg';
import card2 from '../../../assets/art/cards/level2.jpg';
import card3 from '../../../assets/art/cards/level3.jpg';
import card4 from '../../../assets/art/cards/level4.jpg';
import card5 from '../../../assets/art/cards/level5.jpg';
import card6 from '../../../assets/art/cards/level6.jpg';
import card7 from '../../../assets/art/cards/level7.jpg';
import card8 from '../../../assets/art/cards/level8.jpg';
import card9 from '../../../assets/art/cards/level9.jpg';

const CARDS: Record<string, string> = { level1: card1, level2: card2, level3: card3, level4: card4, level5: card5, level6: card6, level7: card7, level8: card8, level9: card9 };
const VO = parseVoScript(VO_MD);
const COUNTRY_NAME: Record<HighwayCountryId, string> = { uk: '영국', usa: 'USA', germany: 'Germany', italy: 'Italy', spain: 'Spain' };

function Cassette(p: { id: string }) {
  return (
    <svg class="bl-cassette" viewBox="0 0 120 76" aria-hidden="true">
      <rect x="2" y="2" width="116" height="72" rx="6" />
      <rect x="12" y="10" width="96" height="30" rx="3" class="bl-cas-label" />
      <text x="60" y="30" text-anchor="middle">{p.id}</text>
      <circle cx="38" cy="54" r="9" /><circle cx="82" cy="54" r="9" />
      <circle cx="38" cy="54" r="3" class="bl-cas-hub" /><circle cx="82" cy="54" r="3" class="bl-cas-hub" />
      <path d="M47 54 H73" />
    </svg>
  );
}

/** Waveform drawn from the transcript's word lengths; while the tape plays, the played part darkens and the bars breathe with the voice level. */
function Waveform(p: { text: string; progress?: number; level?: number }) {
  const words = p.text.split(/\s+/).slice(0, 64);
  const played = Math.floor((p.progress ?? 0) * words.length);
  const k = 0.75 + 0.5 * (p.level ?? 0);
  return (
    <svg class="bl-wave" viewBox={`0 0 ${words.length * 4} 24`} preserveAspectRatio="none" aria-hidden="true">
      {words.map((w, i) => { const h = Math.min(22, (3 + Math.min(18, w.length * 2.1)) * (i === played ? k : 1)); return <line class={cx(i < played && 'is-played')} x1={i * 4 + 2} x2={i * 4 + 2} y1={12 - h / 2} y2={12 + h / 2} />; })}
    </svg>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Play, pause and scrub for a memo whose recording exists. Renders nothing for a transcript-only line. */
function TapeControls(p: { vo: VoPlayer }) {
  const st = p.vo.state.value;
  if (st === 'missing') return null;
  const dur = p.vo.duration.value;
  const playing = st === 'playing';
  return (
    <div class="bl-deck">
      <button type="button" class="bl-deck-btn" aria-label={playing ? '테이프 일시정지' : '테이프 재생'}
        onPointerEnter={() => sfx('tick')} onClick={() => { sfx('tap'); p.vo.toggle(); }}>
        <svg viewBox="0 0 16 16" aria-hidden="true">{playing ? <path d="M5 3.5 V12.5 M11 3.5 V12.5" /> : <path d="M5 3 L13 8 L5 13 Z" />}</svg>
      </button>
      <input type="range" class="bl-deck-scrub" min={0} max={Math.max(0.01, dur)} step={0.05} value={p.vo.position.value}
        aria-label="테이프 위치" disabled={dur <= 0}
        onInput={(e) => p.vo.seek(Number((e.currentTarget as HTMLInputElement).value))} />
      <span class="bl-mono" aria-label="경과 시간과 전체 길이">{clock(p.vo.position.value)} / {dur > 0 ? clock(dur) : '-:--'}</span>
    </div>
  );
}

export function Memo(p: { voId: string; title: string; tilt?: number; compact?: boolean }) {
  const line = VO.get(p.voId);
  const text = line?.text ?? '';
  const vo = useVoMemo(p.voId);
  const hasTape = vo.state.value !== 'missing';
  const dur = vo.duration.value;
  const [open, setOpen] = useState(false);
  return (
    <div class={cx('bl-memo bl-card bl-paper bl-index', p.compact && 'is-compact')} style={{ transform: `rotate(${p.tilt ?? 0.6}deg)` }}>
      <Tape x="40%" y="-0.7rem" angle={2} />
      <div class="bl-memo-head">
        <Cassette id={p.voId} />
        <div class="bl-memo-meta">
          <Label>{p.title}</Label>
          <div class="bl-memo-from">PI가 마이크로카세트로 보냄</div>
          <Waveform text={text} progress={dur > 0 ? vo.position.value / dur : 0} level={vo.level.value} />
          {hasTape
            ? <TapeControls vo={vo} />
            : <div class="bl-memo-len">{clock(spokenSeconds(text))} <span>녹취록</span></div>}
        </div>
      </div>
      {/* With a recording the tape is the memo: the transcript (which retells the brief) folds away until asked for. */}
      {hasTape && <button type="button" class="bl-memo-toggle" aria-expanded={open} onClick={() => { sfx('tap'); setOpen(!open); }}>{open ? '녹취록 숨기기' : '녹취록 읽기'}</button>}
      {(!hasTape || open) && <div class="bl-memo-text bl-scroll">{text.split('\n\n').map((para) => <p>{para}</p>)}</div>}
    </div>
  );
}

function Numbers(p: { level: LevelDef }) {
  return (
    <dl class="bl-brief-nums">
      {p.level.card.numbers.slice(0, 4).map((n) => (<><dt>{n.label}</dt><dd>{n.value}</dd></>))}
    </dl>
  );
}

export function BriefView(p: { level: LevelDef; kind: Kind; country: HighwayCountryId; map: HighwayMap | null; onCountry: (c: HighwayCountryId) => void; onBegin: () => void; onBack: () => void; onChoice?: (id: string) => void }) {
  const l = p.level;
  const choice = BRIEF_CHOICES[p.kind];
  const [picked, setPicked] = useState(choice?.paper ?? '');
  return (
    <div class="bl-brief" data-flow="brief">
      <div class="bl-brief-paper bl-card bl-paper">
        <Tape x="-1rem" y="-0.6rem" angle={-7} />
        <div class="bl-brief-top">
          <Label>{`Experiment ${l.number}`}</Label>
          <span class="bl-brief-based">{l.basedOn}</span>
        </div>
        <h2 class="bl-brief-title">{l.title}</h2>
        <div class="bl-brief-body">
          <figure class="bl-brief-fig">
            <img src={CARDS[l.id]} alt={`Ink illustration for ${l.title}`} />
            <figcaption>{l.card.title}</figcaption>
          </figure>
          <div class="bl-brief-text">
            <p>{l.card.setup}</p>
          </div>
        </div>
        <Numbers level={l} />
        <div class="bl-brief-cite">{l.card.citations.slice(0, 2).map((c) => <p>{c.text}</p>)}</div>
      </div>
      <div class="bl-brief-side">
        <Memo voId={l.vo.brief} title="음성 메모" />
        <div class="bl-brief-task bl-card bl-paper bl-index">
          <Label>오늘 밤 할 일</Label>
          <p>{l.card.inGame}</p>
          {l.card.agency && <p class="bl-brief-agency">{l.card.agency}</p>}
          {choice && (
            <div class="bl-choice" role="radiogroup" aria-label={choice.title}>
              <span class="bl-choice-title">{choice.title}</span>
              {choice.options.map((o) => (
                <button type="button" role="radio" aria-checked={o.id === picked} data-choice={o.id} class={cx('bl-country', o.id === picked && 'is-on')}
                  onClick={() => { sfx('tap'); setPicked(o.id); p.onChoice?.(o.id); }}>{o.name}</button>
              ))}
            </div>
          )}
          {p.kind === 'highways' && (
            <div class="bl-countries" role="radiogroup" aria-label="Country">
              {HIGHWAY_COUNTRIES.map((c) => (
                <button type="button" role="radio" aria-checked={c === p.country} data-country={c} class={cx('bl-country', c === p.country && 'is-on')} onClick={() => p.onCountry(c)}>{COUNTRY_NAME[c]}</button>
              ))}
              {p.map && <Pencil class="bl-country-note">{`${p.map.nodes.length} urban areas, start in ${p.map.nodes.find((n) => n.id === p.map!.capital)?.name ?? 'the capital'}`}</Pencil>}
            </div>
          )}
          <div class="bl-brief-actions">
            <Button onClick={p.onBegin} class="bl-begin">실험 시작</Button>
            <Button quiet onClick={p.onBack} hotkey="Esc">노트</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

const TIER_NAME: Record<MedalTier, string> = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };

function Unlocks(p: { level: LevelDef; medal: MedalTier | null }): ComponentChildren {
  if (!p.medal) return <Pencil>메달을 따면 다음 실험이 열립니다.</Pencil>;
  const names: Record<string, string> = { tweezers: 'tweezers', pipette: 'pipette', lightBox: 'light box', mazeEditor: 'maze editor', lightProjector: 'light projector', networkOverlay: 'network overlay', mapLab: '지도 실험실' };
  const u = p.level.unlocks.filter((x) => x !== 'nextLevel').map((x) => names[x] ?? x);
  return <Pencil>{`Unlocked: ${[...u, ...(p.level.unlocks.includes('nextLevel') ? ['the next experiment'] : [])].join(', ')}.`}</Pencil>;
}

export function ResultsView(p: { data: PlateData; level: LevelDef; medal: MedalTier | null; reaction: 'matched' | 'beat' | 'missed'; next: (() => void) | null; again: () => void; back: () => void }) {
  const vo = p.level.vo[p.reaction];
  const tape = useVoMemo(vo);
  // The PI's reaction plays once on the voice bus as soon as its recording is loaded (levels without a
  // recording show the transcript only); the tape card then pauses, replays and scrubs it.
  useEffect(() => {
    let played = false;
    return effect(() => { if (!played && tape.state.value === 'ready') { played = true; tape.play(); } });
  }, [tape]);
  // A results stinger (and the stamp and medal chime) as the plate comes up, under the reaction.
  useEffect(() => { resultsCue(p.reaction, p.medal !== null); }, []);
  return (
    <div class="bl-resview" data-flow="results" data-medal={p.medal ?? 'none'}>
      <div class="bl-plate-wrap bl-card"><ResultsPlate data={p.data} /></div>
      <div class="bl-res-side">
        <div class="bl-res-medal bl-card bl-paper bl-index">
          <Label>결과</Label>
          <div class="bl-res-tier">{p.medal ? `${TIER_NAME[p.medal]} medal` : '아직 메달 없음'}</div>
          {p.data.verdict && <p class="bl-res-verdict">{p.data.verdict}</p>}
          <p class="bl-res-desc"><span class="bl-res-k">{p.medal ? `${TIER_NAME[p.medal]} asks for` : '통과 조건'}</span>{p.medal ? p.level.medals[p.medal].description : p.level.success.description}</p>
          <Unlocks level={p.level} medal={p.medal} />
          <div class="bl-res-memo">
            <div class="bl-res-memo-head"><Cassette id={vo} /><Label>PI, 테이프로</Label></div>
            <TapeControls vo={tape} />
            <p>{VO.get(vo)?.text ?? ''}</p>
          </div>
          <div class="bl-res-actions">
            {p.next && <Button onClick={p.next} class="bl-next">다음 실험</Button>}
            <Button quiet onClick={p.again}>다시 하기</Button>
            <Button quiet onClick={p.back} hotkey="Esc">노트</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
