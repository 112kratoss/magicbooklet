// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  modalDelta,
  modalFigures,
  modalKey,
  NO_MODAL_DELTA,
  typedNumber,
  type LayoutModalPointer,
  type LayoutModalSample,
  type LayoutModalState,
} from '@/lib/layout-view-modal';

const DEG = Math.PI / 180;
const held = (more: Partial<LayoutModalState> = {}): LayoutModalState => ({ kind: 'move', axis: null, typed: '', target: 'subjects', ...more });
const sample = (more: Partial<LayoutModalSample> = {}): LayoutModalSample => ({ ground: { x: 0, z: 0 }, height: 1, screen: { x: 200, y: 100 }, ...more });
const pointer = (now: Partial<LayoutModalSample>, more: Partial<LayoutModalPointer> = {}): LayoutModalPointer => ({
  start: sample(),
  now: sample(now),
  pivot: { x: 100, y: 100 },
  snap: false,
  fine: false,
  ...more,
});
const plain = (key: string) => ({ key, ctrlKey: false, metaKey: false, altKey: false });
const after = (state: LayoutModalState, ...keys: string[]): LayoutModalState =>
  keys.reduce((current, key) => {
    const result = modalKey(current, plain(key));
    if (result?.kind !== 'state') throw new Error(`"${key}" did not leave a hold`);
    return result.state;
  }, state);

