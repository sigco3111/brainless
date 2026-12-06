// In-run HUD in the notebook style (PLAN M4 tasks 3 and 4, ANTIGRAVITY_COMPARISON items 2 and 3):
// guidance card (top left), lab clock with speed chips (top centre), view switcher and overlay pills
// (top right), tool tray of physical objects (bottom), plus the dish effects layer (click flashes,
// the scalpel line, the tool cursor) and city labels.
import './hud.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { hud, guidance, mode, resultsSlot, ALL_TOOLS, PANEL_TOOLS, LINE_TOOLS, type PillId, type PulseSchedule, type ToolId } from '../../app/state.ts';
import { keyHint } from '../../app/keys.ts';
import { SPEEDS, clockParts, formatX, offeredSpeeds } from '../../app/speed.ts';
import { TOOL_KEY_OF, applyPulseSchedule, applyStrain, currentExperimentId, exitMicroscope, getCanvas, getLook, goToMenu, listExperiments, microHover, onDishFrame, onDishFx, selectTool, setOverlay, setSpeed, setView, toggleLightBox, toggleMicroscope, type CutLine } from '../../app/shell.ts';
import { dishToScreen, hasPulseHook } from '../../app/tools.ts';
import { STRAINS } from '../../data/strains.ts';
import { sfx } from '../../app/sfx.ts';
import { Button, Chip, Label, Segmented, Tip, cx, inkFlash } from '../kit/kit.tsx';
import { ToolDrawing } from '../kit/icons.tsx';
import { ToyDrawer } from '../../toybox/Drawer.tsx';
import { StressPanel } from './StressPanel.tsx';
import { BLOB_SPEEDS } from '../../data/blob.ts';
import { TimelapseControl } from './Timelapse.tsx';
import { trayConfig } from './tray-config.ts';

function GuidanceCard() {
  const g = guidance.value;
  const expId = currentExperimentId();
  const exp = expId ? listExperiments().find((x) => x.id === expId) : null;
  return (
    <div class="bl-guide bl-card bl-paper bl-index">
      <span class="bl-tape bl-guide-tape" />
      <div class="bl-guide-head">
        <Label>{exp ? `Experiment ${exp.number}: ${exp.title}` : mode.value === 'mapgrow' ? '지도 실험실' : 'Sandbox'}</Label>
      </div>
      {g && (
        <div key={g.phase} class="bl-enter">
          <div class="bl-guide-phase"><span class="bl-guide-dot" />{g.phase}</div>
          <p class="bl-guide-line">{g.line}</p>
          {g.action && <Button quiet onClick={g.action.run}>{g.action.label}</Button>}
        </div>
      )}
    </div>
  );
}

function ClockFace(p: { hours: number }) {
  const a = ((p.hours % 12) / 12) * 360;
  const m = ((p.hours % 1) * 360);
  return (
    <svg class="bl-dial" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="21" />
      {Array.from({ length: 12 }, (_, i) => { const t = (i / 12) * Math.PI * 2; return <line x1={24 + Math.sin(t) * 17.5} y1={24 - Math.cos(t) * 17.5} x2={24 + Math.sin(t) * (i % 3 ? 19.5 : 20.5)} y2={24 - Math.cos(t) * (i % 3 ? 19.5 : 20.5)} />; })}
      <line class="bl-dial-h" x1="24" y1="24" x2={24 + Math.sin((a * Math.PI) / 180) * 11} y2={24 - Math.cos((a * Math.PI) / 180) * 11} />
      <line class="bl-dial-m" x1="24" y1="24" x2={24 + Math.sin((m * Math.PI) / 180) * 16} y2={24 - Math.cos((m * Math.PI) / 180) * 16} />
      <circle cx="24" cy="24" r="1.6" class="bl-dial-pin" />
    </svg>
  );
}

