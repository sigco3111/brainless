// The Blob's screens: the naming card on the first visit, a loading card while the dish is restored, and
// the panel beside the live dish (name, age in sim days, state, journal, .blob export and import). The
// run HUD (clock, tray, views) sits around it; the tray offers tweezers, pipette and projector.
import { useEffect, useRef, useState } from 'preact/hooks';
import { loading } from '../../app/state.ts';
import { Button, Label, Pencil, Stamp, Tape, cx } from '../../ui/kit/kit.tsx';
import { sfx } from '../../app/sfx.ts';
import { bl, exportAwayVideo, exportBlob, importBlob, leaveBlob, nameBlob, replayTimelapse, skipTimelapse, type BlobEvent, type BlobStatus } from './state.ts';
import type { CatchUpNote } from './catchup.ts';
import './blob.css';

const STATUS: Record<BlobStatus, { stamp: string; line: string }> = {
  active: { stamp: 'Active', line: '한천을 탐색하며 먹는 중.' },
  hungry: { stamp: 'Hungry', line: '한동안 먹을 게 없습니다. 핀셋으로 귀리를 떨어뜨리세요.' },
  drying: { stamp: 'Hungry', line: '배고프고 말라 가는 중입니다. 먹이거나 물을 주면 계속 움직입니다.' },
  dormant: { stamp: 'Dormant', line: '균핵으로 말랐습니다. 죽은 게 아니라 쉬는 중입니다. 물을 떨어뜨려 깨우세요.' },
  reviving: { stamp: 'Waking', line: '물이 닿았습니다. 껍질이 부드러워지며 움직이는 원형질체로 돌아옵니다.' },
  empty: { stamp: 'Empty', line: '한천 위에서 아무것도 움직이지 않습니다.' },
};

const EVENT_TEXT: Record<BlobEvent['kind'], string> = {
  born: '새 한천에 놓음',
  named: 'Named',
  fed: '귀리를 먹임',
  watered: 'Watered',
  lit: '한천 위의 빛',
  dormant: '휴면에 들어감',
  revived: 'Revived',
  split: '둘로 나뉨',
  fused: '다시 합쳐짐',
  sporulated: 'Sporulated',
  exported: '파일로 저장됨',
  imported: '파일에서 불러옴',
  found: '귀리를 발견함',
  finished: '귀리를 다 먹음',
  hungry: '먹이가 떨어짐',
  away: '자리를 비운 사이',
};

