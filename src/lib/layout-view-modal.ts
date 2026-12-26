// A transform held by the keyboard: press G, R or S and the selection follows the pointer until it
// is confirmed or cancelled, as 3D tools have it. Pure: what is held, what the pointer says and what
// was typed in, how far the selection has gone out. No three.js and no DOM, so every rule here is
// tested without a view.
//
// Axes are the layout's own: x is left and right, z is forward and back, y is up.

export type LayoutModalKind = 'move' | 'turn' | 'size';
export type LayoutModalAxis = 'x' | 'y' | 'z';

export interface LayoutModalState {
  kind: LayoutModalKind;
  /** The one axis a move is held to, or null for the ground; or the one side of a shape that is sized, or null for the whole. A turn is always about the vertical. */
  axis: LayoutModalAxis | null;
  /** A number being typed, as typed: '', '-', '1.', '-2.5'. It replaces what the pointer says. */
  typed: string;
  /** What is held. The camera is moved and turned, never sized. */
  target: 'subjects' | 'camera';
  /** Everything held is a shape, which alone can be sized by one side. */
  shapes?: boolean;
  /** Something held cannot be sized at all: a crowd. */
  unsized?: boolean;
}

/** What the view says of the pointer, at the start of the hold or now. */
export interface LayoutModalSample {
  /** Where the pointer's ray meets the level plane at the held thing's height, or null where it misses. */
  ground: { x: number; z: number } | null;
  /** The height at which the ray meets the upright plane through the held thing, facing the view. */
  height: number | null;
  /** The pointer on the view, in CSS pixels from its top left corner. */
  screen: { x: number; y: number };
}

export interface LayoutModalPointer {
  start: LayoutModalSample;
  now: LayoutModalSample;
  /** The held thing on the view, in CSS pixels: what a turn goes round and a size is measured from. */
  pivot: { x: number; y: number };
  /** Ctrl or Cmd is down: whole steps. */
  snap: boolean;
  /** Shift is down with it: a tenth of a step. */
  fine: boolean;
}

/** How far the hold has taken the selection: metres, radians, and a size as a ratio of what it was. */
export interface LayoutModalDelta {
  dx: number;
  dy: number;
  dz: number;
  /** Counter-clockwise seen from above, as a heading is. */
  dRotationY: number;
  scale: number;
  /** Set where `scale` is of one side of a shape and not of the whole. */
  sizeAxis?: LayoutModalAxis;
}

export const NO_MODAL_DELTA: LayoutModalDelta = { dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 1 };

const DEG = Math.PI / 180;
/** A step of each kind with Ctrl held, and its tenth with Shift as well. */
const STEP = { move: 1, turn: 5 * DEG, size: 0.1 } as const;
/** What a free hold is rounded to, so a layout holds no float noise: a centimetre, a tenth of a degree, a hundredth. */
const GRAIN = { move: 0.01, turn: 0.1 * DEG, size: 0.01 } as const;
/** Closer to the pivot than this the pointer's distance is not a measure of anything. */
const MIN_REACH_PX = 8;
const MOST_TYPED = 9;

const toStep = (value: number, step: number): number => Math.round(value / step) * step;

/** The number that was typed, or null while there is none yet ('', '-', '.'). */
export function typedNumber(typed: string): number | null {
  if (!/\d/.test(typed)) return null;
  const value = Number(typed);
  return Number.isFinite(value) ? value : null;
}

function grainOf(state: LayoutModalState, pointer: LayoutModalPointer): number {
  if (!pointer.snap) return GRAIN[state.kind];
  return pointer.fine ? STEP[state.kind] / 10 : STEP[state.kind];
}

/** Where a hold has taken the selection, from what was typed or else from the pointer. */
export function modalDelta(state: LayoutModalState, pointer: LayoutModalPointer): LayoutModalDelta {
  const typed = typedNumber(state.typed);
  const grain = grainOf(state, pointer);
  if (state.kind === 'move') {
    // A number with no axis named goes left and right, the first axis, as it does elsewhere.
    if (typed !== null) {
      const axis = state.axis ?? 'x';
      return { ...NO_MODAL_DELTA, dx: axis === 'x' ? typed : 0, dy: axis === 'y' ? typed : 0, dz: axis === 'z' ? typed : 0 };
    }
    if (state.axis === 'y') {
      const { height: from } = pointer.start;
      const { height: to } = pointer.now;
      return from === null || to === null ? NO_MODAL_DELTA : { ...NO_MODAL_DELTA, dy: toStep(to - from, grain) };
    }
    const from = pointer.start.ground;
    const to = pointer.now.ground;
    if (!from || !to) return NO_MODAL_DELTA;
    return {
      ...NO_MODAL_DELTA,
      dx: state.axis === 'z' ? 0 : toStep(to.x - from.x, grain),
      dz: state.axis === 'x' ? 0 : toStep(to.z - from.z, grain),
    };
  }
  if (state.kind === 'turn') {
    if (typed !== null) return { ...NO_MODAL_DELTA, dRotationY: typed * DEG };
    const angle = (at: { x: number; y: number }): number => Math.atan2(at.y - pointer.pivot.y, at.x - pointer.pivot.x);
    // The page's y runs down, so a growing angle is clockwise on screen: seen from above, as the
    // view always is, that is a heading going down.
    let turned = angle(pointer.start.screen) - angle(pointer.now.screen);
    while (turned > Math.PI) turned -= 2 * Math.PI;
    while (turned <= -Math.PI) turned += 2 * Math.PI;
    return { ...NO_MODAL_DELTA, dRotationY: toStep(turned, grain) };
  }
  const side = state.axis ? { sizeAxis: state.axis } : {};
  if (typed !== null) return { ...NO_MODAL_DELTA, scale: typed > 0 ? typed : 1, ...side };
  const reach = (at: { x: number; y: number }): number => Math.max(MIN_REACH_PX, Math.hypot(at.x - pointer.pivot.x, at.y - pointer.pivot.y));
  return { ...NO_MODAL_DELTA, scale: Math.max(grain, toStep(reach(pointer.now.screen) / reach(pointer.start.screen), grain)), ...side };
}