function LabClock() {
  const s = hud.simSeconds.value;
  const { hour, minute } = clockParts(s);
  const speed = hud.speed.value;
  const x = hud.achievedX.value;
  const asked = SPEEDS.find((q) => q.id === speed)?.x ?? 0;
  const short = asked > 0 && x > 0 && x < asked * 0.9;
  // Honest chips (T8): only speeds this dish reaches, then a top chip labelled by what it achieves.
  const chips = offeredSpeeds(hud.speedCeiling.value, mode.value === 'blob' ? BLOB_SPEEDS : SPEEDS.map((q) => q.id));
  const top = chips[chips.length - 1]!.id;
  const offered = chips.some((c) => c.id === speed);
  return (
    <div class="bl-clock bl-card bl-paper">
      <ClockFace hours={s / 3600} />
      <div class="bl-clock-time">
        <Label>시뮬레이션 시간</Label>
        <div class="bl-clock-hour">Hour {hour}<span class="bl-clock-min">:{String(minute).padStart(2, '0')}</span></div>
      </div>
      <div class="bl-clock-speeds">
        <div class="bl-chips">
          {chips.map((q) => (
            <Tip text={q.tip} up={false}>
              <Chip on={speed === q.id || (!offered && speed !== 'pause' && q.id === top)} onClick={() => setSpeed(q.id)} class={q.id === 'pause' ? 'bl-pause' : undefined}>
                {q.id === 'pause' ? <svg viewBox="0 0 10 10" class="bl-pause-ico"><rect x="2" y="1.5" width="2" height="7" /><rect x="6" y="1.5" width="2" height="7" /></svg> : q.label}
              </Chip>
            </Tip>
          ))}
        </div>
        <Tip text="최근 1초 동안 시뮬레이션 시계로 측정한 값입니다. 모든 단계마다 접시 위 모든 개체가 움직이고, 그래픽 카드는 한 프레임에 들어가는 만큼만 처리하므로, 최대는 이 기기에서 접시가 낼 수 있는 가장 빠른 속도입니다." up={false}>
          <span class={cx('bl-achieved', short && 'is-short')}>{speed === 'pause' ? 'paused' : short ? `running at ${formatX(x)}, the top speed here` : `running at ${formatX(x)}`}</span>
        </Tip>
      </div>
    </div>
  );
}

const PILLS: readonly { id: PillId; label: string; tip: string }[] = [
  { id: 'rail', label: '실제 철도', tip: '같은 마을들을 잇는 실제 철도망 (OpenStreetMap).' },
  { id: 'mst', label: 'MST', tip: '최소 신장 트리: 모든 귀리를 잇는 가장 짧은 연결 집합. 가장 저렴한 네트워크입니다.' },
  { id: 'gabriel', label: 'Gabriel', tip: '가브리엘 그래프: 두 귀리 사이의 원 안에 다른 귀리가 없으면 연결합니다.' },
  { id: 'rng', label: 'RNG', tip: '상대 근접 그래프: 두 귀리 모두에게 더 가까운 세 번째 귀리가 없으면 연결합니다.' },
  { id: 'delaunay', label: 'Delaunay', tip: '들로네 삼각분할: 모든 자연 이웃 연결. 넷 중 가장 많이 연결됩니다.' },
  { id: 'light', label: '빛 마스크', tip: '한천 위에 빛이 닿는 곳을 표시합니다. 점균은 빛을 피합니다.' },
  { id: 'labels', label: '도시 이름', tip: '각 귀리가 나타내는 마을의 이름을 표시합니다.' },
];

