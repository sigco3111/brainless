// Results panel stub (M3, S4): a notebook card over the Macro view comparing your network with
// the paper's numbers on three horizontal axes (layout after docs/ANTIGRAVITY_COMPARISON.md,
// "Worth adopting" item 1, and ART_BIBLE SF8: single-weight ink, no drop shadows).
//   TL (cost), MD (transport), FT (fault tolerance), each with the published Physarum band
//   (mean +/- SD) shaded, a diamond for the real rail and a dot for your run.
// Values: docs/SCIENCE_NOTES.md (Tero et al. 2010): rail 1.8 / 0.85 / 0.96; Physarum
// TL 1.75 +/- 0.30, MD 0.85 +/- 0.04, FT 0.86 +/- 0.04. The rail marker uses the paper's values, not
// the stored OSM rail graph (TL 2.97: it keeps every private line); a footnote says so.
// In the look build the run values come from the Tokyo scenario's live D3 measurement (the same
// extraction and metrics the detector uses), refreshed after every consolidation.
import '@fontsource/literata/latin-400.css';
import '@fontsource/literata/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';

const PAPER = '#F3EEDF';
const INK = '#1F2A44';
const ACCENT = '#3FA7A0';
const SVG_NS = 'http://www.w3.org/2000/svg';

export interface RunMetrics {
  tl: number;
  md: number;
  ft: number;
  alpha: number;
  /** Towns with a tube / all towns. */
  foodPresent: number;
  foodCount: number;
  /** Fraction of town pairs joined through the network. */
  reachablePairs: number;
  connected: boolean;
}

interface AxisSpec {
  key: 'tl' | 'md' | 'ft';
  label: string;
  note: string;
  min: number;
  max: number;
  ticks: number[];
  band: [number, number];
  rail: number;
}

const AXES: AxisSpec[] = [
  { key: 'tl', label: 'TL', note: 'total length / MST (cost, lower is cheaper)', min: 1, max: 3, ticks: [1, 1.5, 2, 2.5, 3], band: [1.45, 2.05], rail: 1.8 },
  { key: 'md', label: 'MD', note: 'mean path / MST (transport, lower is faster)', min: 0.6, max: 1.1, ticks: [0.6, 0.7, 0.8, 0.9, 1, 1.1], band: [0.81, 0.89], rail: 0.85 },
  { key: 'ft', label: 'FT', note: 'fault tolerance (higher survives more cuts)', min: 0.5, max: 1, ticks: [0.5, 0.6, 0.7, 0.8, 0.9, 1], band: [0.82, 0.9], rail: 0.96 },
];

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

const fmt = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : 'n/a');

export class ResultsPanel {
  readonly root: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  private readonly dots: { g: SVGGElement; spec: AxisSpec; x0: number; x1: number; y: number; val: SVGTextElement }[] = [];
  private readonly stats: HTMLDivElement;

  constructor(parent: HTMLElement, citation: string) {
    const r = document.createElement('div');
    r.className = 'bl-results';
    r.innerHTML = `
      <style>
        .bl-results { position: fixed; top: 4.5vh; right: 2.6vw; width: 600px; box-sizing: border-box; padding: 26px 30px 22px;
          background-color: ${PAPER}; color: ${INK}; font-family: 'Literata', Georgia, serif; z-index: 5; pointer-events: none;
          background-image: linear-gradient(rgba(31,42,68,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(31,42,68,0.06) 1px, transparent 1px);
          background-size: 20px 20px; border: 1px solid rgba(31,42,68,0.35); }
        .bl-results h2 { margin: 0 0 2px; font-weight: 600; font-size: 22px; line-height: 1.25; }
        .bl-results .sub { font: 400 13px/1.4 'IBM Plex Mono', monospace; opacity: 0.8; margin-bottom: 8px; }
        .bl-results svg { display: block; width: 100%; height: auto; overflow: visible; }
        .bl-results .stats { display: flex; gap: 12px; margin: 10px 0 14px; }
        .bl-results .card { flex: 1; border: 1px solid ${INK}; padding: 6px 10px 7px; background: ${PAPER}; }
        .bl-results .card .k { font: 400 11px/1.3 'IBM Plex Mono', monospace; letter-spacing: 0.06em; text-transform: uppercase; opacity: 0.75; }
        .bl-results .card .v { font: 500 20px/1.3 'IBM Plex Mono', monospace; }
        .bl-results .cite { font: 400 12.5px/1.45 'Literata', Georgia, serif; border-top: 1px solid rgba(31,42,68,0.5); padding-top: 9px; }
        .bl-results .cite b { font-weight: 600; }
        .bl-results .ref { font: 400 12px/1.5 'IBM Plex Mono', monospace; margin: 0 0 10px; }
        .bl-results .ref td { padding: 0 14px 0 0; }
        .bl-results .ref td:first-child { opacity: 0.75; }
        .bl-results .foot { font: 400 11.5px/1.45 'Literata', Georgia, serif; opacity: 0.85; margin: 0 0 10px; }
      </style>
      <h2>그림 2. 철도와 비교한 내 네트워크</h2>
      <div class="sub">Kanto, 36 towns. Band: Physarum, mean &#177; SD (paper).</div>`;
    this.svg = el('svg', { viewBox: '0 0 540 300', role: 'img', 'aria-label': 'TL, MD and FT axes' });
    r.appendChild(this.svg);
    this.stats = document.createElement('div');
    this.stats.className = 'stats';
    r.appendChild(this.stats);
    // Reference values (docs/SCIENCE_NOTES.md, Tero et al. 2010 Fig. 3 and Fig. 2D).
    const ref = document.createElement('table');
    ref.className = 'ref';
    ref.innerHTML = `
      <tr><td></td><td>TL</td><td>MD</td><td>FT</td></tr>
      <tr><td>간토 철도*</td><td>1.80</td><td>0.85</td><td>0.96</td></tr>
      <tr><td>Physarum</td><td>1.75 &#177; 0.30</td><td>0.85 &#177; 0.04</td><td>0.86 &#177; 0.04</td></tr>`;
    r.appendChild(ref);
    const foot = document.createElement('div');
    foot.className = 'foot';
    foot.textContent = '* Rail marker: the values the paper reports for its sparser rail drawing. The OSM rail overlay on the dish keeps every private line, so it would score TL 2.97 (MD 0.86, FT 0.96).';
    r.appendChild(foot);
    const cite = document.createElement('div');
    cite.className = 'cite';
    cite.innerHTML = `<b>출처.</b> ${citation.replace(/&/g, '&amp;').replace(/</g, '&lt;')}`;
    r.appendChild(cite);
    parent.appendChild(r);
    this.root = r;
    this.drawAxes();
    this.update(null);
  }

