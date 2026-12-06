// Beat the Mold, the pen page (D-018): a notebook map of the same towns beside the live dish (Tokyo's 36,
// or a Map Lab region's, M8).
// Click a town, then another, to lay straight track (the pen stays on the last town, so a route is a
// run of clicks); drag from town to town does the same, for touch. Click a line to lift it. Pointer
// events throughout, so mouse, pen and touch all work. Track snaps to the nearest town.
import './beat.css';
import { useRef, useState } from 'preact/hooks';
import { useEffect } from 'preact/hooks';
import { mode } from '../../app/state.ts';
import { sfx } from '../../app/sfx.ts';
import { Button, Label, Pencil, Stamp, Tape, cx } from '../../ui/kit/kit.tsx';
import { beat, addEdge, removeEdge, undo, clearAll, seal, unseal, fastForward, isConnected, canEdit, MOLD_HOURS } from './state.ts';
import { largestLinked, trackLength } from './score.ts';
import { MapBase, VIEWBOX, labelAt } from './map.tsx';
import type { BeatMap } from './context.ts';

/** Snap radius in SVG units (the nearest town within it wins; Tokyo's closest towns are 21 apart). */
const SNAP = 30;
const DRAG = 9;

function nearestTown(bm: BeatMap, x: number, y: number, r = SNAP): number | null {
  let best: number | null = null; let bd = r;
  bm.tp.forEach(([tx, ty], i) => { const d = Math.hypot(tx - x, ty - y); if (d <= bd) { bd = d; best = i; } });
  return best;
}

function PenMap() {
  const bm = beat.map.value;
  const TP = bm.tp; const HUB = bm.hub;
  const svg = useRef<SVGSVGElement>(null);
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [hoverEdge, setHoverEdge] = useState<number | null>(null);
  const down = useRef<{ town: number; x: number; y: number; id: number } | null>(null);
  const edges = beat.edges.value;
  const pending = beat.pending.value;
  const editable = canEdit();

  const toSvg = (e: PointerEvent): [number, number] | null => {
    const el = svg.current; const m = el?.getScreenCTM(); if (!el || !m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, p.y];
  };
  const edgeOf = (e: PointerEvent): number | null => {
    const t = e.target as Element | null;
    const v = t?.getAttribute?.('data-edge');
    return v === null || v === undefined ? null : Number(v);
  };

  const onDown = (e: PointerEvent) => {
    if (!editable || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const p = toSvg(e); if (!p) return;
    e.preventDefault();
    const t = nearestTown(bm, p[0], p[1]);
    if (t !== null) {
      down.current = { town: t, x: p[0], y: p[1], id: e.pointerId };
      svg.current?.setPointerCapture(e.pointerId);
      return;
    }
    const ei = edgeOf(e);
    if (ei !== null) { removeEdge(ei); setHoverEdge(null); sfx('cut'); return; }
    if (beat.pending.value !== null) { beat.pending.value = null; sfx('tick'); }
  };
  const onMove = (e: PointerEvent) => {
    const p = toSvg(e); if (!p) return;
    setCursor(p);
    setHover(editable ? nearestTown(bm, p[0], p[1]) : null);
    if (!down.current) setHoverEdge(editable && nearestTown(bm, p[0], p[1]) === null ? edgeOf(e) : null);
  };
  const onUp = (e: PointerEvent) => {
    const d = down.current; down.current = null;
    if (!d || d.id !== e.pointerId) return;
    const p = toSvg(e); if (!p) return;
    const t = nearestTown(bm, p[0], p[1]);
    const dragged = Math.hypot(p[0] - d.x, p[1] - d.y) > DRAG;
    if (dragged) {
      // Drag from town to town: one length of track; the pen rests on the town it ended on.
      if (t !== null && t !== d.town) { addEdge(d.town, t); beat.pending.value = t; sfx('drop'); }
      return;
    }
    const from = beat.pending.value;
    if (from === null) { beat.pending.value = d.town; sfx('tick'); }
    else if (from === d.town) { beat.pending.value = null; sfx('tick'); }
    else { addEdge(from, d.town); beat.pending.value = d.town; sfx('drop'); }
  };
  const onLeave = () => { setCursor(null); setHover(null); setHoverEdge(null); };

  // The rubber band: from the resting town (or the town a drag started on) to the pointer, snapped.
  const from = down.current?.town ?? pending;
  const snapTo = hover !== null && hover !== from ? TP[hover]! : cursor;
  const linked = new Set<number>(); for (const [a, b] of edges) { linked.add(a); linked.add(b); }

  return (
    <svg ref={svg} class={cx('bl-bm-map', editable && 'is-editable', hoverEdge !== null && 'is-lifting')} viewBox={VIEWBOX}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { down.current = null; }} onPointerLeave={onLeave}>
      <MapBase id="bl-bm-pen" bm={bm}>
        <g class="bl-bm-edges">
          {edges.map(([a, b], i) => (
            <g key={`${a}-${b}`} class={cx('bl-bm-edge', hoverEdge === i && 'is-hover')}>
              <line x1={TP[a]![0]} y1={TP[a]![1]} x2={TP[b]![0]} y2={TP[b]![1]} class="bl-bm-ink" />
              <line x1={TP[a]![0]} y1={TP[a]![1]} x2={TP[b]![0]} y2={TP[b]![1]} class="bl-bm-hit" data-edge={i} />
            </g>
          ))}
        </g>
        {editable && from !== null && snapTo && <line x1={TP[from]![0]} y1={TP[from]![1]} x2={snapTo[0]} y2={snapTo[1]} class="bl-bm-band" />}
        <g class="bl-bm-towns">
          {TP.map(([x, y], i) => (
            <g class={cx('bl-bm-town', linked.has(i) && 'is-linked', i === from && 'is-pen', i === hover && 'is-hover', i === HUB && 'is-hub')} data-town={i}>
              <circle cx={x} cy={y} r={i === HUB ? 10 : 6.5} class="bl-bm-dot" />
              {(i === from || i === hover) && <circle cx={x} cy={y} r={i === HUB ? 17 : 13} class="bl-bm-ring" />}
              {(() => { const L = labelAt(bm, i, x, y, i === HUB ? 14 : 11); return <text x={L.x} y={L.y} text-anchor={L.anchor} class="bl-bm-name">{bm.names[i]}</text>; })()}
            </g>
          ))}
        </g>
      </MapBase>
    </svg>
  );
}

