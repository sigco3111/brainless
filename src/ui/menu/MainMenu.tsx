// Main menu (shot S9): an open lab notebook over the dimmed live dish on the bench. The left page is
// the title page; the right page is the contents and the pages it opens (Experiments, Settings,
// Credits) and opens the modes.
import './menu.css';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { menuPage, mode, hud, settings, updateSettings, type FrameCap, type MenuPage, type QualityTier, type Settings as SettingsT } from '../../app/state.ts';
import { benchmarkQuality, listExperiments, setKeyCapture, startExperiment, startSandbox, goToMenu } from '../../app/shell.ts';
import { ACTION_LABELS, keyHint, keys, keysVersion, type GameAction } from '../../app/keys.ts';
import { keyLabel, normalizeKey } from '../../core/input/index.ts';
import { openBlob } from '../../modes/blob/state.ts';
import { openMapLab } from '../../modes/maplab/state.ts';
import { clockParts } from '../../app/speed.ts';
import { sfx } from '../../app/sfx.ts';
import { Button, Label, Pencil, Segmented, Slider, Stamp, Tape, Toggle, cx, inkFlash } from '../kit/kit.tsx';
import { CREDITS } from './credits.ts';
import { volumes, setVolume, type BusId } from '../../audio/index.ts';
import { startBeat } from '../../modes/beat/state.ts';
import { progress } from '../../modes/experiments/index.tsx';

const MEDAL_NAME = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' } as const;

function go(p: MenuPage) { sfx('page'); menuPage.value = p; }

function Entry(p: { n: string; title: string; note: string; onClick: () => void; later?: boolean; small?: boolean }) {
  return (
    <li>
      <button type="button" class={cx('bl-entry', p.small && 'is-small')} onPointerEnter={() => sfx('tick')}
        onPointerDown={(e) => inkFlash(e)} onClick={() => { sfx('tap'); p.onClick(); }}>
        <span class="bl-entry-n">{p.n}</span>
        <span class="bl-entry-body">
          <span class="bl-entry-title">{p.title}<svg class="bl-underline" viewBox="0 0 200 8" preserveAspectRatio="none"><path d="M2 5 C40 2 90 7 140 4 S190 3 198 5" /></svg></span>
          {!p.small && <span class="bl-entry-note">{p.note}</span>}
        </span>
        <span class="bl-leader" />
        {p.later ? <span class="bl-entry-later">추후 빌드</span> : <span class="bl-entry-arrow" aria-hidden="true">&#8594;</span>}
      </button>
    </li>
  );
}

function Contents() {
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Label>목차</Label><span class="bl-folio">p. 1</span></div>
      <ol class="bl-entries">
        <Entry n="I" title="실험" note="아홉 편의 발표된 연구를 당신의 실험대에 차려 놓았습니다" onClick={() => go('experiments')} />
        <Entry n="II" title="Sandbox" note="살아 있는 접시 하나와 트레이의 모든 도구" onClick={() => void startSandbox()} />
        <Entry n="III" title="지도 실험실" note="도시는 귀리가 되고, 산과 바다는 빛이 됩니다" onClick={() => void openMapLab()} />
        <Entry n="IV" title="블롭" note="직접 먹이고 기르는 나만의 배양체" onClick={() => void openBlob()} />
        <Entry n="V" title="점균을 이겨라" note="같은 도시들 위에 철도망을 그려 대결합니다" onClick={() => void startBeat()} />
      </ol>
      <ol class="bl-entries is-minor">
        <Entry n="" title="설정" note="" small onClick={() => go('settings')} />
        <Entry n="" title="크레딧" note="" small onClick={() => go('credits')} />
      </ol>
    </div>
  );
}

function Back() {
  return <button type="button" class="bl-back" onPointerEnter={() => sfx('tick')} onClick={() => go('home')}><span aria-hidden="true">&#8592;</span> 목차 <span class="bl-key">Esc</span></button>;
}