describe('a transform held by the keyboard', () => {
  it('moves on the ground by how far the pointer went, to the centimetre', () => {
    expect(modalDelta(held(), pointer({ ground: { x: 1.2345, z: -0.4999 } }))).toEqual({ ...NO_MODAL_DELTA, dx: 1.23, dz: -0.5 });
  });

  it('holds a move to the one axis named, and up and down by the upright plane', () => {
    const moved = pointer({ ground: { x: 2, z: 3 }, height: 2.5 });
    expect(modalDelta(held({ axis: 'x' }), moved)).toEqual({ ...NO_MODAL_DELTA, dx: 2 });
    expect(modalDelta(held({ axis: 'z' }), moved)).toEqual({ ...NO_MODAL_DELTA, dz: 3 });
    expect(modalDelta(held({ axis: 'y' }), moved)).toEqual({ ...NO_MODAL_DELTA, dy: 1.5 });
  });

  it('stays where it is while the pointer says nothing: off the ground at the horizon, or straight down for a lift', () => {
    expect(modalDelta(held(), pointer({ ground: null }))).toEqual(NO_MODAL_DELTA);
    expect(modalDelta(held({ axis: 'y' }), pointer({ height: null }))).toEqual(NO_MODAL_DELTA);
  });

  it('takes whole steps with Ctrl, and tenths with Shift as well', () => {
    const moved = pointer({ ground: { x: 1.46, z: 2.62 } }, { snap: true });
    expect(modalDelta(held(), moved)).toEqual({ ...NO_MODAL_DELTA, dx: 1, dz: 3 });
    const fine = modalDelta(held(), { ...moved, fine: true });
    expect(fine.dx).toBeCloseTo(1.5, 9);
    expect(fine.dz).toBeCloseTo(2.6, 9);
    // Shift alone is no step: it is the page's own modifier for many things.
    expect(modalDelta(held(), { ...moved, snap: false, fine: true }).dx).toBe(1.46);
  });

  it('lets a typed number replace the pointer: along the held axis, or left and right with none', () => {
    const moved = pointer({ ground: { x: 9, z: 9 }, height: 9 });
    expect(modalDelta(held({ typed: '2' }), moved)).toEqual({ ...NO_MODAL_DELTA, dx: 2 });
    expect(modalDelta(held({ typed: '-1.5', axis: 'z' }), moved)).toEqual({ ...NO_MODAL_DELTA, dz: -1.5 });
    expect(modalDelta(held({ typed: '0.3', axis: 'y' }), moved)).toEqual({ ...NO_MODAL_DELTA, dy: 0.3 });
    // A sign or a point alone is no number yet: the pointer still leads.
    expect(modalDelta(held({ typed: '-' }), moved)).toEqual({ ...NO_MODAL_DELTA, dx: 9, dz: 9 });
  });

  it('turns by the angle the pointer went round the held thing, counter-clockwise seen from above', () => {
    // From the right of the pivot to straight above it on the page: a quarter turn counter-clockwise.
    const quarter = modalDelta(held({ kind: 'turn' }), pointer({ screen: { x: 100, y: 0 } }));
    expect(quarter.dRotationY).toBeCloseTo(90 * DEG, 3);
    // And to below it: clockwise.
    expect(modalDelta(held({ kind: 'turn' }), pointer({ screen: { x: 100, y: 200 } })).dRotationY).toBeCloseTo(-90 * DEG, 3);
    expect({ ...quarter, dRotationY: 0 }).toEqual(NO_MODAL_DELTA);
  });

  it('turns in steps of five degrees with Ctrl, and by the degrees typed', () => {
    const turned = pointer({ screen: { x: 200, y: 62 } }, { snap: true });
    const stepped = modalDelta(held({ kind: 'turn' }), turned).dRotationY / DEG;
    expect(stepped).toBeCloseTo(Math.round(stepped / 5) * 5, 6);
    expect(stepped).not.toBe(0);
    expect(modalDelta(held({ kind: 'turn', typed: '45' }), turned).dRotationY).toBeCloseTo(45 * DEG, 9);
    expect(modalDelta(held({ kind: 'turn', typed: '-90' }), turned).dRotationY).toBeCloseTo(-90 * DEG, 9);
  });

  it('never turns more than half way round in one go, whichever way the pointer crossed', () => {
    for (let degrees = 0; degrees < 360; degrees += 17) {
      const at = { x: 100 + 100 * Math.cos(degrees * DEG), y: 100 + 100 * Math.sin(degrees * DEG) };
      const { dRotationY } = modalDelta(held({ kind: 'turn' }), pointer({ screen: at }));
      expect(dRotationY).toBeGreaterThan(-Math.PI - 1e-9);
      expect(dRotationY).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
  });

  it('sizes by how far the pointer is from the held thing against how far it was', () => {
    expect(modalDelta(held({ kind: 'size' }), pointer({ screen: { x: 300, y: 100 } })).scale).toBe(2);
    expect(modalDelta(held({ kind: 'size' }), pointer({ screen: { x: 150, y: 100 } })).scale).toBe(0.5);
    expect(modalDelta(held({ kind: 'size', typed: '1.5' }), pointer({ screen: { x: 900, y: 900 } })).scale).toBe(1.5);
    // Nothing is sized to nothing: a zero or a minus typed leaves it as it is.
    expect(modalDelta(held({ kind: 'size', typed: '0' }), pointer({})).scale).toBe(1);
    expect(modalDelta(held({ kind: 'size', typed: '-2' }), pointer({})).scale).toBe(1);
  });

  it('measures a size from no nearer than a few pixels, so a hold begun on the thing itself does not explode', () => {
    const onPivot = pointer({ screen: { x: 180, y: 100 } }, { start: sample({ screen: { x: 100, y: 100 } }) });
    expect(modalDelta(held({ kind: 'size' }), onPivot).scale).toBe(10);
  });
});

describe('the keys of a held transform', () => {
  it('keeps with Enter or Space and puts back with Esc', () => {
    expect(modalKey(held(), plain('Enter'))).toEqual({ kind: 'confirm' });
    expect(modalKey(held(), plain(' '))).toEqual({ kind: 'confirm' });
    expect(modalKey(held(), plain('Escape'))).toEqual({ kind: 'cancel' });
  });

  it('names an axis, and lets the same key let go of it', () => {
    expect(after(held(), 'x').axis).toBe('x');
    expect(after(held(), 'x', 'Z').axis).toBe('z');
    expect(after(held(), 'y', 'y').axis).toBeNull();
    // A turn is about the vertical and a size is of the whole thing.
    expect(after(held({ kind: 'turn' }), 'x').axis).toBeNull();
    expect(after(held({ kind: 'size' }), 'z').axis).toBeNull();
  });

  it('types a number: digits, one point, a sign that turns, and Backspace', () => {
    expect(after(held(), '1', '.', '5').typed).toBe('1.5');
    expect(after(held(), '1', '.', '.', '5').typed).toBe('1.5');
    expect(after(held(), '2', '-').typed).toBe('-2');
    expect(after(held(), '-', '2', '-').typed).toBe('2');
    expect(after(held(), '1', '2', 'Backspace').typed).toBe('1');
    expect(after(held(), 'Backspace').typed).toBe('');
    expect(after(held(), ...'1234567890123'.split('')).typed).toHaveLength(9);
    expect(typedNumber('')).toBeNull();
    expect(typedNumber('-')).toBeNull();
    expect(typedNumber('.')).toBeNull();
    expect(typedNumber('-.5')).toBe(-0.5);
    expect(typedNumber('3.')).toBe(3);
  });

  it('changes what is being done with G, R and S, starting the number and the axis over', () => {
    const turning = after(held({ axis: 'x', typed: '2' }), 'r');
    expect(turning).toMatchObject({ kind: 'turn', axis: null, typed: '' });
    expect(after(turning, 's').kind).toBe('size');
    expect(after(turning, 'G').kind).toBe('move');
    // The key of what is already being done changes nothing: a number typed so far stays.
    expect(after(held({ typed: '2' }), 'g').typed).toBe('2');
  });

  it('never sizes the camera', () => {
    expect(after(held({ target: 'camera' }), 's').kind).toBe('move');
    expect(after(held({ target: 'camera' }), 'r').kind).toBe('turn');
  });

  it('swallows every other plain key, so none removes or plays anything under the hand', () => {
    for (const key of ['Delete', 'k', 'm', 'ArrowLeft', 'Home', '?', 'a', 'Tab']) {
      const state = held({ typed: '1' });
      expect(modalKey(state, plain(key))).toEqual({ kind: 'state', state });
    }
  });

  it("leaves a modifier on its own, and the browser's chords, alone", () => {
    for (const key of ['Shift', 'Control', 'Meta', 'Alt']) expect(modalKey(held(), plain(key))).toBeNull();
    expect(modalKey(held(), { key: 'r', ctrlKey: true, metaKey: false, altKey: false })).toBeNull();
    expect(modalKey(held(), { key: 'w', ctrlKey: false, metaKey: true, altKey: false })).toBeNull();
    expect(modalKey(held(), { key: 'Enter', ctrlKey: false, metaKey: false, altKey: true })).toBeNull();
  });

  it('keeps and puts back with Ctrl or Cmd down, which is held for whole steps', () => {
    for (const snap of [{ ctrlKey: true, metaKey: false }, { ctrlKey: false, metaKey: true }]) {
      expect(modalKey(held(), { key: 'Enter', altKey: false, ...snap })).toEqual({ kind: 'confirm' });
      expect(modalKey(held(), { key: 'Escape', altKey: false, ...snap })).toEqual({ kind: 'cancel' });
    }
  });

  it("swallows the studio's own chords under a hold, so none undoes under the hand or opens the browser's save", () => {
    const state = held({ typed: '2' });
    for (const key of ['z', 'Z', 'y', 'd', 's', 'i']) {
      expect(modalKey(state, { key, ctrlKey: true, metaKey: false, altKey: false })).toEqual({ kind: 'state', state });
      expect(modalKey(state, { key, ctrlKey: false, metaKey: true, altKey: false })).toEqual({ kind: 'state', state });
    }
  });

  it('takes a letter held down as one press, and lets a held digit or Backspace repeat', () => {
    const once = after(held(), 'x');
    const repeated = modalKey(once, { ...plain('x'), repeat: true });
    expect(repeated).toEqual({ kind: 'state', state: once });
    expect(modalKey(held({ kind: 'turn' }), { ...plain('g'), repeat: true })).toMatchObject({ state: { kind: 'turn' } });
    expect(modalKey(held({ typed: '1' }), { ...plain('1'), repeat: true })).toMatchObject({ state: { typed: '11' } });
    expect(modalKey(held({ typed: '11' }), { ...plain('Backspace'), repeat: true })).toMatchObject({ state: { typed: '1' } });
  });

  it("reads a comma as the point, which is what a number pad's decimal key types on many keyboards", () => {
    expect(after(held(), '1', ',', '5').typed).toBe('1.5');
    expect(after(held(), '1', ',', '.', '5').typed).toBe('1.5');
  });
});

describe("a held transform's readout", () => {
  it('shows a free move as both of the ground\'s axes, and a held one as its own', () => {
    expect(modalFigures(held(), { ...NO_MODAL_DELTA, dx: 1.25, dz: -0.4 })).toEqual({
      axis: null,
      values: [
        { axis: 'x', text: '1.25 m' },
        { axis: 'z', text: '-0.4 m' },
      ],
    });
    expect(modalFigures(held({ axis: 'y' }), { ...NO_MODAL_DELTA, dy: 0.5 })).toEqual({ axis: 'y', values: [{ axis: 'y', text: '0.5 m' }] });
    // A number typed with no axis went left and right.
    expect(modalFigures(held({ typed: '2' }), { ...NO_MODAL_DELTA, dx: 2 }).values).toEqual([{ axis: 'x', text: '2 m' }]);
  });

  it('shows a turn in degrees and a size as a factor, and never a minus nought', () => {
    expect(modalFigures(held({ kind: 'turn' }), { ...NO_MODAL_DELTA, dRotationY: 45 * DEG }).values).toEqual([{ axis: null, text: '45°' }]);
    expect(modalFigures(held({ kind: 'size' }), { ...NO_MODAL_DELTA, scale: 1.5 }).values).toEqual([{ axis: null, text: '× 1.5' }]);
    expect(modalFigures(held({ axis: 'x' }), { ...NO_MODAL_DELTA, dx: -0.001 }).values).toEqual([{ axis: 'x', text: '0 m' }]);
  });

  it('sizes one side of a shape, and only of a shape', () => {
    const shape = held({ kind: 'size', shapes: true });
    expect(after(held({ kind: 'size' }), 'x').axis).toBeNull();
    expect(after(held({ kind: 'turn', shapes: true }), 'x').axis).toBeNull();
    const tall = after(shape, 'y');
    expect(tall.axis).toBe('y');
    expect(after(tall, 'y').axis).toBeNull();
    expect(modalDelta(after(tall, '3'), pointer({}))).toEqual({ ...NO_MODAL_DELTA, scale: 3, sizeAxis: 'y' });
    expect(modalDelta(tall, pointer({ screen: { x: 300, y: 100 } }))).toEqual({ ...NO_MODAL_DELTA, scale: 2, sizeAxis: 'y' });
    expect(modalDelta(shape, pointer({ screen: { x: 300, y: 100 } }))).toEqual({ ...NO_MODAL_DELTA, scale: 2 });
    expect(modalFigures(tall, { ...NO_MODAL_DELTA, scale: 2 })).toEqual({ axis: 'y', values: [{ axis: 'y', text: '× 2' }] });
  });
});
