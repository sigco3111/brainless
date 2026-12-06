// Game key bindings (M8 S3) over the generic core rebinding (src/core/input). Escape is fixed: it always
// steps back (tool down, microscope out, menu page back, back to the notebook).
import { signal } from '@preact/signals';
import { KeyBindings, browserStorage, keyLabel } from '../core/input/index.ts';
import type { ToolId } from './state.ts';

export type GameAction =
  | 'tweezers' | 'pipette' | 'projector' | 'salt' | 'scalpel' | 'tablets' | 'bridge' | 'fuse' | 'env' | 'strain' | 'dye'
  | 'viewBench' | 'viewMacro' | 'microscope' | 'lightBox' | 'pause';

export const DEFAULT_KEYS: Record<GameAction, string[]> = {
  tweezers: ['q'], pipette: ['w'], projector: ['e'], salt: ['r'], scalpel: ['t'], tablets: ['y'], bridge: ['u'], fuse: ['i'], env: ['o'], strain: ['p'], dye: ['a'],
  viewBench: ['1'], viewMacro: ['2'], microscope: ['3', 'm'], lightBox: ['l'], pause: [' '],
};

/** Settings page rows, in order, with plain names. */
export const ACTION_LABELS: readonly { id: GameAction; label: string }[] = [
  { id: 'viewBench', label: '실험대 보기' }, { id: 'viewMacro', label: '매크로 보기' }, { id: 'microscope', label: '현미경' },
  { id: 'lightBox', label: '라이트 박스' }, { id: 'pause', label: '일시정지 및 재개' },
  { id: 'tweezers', label: '핀셋 (귀리)' }, { id: 'tablets', label: '먹이 정제' }, { id: 'pipette', label: '피펫 (물)' },
  { id: 'projector', label: '빛 프로젝터' }, { id: 'salt', label: 'Salt' }, { id: 'bridge', label: '쓴 다리' },
  { id: 'scalpel', label: 'Scalpel' }, { id: 'fuse', label: 'Fuse' }, { id: 'dye', label: 'Dye' },
  { id: 'env', label: '환경 조절기' }, { id: 'strain', label: '균주 선택기' },
];

export const TOOL_ACTIONS: readonly ToolId[] = ['tweezers', 'pipette', 'projector', 'salt', 'scalpel', 'tablets', 'bridge', 'fuse', 'env', 'strain', 'dye'];

/** localStorage slot for the player's bindings (only the changes from the defaults are stored). */
const BINDINGS_SLOT = ['brainless', 'keys', 'v1'].join('.');
export const keys = new KeyBindings<GameAction>(DEFAULT_KEYS, BINDINGS_SLOT, browserStorage());
/** Bumps on every rebind, so hint labels re-render. */
export const keysVersion = signal(0);
keys.onChange(() => { keysVersion.value++; });

/** The hint label of an action's primary key ('Q', 'Space'). */
export function keyHint(a: GameAction): string { void keysVersion.value; return keyLabel(keys.primary(a)); }
