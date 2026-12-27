import { describe, expect, it } from 'vitest';

import { editCommandFor, keyIsTheFields } from '@/lib/video-edit-keys';
import { rulerMarks, stackBars } from '@/lib/video-edit-lanes';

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

  it('marks whole seconds, far enough apart to read', () => {
    expect(rulerMarks(12, 80)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(rulerMarks(12, 20)).toEqual([0, 5, 10]);
    expect(rulerMarks(0, 20)).toEqual([]);
  });
});
