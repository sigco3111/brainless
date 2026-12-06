// Loading screen with real progress (STUDIO_PIPELINE 6.5, M8 S1): our poster plate of the mold under
// the night-lab lamp, the culture spreading across it with the progress, and a notebook label with the
// stage. Stages: fonts, GPU init, sim, scene, bench assets, sim warm-up, shader compile, the first-run
// quality benchmark. Also the start-up error page; the "WebGPU not available" page is NoGpu.tsx.
//
// The drawn progress follows the real fraction every frame: it eases up to each new value, and between
// updates it creeps on slowly, never more than 3 points ahead of the real value, so a long step reads as
// work in progress rather than a frozen bar. It never moves backwards within one load.
import './loading.css';
import { useEffect, useRef } from 'preact/hooks';
import { loading } from '../app/state.ts';
import { entryGate, stageText } from '../app/shell.ts';
import { Button, Label, PaperCard, Stamp, Tape } from './kit/kit.tsx';
import { NoGpu } from './NoGpu.tsx';
import { stepShown } from './progress.ts';

export function Loading() {
  const l = loading.value;
  const root = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const pctEl = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  const active = l.visible && !l.error;
  // Release blocker: once the last shader pass starts, the card lets the bench scene show through (the
  // dish draws whatever has compiled) instead of a blank plate. Stays on until this load's card lifts.
  const peek = useRef(false);
  if (!l.visible || l.error) peek.current = false;
  else if (l.stage === 'shaders') peek.current = true;
  useEffect(() => {
    if (!active) return;
    let raf = 0; let last = performance.now();
    const tick = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const s = stepShown(shown.current, loading.peek().frac, dt);
      shown.current = s;
      const pct = Math.round(s * 100);
      fill.current?.style.setProperty('transform', `scaleX(${Math.max(0.02, s)})`);
      bar.current?.setAttribute('data-shown', s.toFixed(3));
      bar.current?.setAttribute('aria-valuenow', String(pct));
      if (pctEl.current) pctEl.current.textContent = `${pct}%`;
      root.current?.style.setProperty('--p', String(Math.max(0.04, s)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  if (l.error === 'webgpu') return <NoGpu />;
  const s = shown.current;
  return (
    <div ref={root} class={peek.current ? 'bl-ld is-peek' : 'bl-ld'} style={{ '--p': String(l.error ? 0.4 : Math.max(0.04, s)) }}>
      <div class="bl-ld-plate" />
      <div class="bl-ld-glow" />
      <PaperCard index class="bl-ld-label">
        <Tape x="40%" y="-0.7rem" angle={-2} />
        <div class="bl-ld-kicker">
          <Label>{l.error ? '연구 노트: 문제 발생' : '연구 노트'}</Label>
          {l.error && <Stamp ink angle={-6}>보류 중</Stamp>}
        </div>
        <div class="bl-ld-title">BRAINLESS</div>
        {l.error ? (
          <p class="bl-ld-err">The dish could not be set up: {l.error}. Reloading the page usually clears it; if it does not, the graphics driver may need an update.</p>
        ) : (
          <>
            <p class="bl-ld-sub">{l.title}</p>
            <div ref={bar} class="bl-ld-bar" role="progressbar" aria-valuenow={Math.round(s * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Loading" data-shown={s.toFixed(3)}>
              <div ref={fill} class="bl-ld-fill" style={{ transform: `scaleX(${Math.max(0.02, s)})` }} />
            </div>
            {entryGate.value ? (
              <div class="bl-ld-enter"><Button onClick={() => { /* the window listener opens the lab */ }}>실험실 입장</Button><span>소리 켜기</span></div>
            ) : (
              <div class="bl-ld-stage"><span>{stageText(l.stage)}</span><span ref={pctEl}>{Math.round(s * 100)}%</span></div>
            )}
          </>
        )}
      </PaperCard>
    </div>
  );
}
