import { describe, expect, it } from 'vitest';

import { editCommandFor, keyIsTheFields } from '@/lib/video-edit-keys';
import { endReach, endReachOut, rulerMarks, seamReach, shotSays, stackBars } from '@/lib/video-edit-lanes';
import { fitRow, planVideoEdit } from '@/lib/video-edit-time';

import { editOf } from './video-edit-test-support';

const press = (key: string, held: Partial<Record<'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey', boolean>> = {}) => editCommandFor({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...held });

describe('the editor’s keys', () => {
  it('knows its own, with Command on a Mac and Control elsewhere', () => {
    expect([press(' '), press('s'), press('S'), press('Delete'), press('Backspace')]).toEqual(['toggle', 'split', 'split', 'remove', 'remove']);
    for (const held of [{ metaKey: true }, { ctrlKey: true }]) {
      expect([press('z', held), press('Z', { ...held, shiftKey: true }), press('d', held)]).toEqual(['undo', 'redo', 'copy']);
    }
    expect(press('ArrowRight', { shiftKey: true })).toBe('on-second');
    expect(press('?', { shiftKey: true })).toBe('keys');
    expect([press('f'), press('L'), press('b')]).toEqual(['hold', 'loop', 'beat']);
  });

  it('leaves the browser’s alone', () => {
    for (const key of ['s', 't', 'r', 'c', 'v', 'a', 'f', 'l', 'b']) expect(press(key, { metaKey: true })).toBeNull();
    expect(press('ArrowLeft', { altKey: true })).toBeNull();
    expect(press('Tab')).toBeNull();
  });

  it('never takes a key from a field, or the space bar from a button', () => {
    const inside = (html: string) => {
      document.body.innerHTML = html;
      return document.body.querySelector('[data-here]');
    };
    expect(keyIsTheFields(inside('<textarea data-here></textarea>'), 's')).toBe(true);
    expect(keyIsTheFields(inside('<input data-here type="range">'), 's')).toBe(false);
    expect(keyIsTheFields(inside('<input data-here type="range">'), 'ArrowLeft')).toBe(true);
    expect(keyIsTheFields(inside('<button data-here>Go</button>'), ' ')).toBe(true);
    expect(keyIsTheFields(inside('<button data-here>Go</button>'), 's')).toBe(false);
    expect(keyIsTheFields(inside('<div role="dialog"><button data-here>Go</button></div>'), 'Delete')).toBe(true);
    expect(keyIsTheFields(inside('<div role="radiogroup"><button data-here>Go</button></div>'), 'ArrowLeft')).toBe(true);
    expect(keyIsTheFields(inside('<div data-here></div>'), ' ')).toBe(false);
    // An open menu keeps every key, also where it was opened by hand: Delete there takes no shot out, and Esc closes the menu alone.
    for (const key of ['ArrowDown', 'Escape', 'Delete', 's']) expect(keyIsTheFields(inside('<div role="menu"><button role="menuitem" data-here>Go</button></div>'), key, true)).toBe(true);
    // The tabs of the panel are gone through with the arrows, and after the hand the arrows are the film's.
    expect([false, true].map((hand) => keyIsTheFields(inside('<div role="tablist"><button role="tab" data-here>Sound</button></div>'), 'ArrowRight', hand))).toEqual([true, false]);
    // The clip the film is compared with has the browser's own controls; after the mouse the space bar is the film's again.
    expect([' ', 'ArrowRight', 's'].map((key) => keyIsTheFields(inside('<video controls data-here></video>'), key))).toEqual([true, true, false]);
    expect(keyIsTheFields(inside('<video controls data-here></video>'), ' ', true)).toBe(false);
  });
});

describe('the strips by the row', () => {
  it('stands two things that are on at once under each other, and no others', () => {
    const { bars, lanes } = stackBars([{ item: 'c', x: 120, width: 50 }, { item: 'a', x: 0, width: 100 }, { item: 'b', x: 50, width: 60 }]);
    expect(bars.map(({ item, lane }) => [item, lane])).toEqual([['a', 0], ['b', 1], ['c', 0]]);
    expect(lanes).toBe(2);
    expect(stackBars([])).toEqual({ bars: [], lanes: 0 });
  });

  it('says of a shot what it has room for, and never cuts it off', () => {
    const say = (width: number, marks = 0) => shotSays('22 · 14.5 s', '22', marks, width);
    expect([say(200), say(84), say(83), say(20), say(19), say(3)]).toEqual(['whole', 'whole', 'number', 'number', 'nothing', 'nothing']);
    // A snowflake and the arrow of one played backwards take room as well.
    expect(say(84, 1)).toBe('number');
    expect(shotSays('7 · 2 s', '7', 0, 13)).toBe('number');
  });

  it('leaves half of every shot to be pressed, however near each other they stand', () => {
    // With room between them the "+" keeps to it, and is never harder to press than that room is wide.
    expect([seamReach(10.5, 15), seamReach(44, 200)]).toEqual([10.5, 44]);
    // With little it reaches into both, up to 8 pixels in all, and not past a fourth of the narrower one.
    expect(seamReach(5.7, 40)).toBe(8);
    for (const shots of [23, 40, 80, 100, 250]) {
      const view = fitRow(planVideoEdit(editOf(...Array.from({ length: shots }, (_, index) => 0.4 + (index % 7) * 0.5))), 889);
      const reach = seamReach(view.seam, view.least);
      expect(reach).toBeGreaterThanOrEqual(view.seam);
      // One "+" at each side of it, each half in the room and half out.
      expect(view.least - (reach - view.seam)).toBeGreaterThanOrEqual(view.least / 2 - 1e-9);
    }
  });

  it('leaves half of a thing to take hold of it by, between the two ends it is trimmed by', () => {
    expect([200, 56, 40, 16, 12, 3].map((width) => endReach(width, 14))).toEqual([14, 14, 10, 4, 3, 0]);
    expect([endReach(40, 5), endReach(8, 5)]).toEqual([5, 2]);
    for (let width = 1; width < 90; width += 1) expect(width - endReach(width, 14) * 2).toBeGreaterThanOrEqual(width / 2);
    // Out of it, over the room beside it, and over no more than a fourth of what stands there.
    expect([endReachOut(44, 200, 7), endReachOut(4, 40, 7), endReachOut(2.1, 5.6, 7), endReachOut(0, 3, 7)]).toEqual([7, 7, 3, 0]);
    // Where a sound was pulled under the shot beside it, its end is in the middle of that one.
    expect(endReachOut(-20, 60, 7)).toBe(7);
  });

  it('marks whole seconds, far enough apart to read', () => {
    expect(rulerMarks(12, 80)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(rulerMarks(12, 20)).toEqual([0, 5, 10]);
    expect(rulerMarks(0, 20)).toEqual([]);
  });
});