function Readout() {
  const bm = beat.map.value;
  const edges = beat.edges.value;
  const len = trackLength(edges, bm.towns);
  const linked = largestLinked(edges, bm.towns.length);
  return (
    <div class="bl-bm-readout">
      <div><Label>추적</Label><span class="bl-bm-val">{Math.round(len * bm.kmPerUnit).toLocaleString('en-US')}<small> km</small></span></div>
      <div><Label>비용</Label><span class="bl-bm-val">{edges.length ? (len / bm.mst).toFixed(2) : '0.00'}<small> 배 (최단 트리 대비)</small></span></div>
      <div><Label>연결된 마을</Label><span class={cx('bl-bm-val', linked === bm.towns.length && 'is-done')}>{linked}<small> of {bm.towns.length}</small></span></div>
    </div>
  );
}

function MoldStatus() {
  const h = beat.moldHours.value;
  const done = beat.mold.value;
  const n = beat.map.value.towns.length;
  return (
    <div class="bl-bm-mold">
      <div class="bl-bm-mold-line">
        <span class="bl-guide-dot" />
        {done ? <>The mold finished its network at hour {Math.round(MOLD_HOURS)}, reaching {done.reached} of {n} towns. It is waiting for you.</>
          : beat.fastForwarding.value ? <>Fast forwarding the mold: hour {Math.floor(h)} of {Math.round(MOLD_HOURS)}.</>
          : <>The mold is growing its own network in the dish: hour {Math.floor(h)} of {Math.round(MOLD_HOURS)}.</>}
      </div>
      <div class="bl-bm-bar"><span style={{ transform: `scaleX(${Math.min(1, h / MOLD_HOURS)})` }} /></div>
    </div>
  );
}

function Actions() {
  const phase = beat.phase.value;
  const edges = beat.edges.value;
  const n = beat.map.value.towns.length;
  const left = n - largestLinked(edges, n);
  const ok = isConnected();
  if (phase === 'sealed') {
    return (
      <div class="bl-bm-actions">
        <Stamp angle={-6}>제출함</Stamp>
        <Button disabled={beat.fastForwarding.value} onClick={fastForward}>점균 빨리 감기</Button>
        <Button quiet onClick={unseal}>계속 그리기</Button>
      </div>
    );
  }
  return (
    <div class="bl-bm-actions">
      <Button quiet hotkey="Ctrl Z" disabled={!edges.length} onClick={undo}>실행 취소</Button>
      <Button quiet disabled={!edges.length} onClick={clearAll}>지우기</Button>
      <span class="bl-bm-gap" />
      {!ok && <Pencil class="bl-bm-left">{edges.length ? `${left} ${left === 1 ? 'town is' : 'towns are'} still cut off` : 'every town needs track'}</Pencil>}
      <Button disabled={!ok || phase !== 'drawing'} onClick={seal}>내 네트워크 제출</Button>
    </div>
  );
}

export function BeatLayer() {
  const on = mode.value === 'beat';
  // Esc lifts the pen first; Ctrl Z undoes. Capture phase, ahead of the shell's Esc-to-menu.
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && beat.pending.value !== null) { beat.pending.value = null; e.stopImmediatePropagation(); sfx('tick'); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    };
    window.addEventListener('keydown', key, { capture: true });
    return () => window.removeEventListener('keydown', key, { capture: true });
  }, [on]);
  if (!on) return null;
  const bm = beat.map.value;
  const n = bm.towns.length;
  return (
    <div class="bl-bm">
      <div class="bl-bm-page bl-card bl-paper bl-grid" data-beat-page data-beat-map={bm.key}>
        <Tape x="44%" y="-0.7rem" angle={-3} />
        <div class="bl-bm-head"><Label>점균을 이겨라</Label><span class="bl-folio">{bm.title}, {n} towns</span></div>
        <h2 class="bl-h2 bl-bm-title">Draw your {bm.network}</h2>
        <p class="bl-bm-lede">Click a town, then the next, to lay {bm.token ? 'road' : 'track'}; the pen stays on the last town. Click a line to lift it. Link all {n}, cheaply, with short trips and some spare routes.{bm.token ? ' 빗금 친 곳은 바다, 호수, 고지대 또는 지역 밖입니다. 점균은 그곳을 피합니다.' : ''}</p>
        <PenMap />
        <Readout />
        <MoldStatus />
        <Actions />
      </div>
    </div>
  );
}