function TopRight() {
  const v = hud.view.value; const lb = hud.lightBox.value;
  const micro = hud.micro.value !== 'off';
  const o = hud.overlays.value; const avail = hud.pillsAvailable.value;
  const highways = getLook()?.level === 'highways';
  // Only the overlays this dish can draw and this mode uses; none at all hides the card (E8).
  const want = trayConfig.value.pills;
  // Map Lab has its own Real roads switch on its panel: one road toggle, not two (M8).
  const pills = PILLS.filter((p) => avail.has(p.id) && (!want || want.includes(p.id)) && !(p.id === 'rail' && mode.value === 'mapgrow'));
  return (
    <div class="bl-topright">
      <div class="bl-views bl-card bl-paper">
        <Label>보기</Label>
        {/* One view at a time (Bench, Macro, Microscope); the light box is a separate switch under either (T6). */}
        <div class="bl-chips" role="group" aria-label="보기">
          <Chip on={!micro && v === 'bench'} hotkey={keyHint('viewBench')} onClick={() => setView('bench')}>실험대</Chip>
          <Chip on={!micro && v === 'macro'} hotkey={keyHint('viewMacro')} onClick={() => setView('macro')}>매크로</Chip>
          <Tip text="접시의 관을 클릭하면 위상차 대물렌즈로 그 안에서 세포질이 흐르는 모습을 볼 수 있습니다.">
            <Chip on={micro} hotkey={keyHint('microscope')} onClick={() => { sfx('tap'); toggleMicroscope(); }}>현미경</Chip>
          </Tip>
        </div>
        <span class="bl-views-sep" />
        <Tip text="램프를 끄고 접시를 아래에서 비춥니다. 실험대와 매크로 보기에서 작동합니다.">
          <Chip dot class="bl-lb-toggle" on={!micro && lb} hotkey={keyHint('lightBox')} disabled={micro} onClick={() => toggleLightBox()}>라이트 박스</Chip>
        </Tip>
        <span class="bl-views-sep" />
        <Button quiet hotkey="Esc" onClick={() => goToMenu()}>노트</Button>
      </div>
      {mode.value === 'sandbox' && !hud.stressOpen.value && (
        <Tip text="네트워크의 실시간 측정기를 엽니다(귀리를 얼마나 잘 잇는지, 관을 얼마나 쓰는지). 자르거나 소금을 뿌리거나 빛을 비추고 얼마나 빨리 회복하는지 보세요.">
          <div class="bl-stress-open bl-card bl-paper"><Button quiet onClick={() => { hud.stressOpen.value = true; }}>스트레스 테스트</Button></div>
        </Tip>
      )}
      {mode.value === 'sandbox' && hud.stressOpen.value && <StressPanel />}
      {mode.value === 'sandbox' && <TimelapseControl label="Sandbox" slug="sandbox" />}
      {pills.length > 0 && (
        <div class="bl-pills bl-card bl-paper">
          <Label>오버레이</Label>
          <div class="bl-chips is-wrap">
            {pills.map((p) => (
              <Tip text={p.id === 'rail' && highways ? '같은 도시들 사이의 실제 고속도로와 간선도로.' : p.tip}>
                <Chip dot on={o[p.id]} onClick={() => setOverlay(p.id, !o[p.id])}>{p.id === 'rail' && highways ? 'Motorways' : p.label}</Chip>
              </Tip>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const TOOL_INFO: Record<ToolId, { name: string; verb: string; tip: string }> = {
  tweezers: { name: 'Tweezers', verb: 'place an oat', tip: '한천을 클릭해 귀리 조각을 떨어뜨리세요. 먹이는 점균을 끌어당깁니다.' },
  pipette: { name: 'Pipette', verb: 'drip water', tip: '드래그해서 한천을 적시세요. 물은 점균을 활발하게 하고 말라 있는 균핵을 깨웁니다.' },
  projector: { name: 'Projector', verb: 'paint light', tip: '드래그해서 한천에 빛을 칠하세요. 점균은 빛에서 멀어집니다.' },
  salt: { name: 'Salt', verb: 'drop a crystal', tip: '클릭해서 소금 결정을 떨어뜨리세요. 점균은 짠 한천을 피합니다.' },
  scalpel: { name: 'Scalpel', verb: 'cut tubes', tip: '관을 가로질러 선을 그어 자르세요. 네트워크가 우회하는 모습을 지켜보세요.' },
  tablets: { name: 'Tablets', verb: 'place a food tablet', tip: '단백질 대 탄수화물 비율이 다섯 가지인 먹이 정제로, 설탕이 많은 파랑에서 단백질이 풍부한 빨강까지 색으로 구분됩니다. 비율을 고른 뒤 한천을 클릭하세요.' },
  bridge: { name: '쓴 다리', verb: 'drag a bitter strip', tip: '드래그해서 키니네를 바른 좁은 한천 띠를 놓으세요. 점균은 처음엔 싫어하다가 연습하면 익숙해집니다.' },
  fuse: { name: 'Fuse', verb: 'drag from one plasmodium to another', tip: '두 원형질체 사이를 드래그해 서로 붙이세요. 정맥이 이어지면 하나가 되어 배운 것을 나눕니다.' },
  env: { name: 'Environment', verb: 'set the pulse schedule', tip: '일정한 간격으로 짧은 저온 또는 건조 자극을 예약하세요. 자극마다 점균이 느려집니다. 그다음 멈추고 지켜보세요.' },
  strain: { name: 'Strains', verb: 'choose a strain', tip: '배양체를 다른 균주로 바꿉니다. 탐색 성향, 속도, 색이 다릅니다. 각각 관찰 노트가 딸려 있습니다.' },
  dye: { name: '식용 색소', verb: 'drop blue dye on a tube', tip: '관을 클릭해 파란 식용 색소를 떨어뜨리세요. 잉크가 박동마다 앞뒤로 출렁이며 스스로 퍼지는 것보다 훨씬 빠르게 네트워크를 따라 달리는 모습을 보세요.' },
};

/** Food tablet ratios (mirrors TABLET_RATIOS in src/render/food.ts; kept here so the HUD does not load three). */
export const TABLETS: readonly { label: string; color: string; tip: string }[] = [
  { label: '1:3', color: '#2f6fd0', tip: '단백질 1 대 탄수화물 3: 설탕이 많음.' },
  { label: '1:2', color: '#1f9e9a', tip: '단백질 1 대 탄수화물 2.' },
  { label: '1:1', color: '#6f5fd0', tip: '단백질과 탄수화물 동량.' },
  { label: '2:1', color: '#b04fae', tip: '단백질 2 대 1: 가장 잘 자라는 배합 (Dussutour et al. 2010).' },
  { label: '3:1', color: '#d04a72', tip: '단백질 3 대 1: 단백질이 풍부함.' },
];

function TabletCard() {
  const r = hud.tabletRatio.value;
  return (
    <div class="bl-toolcard bl-card bl-paper bl-enter">
      <Label>정제 비율, 단백질 : 탄수화물</Label>
      <div class="bl-chips">
        {TABLETS.map((t, i) => (
          <Tip up text={t.tip}>
            <Chip on={r === i} onClick={() => { hud.tabletRatio.value = i; }}><span class="bl-swatch" style={{ background: t.color }} />{t.label}</Chip>
          </Tip>
        ))}
      </div>
    </div>
  );
}

const INTERVALS = [15, 30, 45, 60, 75, 90] as const;
const DURATIONS = [5, 10, 15] as const;
const COUNTS = [1, 2, 3, 5, 0] as const;

function EnvCard() {
  const s = hud.pulse.value;
  const [hooked, setHooked] = useState(() => hasPulseHook(getLook()));
  const set = (p: Partial<PulseSchedule>) => {
    hud.pulse.value = { ...hud.pulse.value, ...p };
    if (hud.pulse.value.running) setHooked(applyPulseSchedule());
  };
  const run = (on: boolean) => { hud.pulse.value = { ...hud.pulse.value, running: on }; setHooked(applyPulseSchedule()); };
  return (
    <div class="bl-toolcard bl-card bl-paper bl-enter">
      <Label>환경 조절기</Label>
      <div class="bl-toolcard-row"><span class="bl-toolcard-k">간격</span><div class="bl-chips">{INTERVALS.map((m) => <Chip on={s.intervalMin === m} onClick={() => set({ intervalMin: m })}>{m} min</Chip>)}</div></div>
      <div class="bl-toolcard-row"><span class="bl-toolcard-k">지속</span><div class="bl-chips">{DURATIONS.map((m) => <Chip on={s.durationMin === m} onClick={() => set({ durationMin: m })}>{m} min</Chip>)}</div></div>
      <div class="bl-toolcard-row"><span class="bl-toolcard-k">자극</span><Segmented value={s.kind} options={[{ id: 'cold', label: 'Cold' }, { id: 'dry', label: 'Dry' }, { id: 'both', label: '차갑고 건조하게' }]} onChange={(k) => set({ kind: k })} /></div>
      <div class="bl-toolcard-row"><span class="bl-toolcard-k">자극 횟수</span><div class="bl-chips">{COUNTS.map((n) => <Chip on={s.count === n} onClick={() => set({ count: n })}>{n === 0 ? 'until stopped' : String(n)}</Chip>)}</div></div>
      <div class="bl-toolcard-row">
        {s.running ? <Button onClick={() => run(false)}>자극 멈추기</Button> : <Button onClick={() => run(true)}>자극 시작</Button>}
        <span class="bl-toolcard-note">{hooked ? (s.running ? `Pulsing every ${s.intervalMin} min.` : 'Off.') : '이 접시에는 아직 자극 장치가 연결되어 있지 않습니다.'}</span>
      </div>
    </div>
  );
}

function StrainCard() {
  const cur = hud.strain.value;
  const s = STRAINS.find((x) => x.id === cur) ?? STRAINS[0]!;
  return (
    <div class="bl-toolcard bl-card bl-paper bl-enter">
      <Label>균주</Label>
      <div class="bl-chips is-wrap">
        {STRAINS.map((x) => <Chip on={x.id === cur} onClick={() => applyStrain(x.id)}><span class="bl-swatch" style={{ background: x.tint }} />{x.name}</Chip>)}
      </div>
      <p class="bl-toolcard-note is-field">{s.fieldNote}</p>
    </div>
  );
}

/** The food dye card: what the dropper shows, in plain English, with the source. */
function DyeCard() {
  return (
    <div class="bl-toolcard bl-card bl-paper bl-enter">
      <Label>식용 색소</Label>
      <p class="bl-toolcard-note is-field">관 속 세포질은 약 2분에 한 번 앞뒤로 흐르고, 관은 진행하는 파동처럼 수축합니다. 흐름이 한 번 출렁일 때마다 염료가 관을 따라 번져, 단순 확산보다 훨씬 빠르게 전체 네트워크로 퍼집니다.</p>
      <p class="bl-toolcard-note">Alim, Amselem, Peaudecerf, Brenner and Pringle 2013, PNAS: random network peristalsis organizes fluid flows across an individual.</p>
    </div>
  );
}

function Toast() {
  const t = hud.toast.value;
  return t ? <div key={t} class="bl-toast bl-card bl-paper bl-enter">{t}</div> : null;
}

const KEY_ORDER = 'QWERTYUIOPA';

function ToolTray() {
  const tool = hud.tool.value; const allowed = hud.toolsAllowed.value;
  const uses = hud.toolUses.value;
  const cfg = trayConfig.value;
  // Only the tools this dish uses (E8), in the order of their keys (Q W E R T Y U I O P A) so the hotkeys read left to right.
  const tray = ALL_TOOLS.filter((t) => allowed.includes(t)).sort((a, b) => KEY_ORDER.indexOf(TOOL_KEY_OF[a]) - KEY_ORDER.indexOf(TOOL_KEY_OF[b]));
  const verb = (t: ToolId): string => cfg.verbs[t] ?? TOOL_INFO[t].verb;
  // One info surface at a time (T5): while a tool card is open the tray's tooltips stay hidden.
  const card = tool === 'tablets' || tool === 'env' || tool === 'strain' || tool === 'dye';
  return (
    <div class={cx('bl-tray', card && 'has-card')}>
      {tool === 'tablets' && <TabletCard />}
      {tool === 'env' && <EnvCard />}
      {tool === 'strain' && <StrainCard />}
      {tool === 'dye' && <DyeCard />}
      <Toast />
      {tray.length > 0 && (
        <div class={cx('bl-tray-felt', tray.length > 6 && 'is-dense')}>
          {tray.map((t) => {
            const on = tool === t;
            return (
              <Tip up text={cfg.tips[t] ?? TOOL_INFO[t].tip}>
                <button type="button" class={cx('bl-tool', on && 'is-on')} aria-pressed={on}
                  onPointerEnter={() => sfx('tick')} onPointerDown={(e) => inkFlash(e)}
                  onClick={() => { sfx('tap'); selectTool(t); }}>
                  <span class="bl-tool-glow" />
                  <ToolDrawing tool={t} />
                  <span class="bl-tool-name">{TOOL_INFO[t].name}<span class="bl-key">{TOOL_KEY_OF[t]}</span></span>
                  {on && <span key={uses} class="bl-tool-used" />}
                </button>
              </Tip>
            );
          })}
        </div>
      )}
      {(tray.length > 0 || hud.micro.value === 'pick') && (
        <div class={cx('bl-tray-hint', (tool || hud.micro.value === 'pick') && 'is-on')}>
          {hud.micro.value === 'pick' ? <>Microscope: click a <b>tube</b> on the dish to look inside it. <span class="bl-key">Esc</span> cancels.</> : tool ? (PANEL_TOOLS.has(tool)
            ? <>Open: <b>{TOOL_INFO[tool].name}</b>, {verb(tool)} above. <span class="bl-key">Esc</span> closes it.</>
            : <>In hand: <b>{TOOL_INFO[tool].name}</b>, {verb(tool)} on the dish. <span class="bl-key">Esc</span> puts it down.</>) : 'Pick up a tool from the tray.'}
        </div>
      )}
    </div>
  );
}

/** Click flashes, the scalpel line and the cursor ring over the dish. */
function DishFx() {
  const layer = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const scope = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState<CutLine | null>(null);
  useEffect(() => onDishFx((kind, x, y, c) => {
    if (kind === 'cut') { setCut(c ?? null); return; }
    const el = layer.current; if (!el) return;
    const f = document.createElement('span');
    f.className = 'bl-dish-flash';
    f.style.left = `${x}px`; f.style.top = `${y}px`;
    el.appendChild(f);
    window.setTimeout(() => f.remove(), 520);
  }), []);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const r = ring.current; if (!r) return;
      const show = !!hud.tool.value && e.target === getCanvas();
      r.style.opacity = show ? '1' : '0';
      r.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      // Microscope armed: an objective reticle that locks on over tubes.
      const sc = scope.current; if (!sc) return;
      const picking = hud.micro.value === 'pick' && e.target === getCanvas();
      sc.style.opacity = picking ? '1' : '0';
      sc.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      sc.classList.toggle('is-tube', picking && microHover(e.clientX, e.clientY));
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, []);
  const t = hud.tool.value;
  return (
    <div class="bl-fx" ref={layer}>
      <div ref={ring} class={cx('bl-cursor', t && `is-${t}`)}><span /></div>
      <div ref={scope} class="bl-scope" aria-hidden="true">
        <svg viewBox="-24 -24 48 48"><circle r="15" /><circle r="21" class="bl-scope-outer" /><line x1="-21" y1="0" x2="-9" y2="0" /><line x1="9" y1="0" x2="21" y2="0" /><line x1="0" y1="-21" x2="0" y2="-9" /><line x1="0" y1="9" x2="0" y2="21" /></svg>
      </div>
      {cut && <svg class={cx('bl-cut', t && LINE_TOOLS.has(t) && `is-${t}`)}><line x1={cut.a.x} y1={cut.a.y} x2={cut.b.x} y2={cut.b.y} /></svg>}
    </div>
  );
}

/** Town names over the oats of a map level (Tokyo, Highways), projected every frame. */
function CityLabels() {
  const box = useRef<HTMLDivElement>(null);
  const on = hud.overlays.value.labels && hud.pillsAvailable.value.has('labels');
  const places = on ? (getLook()?.places ?? []) : [];
  useEffect(() => {
    if (!on) return;
    // Decluttered (M8 M10): places come biggest first; each label takes the first of four spots around its
    // town that clears the labels already placed, and a town with no free spot goes unlabelled until
    // the camera zooms in far enough to make room.
    let sizes: [number, number][] = [];
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return onDishFrame((look) => {
      const el = box.current; const c = getCanvas(); if (!el || !c) return;
      const kids = el.children;
      if (sizes.length !== kids.length) sizes = Array.from(kids, (k) => [(k as HTMLElement).offsetWidth, (k as HTMLElement).offsetHeight]);
      const placed: [number, number, number, number][] = [];
      const pad = 3;
      look.places.forEach((n, i) => {
        const k = kids[i] as HTMLElement | undefined; if (!k) return;
        const s = dishToScreen(look, c, { x: n.x, y: n.y });
        if (!s) { k.style.opacity = '0'; return; }
        const [w, h] = sizes[i] ?? [0, 0];
        // Offsets from the CSS spot (above right of the town): above left, below right, below left.
        const spots: [number, number][] = [[0, 0], [-w - 0.7 * rem, 0], [0, 1.55 * rem + 0.35 * rem], [-w - 0.7 * rem, 1.9 * rem]];
        let pick: [number, number] | null = null;
        for (const [dx, dy] of spots) {
          const x0 = s.x + 0.35 * rem + dx; const y0 = s.y - 1.55 * rem + dy;
          if (placed.some(([a, b, cc, d]) => x0 < cc + pad && x0 + w + pad > a && y0 < d + pad && y0 + h + pad > b)) continue;
          placed.push([x0, y0, x0 + w, y0 + h]); pick = [dx, dy]; break;
        }
        k.style.opacity = pick ? '1' : '0';
        const [dx, dy] = pick ?? [0, 0];
        k.style.transform = `translate(${s.x + dx}px, ${s.y + dy}px)`;
      });
    });
  }, [on]);
  if (!on) return null;
  return <div class="bl-labels" ref={box}>{places.map((n) => <span>{n.name}</span>)}</div>;
}

/** Effect labels pinned to the dish (T3), projected every frame, faded out when their time is up. */
function DishTags() {
  const box = useRef<HTMLDivElement>(null);
  const tags = hud.tags.value;
  useEffect(() => {
    if (!tags.length) return;
    return onDishFrame((look) => {
      const el = box.current; const c = getCanvas(); if (!el || !c) return;
      const now = performance.now();
      tags.forEach((t, i) => {
        const k = el.children[i] as HTMLElement | undefined; if (!k) return;
        const s = dishToScreen(look, c, { x: t.x, y: t.y });
        const left = (t.until - now) / 1000;
        k.style.opacity = !s || left <= 0 ? '0' : String(Math.min(1, left / 0.8));
        if (s) k.style.transform = `translate(${s.x}px, ${s.y}px)`;
      });
      if (tags.every((t) => t.until <= now)) hud.tags.value = [];
    });
  }, [tags]);
  if (!tags.length) return null;
  return <div class="bl-tags" ref={box}>{tags.map((t) => <span key={t.key}>{t.text}</span>)}</div>;
}

/** Under the microscope: what you are looking at, and the way back. */
function MicroCard() {
  const m = hud.micro.value;
  if (m !== 'on' && m !== 'enter') return null;
  const t = getLook()?.microscope.tube;
  return (
    <div class="bl-micro-card bl-card bl-paper bl-enter">
      <Label>현미경</Label>
      <p class="bl-micro-line">{t ? `A tube about ${Math.round(t.widthUm / 10) * 10} um wide under the ${t.objective.mag}x phase objective. The cytoplasm streams one way, slows, stops and turns back, about once every two minutes of sim time.` : 'Focusing.'}</p>
      <Button quiet hotkey="Esc" onClick={() => exitMicroscope()}>접시로 돌아가기</Button>
    </div>
  );
}

export function Hud() {
  const m = hud.micro.value;
  return (
    <div class={cx('bl-hud', (m === 'enter' || m === 'on' || m === 'exit') && 'is-micro', m === 'pick' && 'is-pick')}>
      <MicroCard />
      <DishFx />
      <CityLabels />
      <DishTags />
      {mode.value !== 'blob' && <GuidanceCard />}
      <LabClock />
      <TopRight />
      <ToolTray />
      <ToyDrawer />
    </div>
  );
}

/** Where a level flow's results plate appears (set resultsSlot). */
export function ResultsLayer() {
  const r = resultsSlot.value;
  return <div class={cx('bl-results-slot', r !== null && 'is-on')}>{r !== null && <div class="bl-enter">{r}</div>}</div>;
}