export type LayoutModalKeyResult =
  /** The key changed what is held, or was swallowed: nothing else may act on it. */
  | { kind: 'state'; state: LayoutModalState }
  | { kind: 'confirm' }
  | { kind: 'cancel' }
  /** Not the hold's key: a modifier on its own, or a chord that is the browser's. */
  | null;

export interface LayoutModalKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** The key is being held down and this is one of its repeats. */
  repeat?: boolean;
}

/** The chords the studio claims at rest: under a hold they do nothing, and do not reach the browser's own save or bookmark either. */
const STUDIO_CHORDS = ['z', 'y', 'd', 's', 'i'];

/** What a key does while something is held. Every plain key is the hold's, so none removes or plays anything under it. */
export function modalKey(state: LayoutModalState, key: LayoutModalKey): LayoutModalKeyResult {
  if (['Shift', 'Control', 'Meta', 'Alt', 'CapsLock'].includes(key.key)) return null;
  if (key.altKey) return null;
  const keep: LayoutModalKeyResult = { kind: 'state', state };
  if (key.ctrlKey || key.metaKey) {
    // Ctrl or Cmd is held for whole steps: Enter and Esc end the hold with it down as without.
    if (key.key === 'Enter') return { kind: 'confirm' };
    if (key.key === 'Escape') return { kind: 'cancel' };
    return STUDIO_CHORDS.includes(key.key.toLowerCase()) ? keep : null;
  }
  const next = (patch: Partial<LayoutModalState>): LayoutModalKeyResult => ({ kind: 'state', state: { ...state, ...patch } });
  switch (key.key) {
    case 'Enter':
    case ' ':
      return { kind: 'confirm' };
    case 'Escape':
      return { kind: 'cancel' };
    case 'Backspace':
      return next({ typed: state.typed.slice(0, -1) });
    case '-':
      // Anywhere in the number: it turns the sign, as a slip of the hand should not start over.
      return next({ typed: state.typed.startsWith('-') ? state.typed.slice(1) : `-${state.typed}` });
    case '.':
    // A number pad's decimal key types a comma on many keyboards.
    case ',':
      return state.typed.includes('.') || state.typed.length >= MOST_TYPED ? keep : next({ typed: `${state.typed}.` });
  }
  if (/^[0-9]$/.test(key.key)) return state.typed.length >= MOST_TYPED ? keep : next({ typed: state.typed + key.key });
  const letter = key.key.toLowerCase();
  // A letter held down is one press: its repeats would flip an axis on and off.
  if (key.repeat && /^[a-z]$/.test(letter)) return keep;
  if (letter === 'x' || letter === 'y' || letter === 'z') {
    // A turn is about the vertical, and only a shape has sides to size one of.
    if (state.kind === 'turn' || (state.kind === 'size' && !state.shapes)) return keep;
    return next({ axis: state.axis === letter ? null : letter });
  }
  if (letter === 'g') return state.kind === 'move' ? keep : next({ kind: 'move', axis: null, typed: '' });
  if (letter === 'r') return state.kind === 'turn' ? keep : next({ kind: 'turn', axis: null, typed: '' });
  if (letter === 's') return state.kind === 'size' || state.target === 'camera' || state.unsized ? keep : next({ kind: 'size', axis: null, typed: '' });
  return keep;
}

/** A length, an angle or a ratio as the readout shows it: "1.25", "-0.4", "45". */
function figure(value: number, decimals: number): string {
  const rounded = Number(value.toFixed(decimals));
  // "-0" reads as a slip.
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** The figures of a hold, for the view's readout: what it is doing and by how much. */
export function modalFigures(state: LayoutModalState, delta: LayoutModalDelta): { axis: LayoutModalAxis | null; values: { axis: LayoutModalAxis | null; text: string }[] } {
  if (state.kind === 'turn') return { axis: null, values: [{ axis: null, text: `${figure(delta.dRotationY / DEG, 1)}°` }] };
  if (state.kind === 'size') return { axis: state.axis, values: [{ axis: state.axis, text: `× ${figure(delta.scale, 2)}` }] };
  const metres = (value: number): string => `${figure(value, 2)} m`;
  if (state.axis) {
    const value = state.axis === 'x' ? delta.dx : state.axis === 'y' ? delta.dy : delta.dz;
    return { axis: state.axis, values: [{ axis: state.axis, text: metres(value) }] };
  }
  // A typed number with no axis went left and right.
  if (typedNumber(state.typed) !== null) return { axis: null, values: [{ axis: 'x', text: metres(delta.dx) }] };
  return { axis: null, values: [{ axis: 'x', text: metres(delta.dx) }, { axis: 'z', text: metres(delta.dz) }] };
}