/** "Day 2, 05:14" from sim seconds (day 1 is the first sim day). */
export function simStamp(s: number): string {
  const d = Math.floor(s / 86400) + 1;
  const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60);
  return `Day ${d}, ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function eventLine(e: BlobEvent): string {
  const base = e.kind === 'named' && e.note ? `Named ${e.note}` : EVENT_TEXT[e.kind];
  const times = e.count && e.count > 1 ? ` (${e.count} times)` : '';
  const note = e.note && e.kind !== 'named' ? `, ${e.note}` : '';
  return `${base}${times}${note}`;
}

function NameCard() {
  const [name, setName] = useState('');
  const ok = name.trim().length > 0;
  const submit = () => { if (ok) { sfx('page'); void nameBlob(name); } };
  // Modal: focus goes to the name field as soon as the loading card is gone (autoFocus alone fired while
  // the card was still up, so the field was not focused when the player could see it).
  const field = useRef<HTMLInputElement>(null);
  const loadingUp = loading.value.visible;
  useEffect(() => { if (!loadingUp) field.current?.focus(); }, [loadingUp]);
  return (
    <div class="bl-blob-center bl-blob-modal">
      <div class="bl-blob-name bl-card bl-paper bl-index bl-enter" role="dialog" aria-modal="true" aria-labelledby="bl-blob-name-h" aria-describedby="bl-blob-name-hint">
        <Tape x="44%" y="-0.7rem" angle={-3} />
        <div class="bl-blob-head"><Label>블롭</Label><Stamp ink angle={-6}>새 배양체</Stamp></div>
        <h2 class="bl-h2" id="bl-blob-name-h">나만의 배양체</h2>
        <p class="bl-blob-body">새 한천 위의 작은 원형질체와 시작용 귀리 세 개. 이제부터 이 실험대에서 살아갑니다. 먹이고 물을 주면 돌아왔을 때도 여기 있습니다. 굶기면 균핵으로 마르지만 절대 죽지 않습니다.</p>
        <label class="bl-blob-field">
          <Label>이름</Label>
          <input ref={field} type="text" maxLength={24} value={name} placeholder="이름을 쓰세요" autoFocus
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
          <span class="bl-blob-hint" id="bl-blob-name-hint">이름을 지어 한천 위에 놓으세요. 이름이 생기면 시계가 시작됩니다.</span>
        </label>
        <div class="bl-blob-actions">
          <Button quiet onClick={() => void importBlob()}>.blob 가져오기</Button>
          <Button quiet onClick={() => leaveBlob()} hotkey="Esc">뒤로</Button>
          <Button onClick={submit} disabled={!ok}>이름 짓기</Button>
        </div>
        {bl.error.value ? <Pencil class="bl-blob-err">{bl.error.value}</Pencil> : null}
      </div>
    </div>
  );
}

function savedAgo(t: number): string {
  if (!t) return 'not saved yet this session';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 5 ? 'saved just now' : s < 90 ? `saved ${s} s ago` : `saved ${Math.round(s / 60)} min ago`;
}

function Panel() {
  const rec = bl.record.value;
  if (!rec) return null;
  const st = STATUS[bl.status.value];
  const sim = bl.simSeconds.value;
  const age = sim / 86400;
  const events = rec.events.slice(-7).reverse();
  void bl.saves.value;
  return (
    <div class="bl-blob-panel bl-card bl-paper bl-index">
      <span class="bl-tape bl-blob-tape" />
      <div class="bl-blob-head"><Label>블롭</Label><Stamp angle={-5} class={cx('bl-blob-stamp', `is-${bl.status.value}`)}>{st.stamp}</Stamp></div>
      <h3 class="bl-blob-title" data-blob-name>{rec.name}</h3>
      <div class="bl-blob-stats">
        <span><b data-blob-age>{age.toFixed(age < 10 ? 2 : 1)}</b> 시뮬레이션 일 경과</span>
        <span>{simStamp(sim)}</span>
      </div>
      <p class="bl-blob-line">{st.line}</p>
      <div class="bl-blob-journal">
        <Label>일지</Label>
        <ol>
          {events.map((e) => <li key={`${e.realMs}-${e.kind}`}><span class="bl-blob-when">{simStamp(e.simSeconds)}</span><span>{eventLine(e)}</span></li>)}
        </ol>
      </div>
      <div class="bl-blob-actions">
        {bl.canReplay.value ? <Button quiet onClick={() => void replayTimelapse()} disabled={!!bl.busy.value}>타임랩스 다시 보기</Button> : null}
        {bl.canReplay.value ? <Button quiet onClick={() => void exportAwayVideo()} disabled={!!bl.busy.value} title="타임랩스를 MP4로 저장 (브라우저가 H.264를 쓸 수 없으면 GIF)">MP4 / GIF 내보내기</Button> : null}
        <Button quiet onClick={() => void exportBlob()} disabled={!!bl.busy.value}>.blob 내보내기</Button>
        <Button quiet onClick={() => void importBlob()} disabled={!!bl.busy.value}>.blob 가져오기</Button>
      </div>
      <div class="bl-blob-foot">{bl.busy.value ? `${bl.busy.value}...` : savedAgo(bl.lastSaved.value)}</div>
    </div>
  );
}

function Loading() {
  return (
    <div class="bl-blob-center">
      <div class="bl-blob-name bl-card bl-paper bl-index bl-enter">
        <div class="bl-blob-head"><Label>블롭</Label></div>
        <p class="bl-blob-body">{bl.phase.value === 'error' ? (bl.error.value ?? '접시를 놓을 수 없었습니다.') : '배양체의 뚜껑을 여는 중...'}</p>
        {bl.phase.value === 'error' ? <div class="bl-blob-actions"><Button onClick={() => leaveBlob()}>노트로 돌아가기</Button></div> : null}
      </div>
    </div>
  );
}

const daysText = (s: number) => { const d = s / 86400; return d >= 1 ? `${d.toFixed(d < 10 ? 1 : 0)} sim days` : `${(s / 3600).toFixed(1)} sim hours`; };
const realText = (ms: number) => { const h = ms / 3600_000; return h >= 48 ? `${Math.round(h / 24)} days` : h >= 1 ? `${h.toFixed(h < 10 ? 1 : 0)} hours` : `${Math.round(ms / 60_000)} minutes`; };

/** The calm card while the time away is simulated: real progress through the sim days. */
function CatchUpCard() {
  const p = bl.catchup.value;
  const rec = bl.record.value;
  if (!rec) return null;
  if (!p) {
    // the time-lapse export drives the dish itself; only its progress shows
    return bl.busy.value ? <div class="bl-blob-center"><div class="bl-blob-name bl-blob-away bl-card bl-paper bl-index"><Label>자리를 비운 사이</Label><p class="bl-blob-body">{bl.busy.value}...</p></div></div> : null;
  }
  const frac = p.simTotal > 0 ? Math.min(1, p.simDone / p.simTotal) : 0;
  const away = Date.now() - rec.lastSeen;
  const line = p.phase === 'prepare' ? '접시를 타임랩스 카메라 아래 놓는 중...'
    : p.phase === 'return' ? '뚜껑을 여는 중...'
    : `${simStamp(rec.simSeconds + p.simDone)} on the bench`;
  return (
    <div class="bl-blob-center">
      <div class="bl-blob-name bl-blob-away bl-card bl-paper bl-index bl-enter" data-blob-catchup>
        <Tape x="40%" y="-0.7rem" angle={2} />
        <div class="bl-blob-head"><Label>자리를 비운 사이</Label><Stamp angle={-4}>{daysText(p.simTotal)}</Stamp></div>
        <h2 class="bl-h2">{rec.name} kept living</h2>
        <p class="bl-blob-body">You were gone about {realText(Math.max(0, away))}. On the bench that is {daysText(p.simTotal)}, and the culture is living through it now.</p>
        <div class="bl-blob-meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
          <span style={{ width: `${(frac * 100).toFixed(1)}%` }} />
        </div>
        <div class="bl-blob-meter-line"><span>{line}</span><span>{Math.round(frac * 100)}%</span></div>
      </div>
    </div>
  );
}

function noteText(n: CatchUpNote): string {
  const base = EVENT_TEXT[n.kind];
  return n.note ? `${base}, ${n.note}` : base;
}

/** Overlay on the time-lapse: name, day counter, the moments as small notes, skip and replay. */
function TimelapseOverlay() {
  const t = bl.timelapse.value;
  const rec = bl.record.value;
  const res = bl.away.value;
  if (!t || !rec) return null;
  const seen = (res?.notes ?? []).filter((n) => n.simSeconds <= t.simSeconds + 1);
  // one note at a time: the latest moment the playback has passed, the one before it faded behind
  const note = seen[seen.length - 1];
  const prev = seen[seen.length - 2];
  return (
    <div class={cx('bl-away', t.easing && 'is-easing')} data-blob-timelapse>
      <div class="bl-away-card bl-card bl-paper bl-index">
        <Tape x="9rem" y="-0.7rem" angle={3} />
        <div class="bl-blob-head"><Label>자리를 비운 사이</Label><Stamp angle={-4}>타임랩스</Stamp></div>
        <div class="bl-away-name">{rec.name}</div>
        <div class="bl-away-day" data-tl-day>{simStamp(t.simSeconds)}</div>
        <div class="bl-away-track"><span style={{ width: `${(t.u * 100).toFixed(1)}%` }} /></div>
        <div class="bl-away-notes">
          {prev ? <div class="bl-away-note is-prev" key={`p-${prev.simSeconds}-${prev.kind}`}><span class="bl-away-when">{simStamp(prev.simSeconds)}</span><span class="bl-away-text">{noteText(prev)}</span></div> : null}
          {note ? <div class="bl-away-note" key={`n-${note.simSeconds}-${note.kind}`}><span class="bl-away-when">{simStamp(note.simSeconds)}</span><span class="bl-away-text">{noteText(note)}</span></div>
            : <div class="bl-away-note is-empty"><span class="bl-away-text">접시를 지켜보는 중...</span></div>}
        </div>
        <div class="bl-blob-actions bl-away-actions">
          <Button quiet onClick={() => void replayTimelapse()} disabled={!!bl.busy.value}>다시 보기</Button>
          <Button quiet onClick={() => void exportAwayVideo()} disabled={!!bl.busy.value || t.easing}>{bl.busy.value ? `${bl.busy.value}...` : 'MP4 / GIF 내보내기'}</Button>
          <Button onClick={() => skipTimelapse()} disabled={t.easing || !!bl.busy.value}>건너뛰기</Button>
        </div>
      </div>
    </div>
  );
}

export function BlobLayer() {
  const p = bl.phase.value;
  if (p === 'naming') return <NameCard />;
  if (p === 'loading' || p === 'error') return <Loading />;
  if (p === 'away') return bl.timelapse.value ? <TimelapseOverlay /> : <CatchUpCard />;
  if (p === 'live') return <Panel />;
  return null;
}
