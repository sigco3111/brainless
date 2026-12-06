// UI and tool feedback entry point. Every click, hover and tool use calls sfx(); the audio core
// (src/audio) plays the recorded one-shot when it exists, else a quiet procedural tick, on the sfx bus.
// This module also follows the app mode with the score: the menu theme or a lab loop on the music
// bus, and the layered night-lab ambience (ART_AUDIO 5) on the ambience bus.
import { effect } from '@preact/signals';
import { audioContext, createVoPlayer, installAudio, onAudioState, playOneShot, preload, setAmbience, setMusic, stinger, uiSound, type UiSfx } from '../audio/index.ts';
import { OrganismVoice, type OrganismState } from '../audio/organism.ts';
import { guidance, hud, mode, type Mode } from './state.ts';

export type Sfx = UiSfx;

installAudio();

// ---------- event sounds (M8 S6): recorded one-shots that nothing played before ----------

/** A fresh dish is on the bench: the petri lid lifts and sets. Also resets the discovery log. */
export function petriLid(): void {
  seenPhases.clear();
  playOneShot('petri-lid', { gainDb: -3 });
}

/** A maze wall or agar block snapped into place (the maze level's tool hook). */
export function mazeWall(): void { if (!playOneShot('maze-wall')) uiSound('drop'); }

/** Time-lapse capture starts or the file is ready. */
export function timelapseCue(): void { if (!playOneShot('timelapse')) uiSound('tap'); }

/** Discoveries: the culture reaches a new phase for the first time on this dish. */
const seenPhases = new Set<string>();
const DISCOVERY: Record<string, 'chime' | 'stinger'> = { '먹이 연결 중': 'chime', NETWORK: 'stinger', SCLEROTIUM: 'chime', REVIVING: 'chime' };
function discovery(kind: 'chime' | 'stinger'): void {
  if (kind === 'stinger') { if (!stinger('stinger-discovery')) playOneShot('discovery-chime'); }
  else playOneShot('discovery-chime', { gainDb: -2 });
}

const RUN: ReadonlySet<Mode> = new Set(['experiment', 'sandbox', 'beat', 'mapgrow', 'blob']);
let lastPencil = 0;
let lastGuide = '';

if (typeof window !== 'undefined') {
  // Phase discoveries, from the sandbox phase reader (it runs on every dish).
  effect(() => {
    const g = hud.autoGuidance.value;
    if (!g || !RUN.has(mode.peek())) return;
    const k = DISCOVERY[g.phase];
    if (k && !seenPhases.has(g.phase)) { seenPhases.add(g.phase); discovery(k); }
    else seenPhases.add(g.phase);
  });
  // A new phase in the guidance card is written in pencil. Only the phase: since the status line follows the
  // oats live its text changes every few seconds, and a scribble on each change was heard by the blind
  // critic (r02) as a harsh chatter with no visible cause.
  effect(() => {
    const g = guidance.value;
    const key = g ? g.phase : '';
    if (!key || key === lastGuide) return;
    const first = lastGuide === '';
    lastGuide = key;
    const now = performance.now();
    if (first || !RUN.has(mode.peek()) || now - lastPencil < 20000) return;
    lastPencil = now;
    playOneShot('pencil-scribble', { gainDb: -12 });
  });
  // Saving a picture (poster plate, results image) sounds a camera shutter. Every save in the game
  // goes through a temporary <a download> in the page, so one listener covers them all.
  document.addEventListener('click', (e) => {
    const a = e.target instanceof HTMLAnchorElement ? e.target : null;
    if (a?.download && /\.(png|jpe?g|webp)$/i.test(a.download)) playOneShot('shutter');
  }, { capture: true });
}

// ---------- organism sonification (M8 S7) ----------
const organism = new OrganismVoice();
/** The shell feeds the living dish's state a few times a second (null: no dish, or silent). */
export function organismSense(s: OrganismState | null): void { organism.update(s); }
export const organismStats = (): Readonly<OrganismVoice['stats']> => organism.stats;