function Experiments() {
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Back /><span class="bl-folio">p. 3</span></div>
      <h2 class="bl-h2">실험</h2>
      <p class="bl-pencil bl-lede">각 실험은 발표된 연구를 재현합니다. 과학자들이 본 결과에 맞춰 보고, 그다음 넘어서 보세요.</p>
      <ol class="bl-exp">
        {listExperiments().map((x) => {
          // Completion and the best medal per row, from the saved campaign progress (E10).
          const lp = progress.value.levels[`level${x.number}`];
          const medal = lp?.medal ?? null;
          return (
            <li class={cx(!x.preset && 'is-closed', medal && `has-${medal}`)}>
              <span class="bl-exp-n">{String(x.number).padStart(2, '0')}</span>
              <span class="bl-exp-body"><span class="bl-exp-title">{x.title}</span><span class="bl-exp-src">{x.source}</span></span>
              <span class={cx('bl-exp-medal', medal && `is-${medal}`)} title={medal ? `${MEDAL_NAME[medal]} medal` : lp?.runs ? '실행함, 아직 메달 없음' : '아직 실행 안 함'}>
                {medal ? <><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" /></svg>{MEDAL_NAME[medal]}</> : lp?.runs ? 'tried' : null}
              </span>
              {x.preset
                ? <Button quiet onClick={() => void startExperiment(x.id)}>세팅</Button>
                : <Pencil class="bl-exp-wip">아직 정리 중</Pencil>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const QUALITY: readonly { id: QualityTier; label: string }[] = [{ id: 'low', label: 'Low' }, { id: 'medium', label: '배지' }, { id: 'high', label: 'High' }, { id: 'ultra', label: 'Ultra' }];
const CAPS: readonly { id: string; label: string }[] = [{ id: '0', label: 'Off' }, { id: '30', label: '30' }, { id: '60', label: '60' }, { id: '120', label: '120' }];

const SOUND: readonly { id: BusId; label: string }[] = [
  { id: 'master', label: 'Master' }, { id: 'music', label: 'Music' }, { id: 'ambience', label: 'Ambience' },
  { id: 'sfx', label: 'Effects' }, { id: 'voice', label: 'Voice' }, { id: 'organism', label: 'Organism' },
];

type SetTab = 'display' | 'sound' | 'keys';
const SET_TABS: readonly { id: SetTab; label: string }[] = [{ id: 'display', label: 'Display' }, { id: 'sound', label: 'Sound' }, { id: 'keys', label: 'Keys' }];
const setTab = signal<SetTab>('display');
const benchBusy = signal(false);

function qualityNote(s: SettingsT): string {
  if (benchBusy.value) return '그래픽 카드를 3초간 측정하는 중...';
  if (s.qualitySource === 'auto' && s.benchMs !== null) return `Picked by the 3 second test: a frame took ${s.benchMs.toFixed(1)} ms at High.`;
  if (s.qualitySource === 'user') return s.benchMs !== null ? `Your choice. The 3 second test measured ${s.benchMs.toFixed(1)} ms a frame at High.` : '선택하세요.';
  return '낮은 단계는 느린 그래픽 카드를 위해 접시를 작은 크기로 그립니다. 울트라는 화면보다 크게 그린 뒤 줄여서 보여 줍니다.';
}

function DisplaySettings() {
  const s = settings.value;
  const rerun = async () => { if (benchBusy.value) return; benchBusy.value = true; try { await benchmarkQuality(); } finally { benchBusy.value = false; } };
  return (
    <>
      <div class="bl-set-row"><span class="bl-set-label">화질</span><Segmented value={s.quality} options={QUALITY} onChange={(q) => updateSettings({ quality: q, qualitySource: 'user' })} /></div>
      <div class="bl-set-bench">
        <Pencil class="bl-set-note">{qualityNote(s)}</Pencil>
        <Button quiet disabled={benchBusy.value} onClick={() => void rerun()}>다시 측정</Button>
      </div>
      <Slider label="Resolution" value={s.resScale} min={0.5} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onInput={(v) => updateSettings({ resScale: Math.round(v * 20) / 20 })} />
      <div class="bl-set-row"><span class="bl-set-label">프레임 제한</span><Segmented value={String(s.frameCap)} options={CAPS} onChange={(c) => updateSettings({ frameCap: Number(c) as FrameCap })} /></div>
      <Pencil class="bl-set-note">제한을 두면 노트북의 전력과 팬 소음이 줄어듭니다. 끄기는 디스플레이를 따릅니다.</Pencil>
      <Toggle label="움직임 줄이기 (카메라가 미끄러지지 않고 컷 전환, 흐르는 배경 없음)" on={s.reduceMotion} onChange={(on) => updateSettings({ reduceMotion: on })} />
      <Toggle label="색약 친화 오버레이 (파랑, 하늘색, 분홍 선, 더 굵게)" on={s.colorblind} onChange={(on) => updateSettings({ colorblind: on })} />
    </>
  );
}

function SoundSettings() {
  const vol = volumes.value;
  return (
    <>
      <div class="bl-set-sound">
        {SOUND.map((b) => <Slider label={b.label} value={vol[b.id]} onInput={(v) => setVolume(b.id, v)} />)}
      </div>
      <Pencil class="bl-set-note">생명체는 점균 자신의 조용한 소리입니다. 퍼질 때의 축축한 갈라짐, 흐름에 따른 낮은 부풂, 물러날 때의 바스락거림. 작게 시작합니다.</Pencil>
    </>
  );
}

function KeySettings() {
  void keysVersion.value;
  const [wait, setWait] = useState<GameAction | null>(null);
  const [note, setNote] = useState<string>('키를 클릭한 뒤 새 키를 누르세요. Esc는 항상 뒤로 가기이며 바꿀 수 없습니다.');
  useEffect(() => {
    if (!wait) return;
    setKeyCapture(true);
    const on = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { setWait(null); setNote('그대로 두었습니다.'); return; }
      const r = keys.rebind(wait, e.key);
      if (!r.ok) { setNote(`${keyLabel(normalizeKey(e.key))} is kept for the browser or the game. Try another key.`); return; }
      sfx('toggle');
      const label = ACTION_LABELS.find((x) => x.id === wait)?.label ?? wait;
      const other = r.swapped ? ACTION_LABELS.find((x) => x.id === r.swapped)?.label ?? r.swapped : null;
      setNote(other ? `${label} is now ${keyHint(wait)}; ${other} moved to ${keyHint(r.swapped!)}.` : `${label} is now ${keyHint(wait)}.`);
      setWait(null);
    };
    window.addEventListener('keydown', on, { capture: true });
    return () => { window.removeEventListener('keydown', on, { capture: true }); setKeyCapture(false); };
  }, [wait]);
  return (
    <>
      <Pencil class="bl-set-note bl-keys-note">{wait ? `Press the new key for ${ACTION_LABELS.find((x) => x.id === wait)?.label ?? wait} (Esc to cancel).` : note}</Pencil>
      <ul class="bl-keys">
        {ACTION_LABELS.map((a) => (
          <li>
            <span class="bl-keys-label">{a.label}</span>
            <button type="button" class={cx('bl-keycap', wait === a.id && 'is-wait')} data-action={a.id} onPointerEnter={() => sfx('tick')}
              onClick={() => { sfx('tap'); setWait(wait === a.id ? null : a.id); }}>{wait === a.id ? '...' : keyHint(a.id)}</button>
          </li>
        ))}
      </ul>
      <div class="bl-keys-foot"><Button quiet disabled={keys.isDefault()} onClick={() => { keys.reset(); setNote('모든 키가 원래 배치로 돌아갔습니다.'); }}>모든 키 초기화</Button></div>
    </>
  );
}

function Settings() {
  const t = setTab.value;
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Back /><span class="bl-folio">p. 41</span></div>
      <h2 class="bl-h2">설정</h2>
      <div class="bl-set-tabs" role="tablist">
        {SET_TABS.map((x) => (
          <button type="button" role="tab" aria-selected={t === x.id} class={cx('bl-set-tab', t === x.id && 'is-on')} data-tab={x.id}
            onPointerEnter={() => sfx('tick')} onClick={() => { sfx('page'); setTab.value = x.id; }}>{x.label}</button>
        ))}
      </div>
      <div key={t} class="bl-settings bl-scroll bl-fade-edges bl-enter">
        {t === 'display' ? <DisplaySettings /> : t === 'sound' ? <SoundSettings /> : <KeySettings />}
      </div>
    </div>
  );
}

function Credits() {
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Back /><span class="bl-folio">p. 42</span></div>
      <h2 class="bl-h2">크레딧</h2>
      <div class="bl-credits bl-scroll bl-fade-edges">
        <p class="bl-credit-made">Samizdat Publications 제작. 포함된 모든 에셋과 그 라이선스.</p>
        {CREDITS.map((g) => (
          <section>
            <h3 class="bl-credit-h">{g.heading}</h3>
            <ul>
              {g.items.map((i) => (
                <li>
                  <span class="bl-c-what">{i.what}</span>
                  <span class="bl-c-who">{i.who}</span>
                  <span class="bl-c-meta"><span class="bl-c-lic">{i.licence}</span>{i.url && <span class="bl-c-url">{i.url}</span>}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Pencil sketch on the title page: a few oats joined the way the mold joins them. */
function Sketch() {
  const n: [number, number][] = [[30, 40], [92, 22], [150, 52], [118, 104], [52, 112], [176, 120], [210, 70]];
  const e: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0], [2, 6], [3, 5], [5, 6], [1, 3]];
  return (
    <svg class="bl-sketch" viewBox="0 0 240 150" aria-hidden="true">
      {e.map(([a, b]) => { const p = n[a]!; const q = n[b]!; const mx = (p[0] + q[0]) / 2 + (a % 2 ? 4 : -3); const my = (p[1] + q[1]) / 2 + (b % 2 ? -3 : 4); return <path d={`M${p[0]} ${p[1]} Q${mx} ${my} ${q[0]} ${q[1]}`} />; })}
      {n.map(([x, y]) => <ellipse cx={x} cy={y} rx="5.5" ry="4.2" />)}
    </svg>
  );
}

function TitlePage() {
  const { hour } = clockParts(hud.simSeconds.value);
  return (
    <div class="bl-page-body bl-title-page">
      <div class="bl-page-head"><Label>연구 노트, 3권</Label><span class="bl-folio">P. polycephalum</span></div>
      <h1 class="bl-title">BRAINLESS</h1>
      <p class="bl-sub">미로를 풀고, 철도를 놓고, 어디 갔었는지 기억하는 단세포로 하는 실험. 모두 뇌 없이.</p>
      <div class="bl-specimen">
        <Tape x="-1.4rem" y="-0.6rem" angle={-8} />
        <Tape x="calc(100% - 3.8rem)" y="calc(100% - 0.9rem)" angle={-5} />
        <dl>
          <dt>표본</dt><dd><i>Physarum polycephalum</i>, 원형질체</dd>
          <dt>배지</dt><dd>일반 한천, 어둡고 축축하게 유지</dd>
          <dt>먹이</dt><dd>압착 귀리</dd>
        </dl>
      </div>
      <div class="bl-sketch-wrap">
        <Sketch />
        <Pencil class="bl-sketch-note" angle={-4}>먹이가 흐르는 곳은 관이 굵어지고 나머지는 사라집니다</Pencil>
      </div>
      <div class="bl-title-foot">
        <Pencil angle={-2}>culture on the bench: hour {hour}</Pencil>
        <Stamp angle={-8}>살아 있는 배양체</Stamp>
      </div>
    </div>
  );
}

function RightPage() {
  const p = menuPage.value;
  const body: Record<MenuPage, () => ComponentChildren> = { home: Contents, experiments: Experiments, settings: Settings, credits: Credits };
  const B = body[p];
  return <div key={p} class="bl-swap bl-enter"><B /></div>;
}

export function MainMenu() {
  return (
    <div class="bl-menu">
      <div class="bl-spread">
        <div class="bl-sheet bl-left bl-paper bl-grid"><TitlePage /></div>
        <div class="bl-rings" aria-hidden="true">{Array.from({ length: 17 }, () => <span />)}</div>
        <div class="bl-sheet bl-right bl-paper bl-grid"><RightPage /></div>
      </div>
    </div>
  );
}

const STUBS: Record<'maplab' | 'beat', { title: string; body: string; note: string }> = {
  maplab: {
    title: '지도 실험실',
    body: '지구상의 어느 지역이든 고르세요. 도시는 귀리 조각이 되고, 산과 바다는 점균이 피하는 빛이 되며, 자라난 네트워크를 실제 도로와 철도 위에 겹쳐 볼 수 있습니다.',
    note: '이 페이지는 추후 빌드에서 열립니다.',
  },
  beat: {
    title: '점균을 이겨라',
    body: '점균이 같은 도시들 위에 자기 네트워크를 키우는 동안 펜으로 철도망을 그립니다. 비용, 이동 시간, 끊겼을 때의 생존력으로 둘 다 점수를 받습니다. 도쿄가 먼저입니다.',
    note: '펜을 다듬는 중입니다. 추후 빌드에서 만나요.',
  },
};

export function StubPage() {
  const m = mode.value;
  if (m !== 'beat') return null;
  const s = STUBS[m];
  return (
    <div class="bl-stub">
      <div key={m} class="bl-stub-card bl-card bl-paper bl-index bl-enter">
        <Tape x="42%" y="-0.7rem" angle={-3} />
        <div class="bl-stub-head"><Label>노트 페이지</Label><Stamp ink angle={-7}>추후 빌드</Stamp></div>
        <h2 class="bl-h2">{s.title}</h2>
        <p class="bl-stub-body">{s.body}</p>
        <Pencil class="bl-stub-note">{s.note}</Pencil>
        <div class="bl-stub-actions"><Button onClick={() => goToMenu()} hotkey="Esc">노트로 돌아가기</Button></div>
      </div>
    </div>
  );
}
