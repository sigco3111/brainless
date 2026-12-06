// "Record time-lapse" control (PLAN M7 task 5): a quiet button that opens a notebook card to pick the
// format (MP4 or GIF), the video length and how many sim hours it covers, then shows the recording and
// encoding progress and saves the file. Used in the Sandbox HUD and the Map Lab panel.
import './timelapse.css';
import { useEffect, useState } from 'preact/hooks';
import { Button, Chip, Label, Tip, cx } from '../kit/kit.tsx';
import { sfx } from '../../app/sfx.ts';
import { showToast } from '../../app/shell.ts';
import { cancelTimelapse, canRecordMp4, downloadUrl, recordTimelapse, timelapse, type TimelapseFormat } from '../../app/timelapse.ts';

const LENGTHS = [10, 20, 30] as const;
const HOURS = [6, 12, 24] as const;

function mb(bytes: number): string { return bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`; }

export function TimelapseControl(p: { label: string; slug: string; class?: string }) {
  const st = timelapse.value;
  const busy = st.phase === 'capture' || st.phase === 'encode';
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<TimelapseFormat>('mp4');
  const [seconds, setSeconds] = useState<number>(10);
  const [hours, setHours] = useState<number>(12);
  const [mp4, setMp4] = useState<boolean | null>(null);
  useEffect(() => {
    if (!open || mp4 !== null) return;
    void canRecordMp4().then((ok) => { setMp4(ok); if (!ok) setFormat('gif'); });
  }, [open, mp4]);
  const show = open || busy;

  const start = () => {
    sfx('page');
    void recordTimelapse({ simHours: hours, seconds, format, label: p.label, slug: p.slug }).catch((e: unknown) => {
      showToast(`The time-lapse stopped: ${e instanceof Error ? e.message : String(e)}`);
    });
  };

  return (
    <div class={cx('bl-tl', p.class)}>
      {!show && (
        <Tip text="이 접시의 앞으로 몇 시간(시뮬레이션)을 짧은 영상으로 압축해 간직하세요.">
          <div class="bl-tl-open bl-card bl-paper"><Button quiet onClick={() => setOpen(true)}>타임랩스</Button></div>
        </Tip>
      )}
      {show && (
        <div class="bl-tl-card bl-card bl-paper bl-enter" data-phase={st.phase}>
          <div class="bl-tl-head">
            <Label>타임랩스 녹화</Label>
            {!busy && <button type="button" class="bl-tl-x" aria-label="닫기" onPointerEnter={() => sfx('tick')} onClick={() => { sfx('tap'); setOpen(false); }}>x</button>}
          </div>
          {!busy && (
            <>
              <div class="bl-tl-row">
                <span class="bl-tl-k">형식</span>
                <div class="bl-chips">
                  <Tip text={mp4 === false ? '이 브라우저는 H.264 영상(WebCodecs)을 인코딩할 수 없어 타임랩스를 GIF로 저장합니다.' : 'H.264 영상, 초당 30프레임, 최대 1920 x 1080. 어디서나 재생됩니다.'}>
                    <Chip on={format === 'mp4'} disabled={mp4 === false} onClick={() => setFormat('mp4')}>MP4</Chip>
                  </Tip>
                  <Tip text="움직이는 GIF, 초당 15프레임, 너비 약 640픽셀. 파일은 크지만 어디에나 올릴 수 있습니다.">
                    <Chip on={format === 'gif'} onClick={() => setFormat('gif')}>GIF</Chip>
                  </Tip>
                </div>
              </div>
              <div class="bl-tl-row">
                <span class="bl-tl-k">길이</span>
                <div class="bl-chips">{LENGTHS.map((s) => <Chip on={seconds === s} onClick={() => setSeconds(s)}>{s} s</Chip>)}</div>
              </div>
              <div class="bl-tl-row">
                <span class="bl-tl-k">범위</span>
                <div class="bl-chips">{HOURS.map((h) => <Chip on={hours === h} onClick={() => setHours(h)}>{h} h</Chip>)}</div>
              </div>
              <p class="bl-tl-note">The next {hours} sim hours of this dish, squeezed into {seconds} seconds. The dish runs on its own while it records.{mp4 === false ? ' 이 브라우저에서는 MP4를 쓸 수 없어 GIF로 저장됩니다.' : ''}</p>
              {st.phase === 'done' && (
                <div class="bl-tl-done">
                  <span>저장됨 <b>{st.name}</b> ({mb(st.bytes)}).{st.note ? ` ${st.note}` : ''}</span>
                  <Button quiet onClick={() => downloadUrl(st.url, st.name)}>다시 저장</Button>
                </div>
              )}
              {st.phase === 'error' && <p class="bl-tl-err">{st.message}</p>}
              <div class="bl-tl-row is-end"><Button onClick={start}>타임랩스 녹화</Button></div>
            </>
          )}
          {busy && (
            <>
              <div class="bl-tl-status">
                {st.phase === 'capture'
                  ? <>Recording {st.format.toUpperCase()}: frame {st.frame} of {st.frames}, sim hour {Math.floor(st.hour)}</>
                  : <>Writing the {st.phase === 'encode' ? st.format.toUpperCase() : ''} file{st.phase === 'encode' && st.frac > 0 ? `: ${Math.round(st.frac * 100)}%` : ''}</>}
              </div>
              <div class="bl-tl-bar"><span style={{ width: `${Math.round((st.frac ?? 0) * 100)}%` }} class={cx(st.phase === 'encode' && st.frac === 0 && 'is-wait')} /></div>
              <div class="bl-tl-row is-end"><Button quiet onClick={() => cancelTimelapse()}>취소</Button></div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