// ---------- menu voice memo (M8 S6): first visit or welcome back, once per session at most ----------
const VISITED_KEY = 'brainless.visited.v1';
const SESSION_KEY = 'brainless.menuvo';
let menuVoDone = false;
function storageGet(s: () => Storage, k: string): string | null { try { return s().getItem(k); } catch { return null; } }
function storageSet(s: () => Storage, k: string, v: string): void { try { s().setItem(k, v); } catch { /* blocked */ } }
let menuVoTimer = 0;
function maybeMenuVo(): void {
  if (menuVoDone || mode.peek() !== 'menu' || !audioContext()) return;
  if (storageGet(() => sessionStorage, SESSION_KEY)) { menuVoDone = true; return; }
  window.clearTimeout(menuVoTimer);
  // Let the menu settle and the theme fade in first.
  menuVoTimer = window.setTimeout(() => {
    if (menuVoDone || mode.peek() !== 'menu') return;
    menuVoDone = true;
    storageSet(() => sessionStorage, SESSION_KEY, '1');
    const returning = !!storageGet(() => localStorage, VISITED_KEY);
    storageSet(() => localStorage, VISITED_KEY, String(Date.now()));
    const p = createVoPlayer(returning ? 'MENU-RETURN' : 'MENU-WELCOME');
    menuVo = p;
    // The player loads first ('ready'), then plays once (music and ambience duck under it).
    let off: (() => void) | null = null;
    const done = (): void => { queueMicrotask(() => { off?.(); off = null; }); p.dispose(); if (menuVo === p) menuVo = null; };
    off = effect(() => {
      const st = p.state.value;
      if (st === 'ready') { p.play(); menuVoPlays++; menuVoId = p.id; }
      else if (st === 'ended' || st === 'missing') done();
    });
    stopMenuVo = done;
  }, 1800);
}
let menuVo: ReturnType<typeof createVoPlayer> | null = null;
let stopMenuVo: (() => void) | null = null;
let menuVoPlays = 0; let menuVoId: string | null = null;
/** Which memo played this session, and how often (QA). */
export const menuVoState = (): { done: boolean; id: string | null; plays: number; state: string | null } => ({ done: menuVoDone, id: menuVoId, plays: menuVoPlays, state: menuVo?.state.peek() ?? null });
if (typeof window !== 'undefined') {
  // Leaving the menu ends the memo (it is a welcome, not something to resume later).
  effect(() => { const m = mode.value; if (m === 'menu') maybeMenuVo(); else if (menuVo) { stopMenuVo?.(); stopMenuVo = null; } });
  onAudioState((running) => { if (running) maybeMenuVo(); });
}

export function sfx(kind: Sfx): void {
  uiSound(kind);
}

/** A recorded one-shot by manifest id (tool and event sounds); the procedural cue until it is decoded. */
export function shot(id: string, fallback: Sfx): void {
  if (!playOneShot(id)) sfx(fallback);
}

/** Results stinger for a reaction, with the stamp and medal chime when a medal was earned. */
export function resultsCue(reaction: 'matched' | 'beat' | 'missed', medal: boolean): void {
  stinger(`stinger-${reaction}`);
  if (medal) {
    playOneShot('stamp');
    setTimeout(() => { playOneShot('medal-chime'); }, 450);
  }
}

// ---------- score: music and ambience follow the mode ----------

type Scene = 'menu' | 'lab' | null;
const sceneOf = (m: Mode): Scene => (m === 'boot' ? null : m === 'menu' ? 'menu' : 'lab');
/** Ambience stems and their trims in dB: room tone always, rain under it, rare events further down. */
// The distant-building stem is left out (a listening check heard loud metallic clangs). The rain was
// re-recorded for 1.0.1: the first take sounded like rattling static, and any rain take normalized to the
// beds' -20 LUFS showed a sizzle, so the new file sits at -26 LUFS and plays untrimmed (about 6 dB under
// the room tone); the listening check rates it calm, nothing harsh.
const MENU_AMB = ['room-tone', 'rain'] as const;
const LAB_AMB = ['room-tone', 'rain', 'incubator'] as const;
const LAB_AMB_DB = [0, 0, -9] as const;
const WARM = [
  'stinger-matched', 'stinger-beat', 'stinger-missed', 'stinger-discovery', 'medal-chime', 'stamp', 'discovery-chime',
  'ui-hover', 'ui-click', 'toggle', 'slider-tick', 'card-open', 'card-close', 'page-turn',
  'tweezers-oat', 'pipette-drip', 'salt-sprinkle', 'scalpel-slice', 'lightbox-click',
  'petri-lid', 'maze-wall', 'pencil-scribble', 'shutter', 'timelapse',
];

let playing: Scene | 'none' = 'none';
let labTurn = 0;

function applyScene(): void {
  if (!audioContext()) return; // locked or suspended: try again when the context runs
  const s = sceneOf(mode.peek());
  if (s === playing) return;
  playing = s;
  if (s === null) { void setMusic(null); void setAmbience([]); return; }
  if (s === 'menu') {
    void setMusic('menu-theme', 3);
    void setAmbience(MENU_AMB, 3, [0, 0]);
  } else {
    void setMusic(labTurn++ % 2 === 0 ? 'lab-loop-a' : 'lab-loop-b', 3);
    void setAmbience(LAB_AMB, 3, LAB_AMB_DB);
  }
  preload(WARM);
}

if (typeof window !== 'undefined') {
  effect(() => { void mode.value; applyScene(); });
  onAudioState((running) => { if (running) applyScene(); });
}