  private drawAxes(): void {
    const s = this.svg;
    const x0 = 64; const x1 = 520; const rowH = 80; const top = 34;
    AXES.forEach((a, i) => {
      const y = top + i * rowH;
      const X = (v: number) => x0 + ((v - a.min) / (a.max - a.min)) * (x1 - x0);
      el('text', { x: 0, y: y + 6, 'font-family': 'IBM Plex Mono, monospace', 'font-size': 20, 'font-weight': 500, fill: INK }, s).textContent = a.label;
      el('text', { x: x0, y: y - 18, 'font-family': 'Literata, Georgia, serif', 'font-size': 13, fill: INK, opacity: 0.85 }, s).textContent = a.note;
      el('rect', { x: X(a.band[0]), y: y - 9, width: X(a.band[1]) - X(a.band[0]), height: 18, fill: INK, 'fill-opacity': 0.13 }, s);
      el('line', { x1: x0, y1: y, x2: x1, y2: y, stroke: INK, 'stroke-width': 1.25 }, s);
      for (const t of a.ticks) {
        el('line', { x1: X(t), y1: y, x2: X(t), y2: y + 5, stroke: INK, 'stroke-width': 1 }, s);
        el('text', { x: X(t), y: y + 20, 'text-anchor': 'middle', 'font-family': 'IBM Plex Mono, monospace', 'font-size': 11.5, fill: INK, opacity: 0.8 }, s).textContent = String(t);
      }
      // Rail: diamond.
      const rx = X(a.rail);
      el('path', { d: `M ${rx} ${y - 8} L ${rx + 7} ${y} L ${rx} ${y + 8} L ${rx - 7} ${y} Z`, fill: PAPER, stroke: INK, 'stroke-width': 1.6 }, s);
      const g = el('g', {}, s);
      const val = el('text', { x: x1 + 4, y: y - 10, 'text-anchor': 'end', 'font-family': 'IBM Plex Mono, monospace', 'font-size': 12, fill: INK }, s);
      this.dots.push({ g, spec: a, x0, x1, y, val });
    });
    // Legend.
    const ly = top + 3 * rowH - 12;
    el('path', { d: `M 70 ${ly - 7} L 77 ${ly} L 70 ${ly + 7} L 63 ${ly} Z`, fill: PAPER, stroke: INK, 'stroke-width': 1.6 }, s);
    el('text', { x: 86, y: ly + 4, 'font-family': 'IBM Plex Mono, monospace', 'font-size': 12, fill: INK }, s).textContent = '간토 철도 (논문)';
    el('circle', { cx: 252, cy: ly, r: 6.5, fill: ACCENT, stroke: INK, 'stroke-width': 1.2 }, s);
    el('text', { x: 264, y: ly + 4, 'font-family': 'IBM Plex Mono, monospace', 'font-size': 12, fill: INK }, s).textContent = 'your mold';
    el('rect', { x: 368, y: ly - 7, width: 22, height: 14, fill: INK, 'fill-opacity': 0.13 }, s);
    el('text', { x: 398, y: ly + 4, 'font-family': 'IBM Plex Mono, monospace', 'font-size': 12, fill: INK }, s).textContent = '점균 범위';
  }

  /** Redraws the run dots and the stat cards; null = no extraction yet. */
  update(metrics: RunMetrics | null): void {
    // The axes are only meaningful once every town is joined; until then they read n/a and
    // the cards show progress.
    const m = metrics && metrics.connected ? metrics : null;
    const p = metrics && metrics.foodPresent >= 1 ? metrics : null;
    for (const d of this.dots) {
      d.g.replaceChildren();
      const v = m ? m[d.spec.key] : NaN;
      if (!Number.isFinite(v)) { d.val.textContent = 'you: n/a'; continue; }
      const clamped = Math.min(d.spec.max, Math.max(d.spec.min, v));
      const x = d.x0 + ((clamped - d.spec.min) / (d.spec.max - d.spec.min)) * (d.x1 - d.x0);
      // Off-scale values sit at the axis end as an open dot.
      el('circle', { cx: x, cy: d.y, r: 6.5, fill: clamped === v ? ACCENT : PAPER, stroke: INK, 'stroke-width': 1.2 }, d.g);
      d.val.textContent = `you: ${fmt(v)}`;
    }
    const linked = p ? `${p.foodPresent} of ${p.foodCount}` : 'n/a';
    const pairs = p ? `${Math.round(p.reachablePairs * 100)}%` : 'n/a';
    const alpha = m ? fmt(m.alpha) : 'n/a';
    this.stats.innerHTML = [
      ['towns reached', linked], ['pairs joined', pairs], ['alpha (FT/TL)', alpha],
    ].map(([k, v]) => `<div class="card"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
  }

  setVisible(on: boolean): void { this.root.style.display = on ? '' : 'none'; }
}
