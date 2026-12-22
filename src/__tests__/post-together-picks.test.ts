import { describe, expect, it, vi } from 'vitest';

import { keepAvailablePicks, type PostTogetherPicks } from '@/lib/post-together-picks';

/**
 * Studio's "Post together" picks, held to the creations still in the library. Max review of PR
 * 1156: a pick archived or deleted while choosing stayed counted, so the bar said four where three
 * tiles carried a number, the fifth could not be chosen, and the composer opened on a refusal.
 */
function picks(ids: string[]) {
  return {
    ids,
    toggle: vi.fn<PostTogetherPicks['toggle']>(),
    replace: vi.fn<PostTogetherPicks['replace']>(),
    positionOf: (id: string) => (ids.includes(id) ? ids.indexOf(id) + 1 : null),
    canAdd: ids.length < 5,
  } satisfies PostTogetherPicks;
}

describe('picks held to the library', () => {
  it('are the selection itself while every pick is still there', () => {
    const selection = picks(['a', 'b']);
    expect(keepAvailablePicks(selection, new Set(['a', 'b', 'c']))).toBe(selection);
  });

  it('drop a pick that left the library, and number the rest in order', () => {
    const live = keepAvailablePicks(picks(['a', 'gone', 'b']), new Set(['a', 'b', 'c']));
    expect(live.ids).toEqual(['a', 'b']);
    expect(live.positionOf('a')).toBe(1);
    expect(live.positionOf('b')).toBe(2);
    expect(live.positionOf('gone')).toBeNull();
  });

  it('leave room for one more where a pick that is gone held the fifth place', () => {
    const live = keepAvailablePicks(picks(['a', 'b', 'c', 'd', 'gone']), new Set(['a', 'b', 'c', 'd', 'e']));
    expect(live.canAdd).toBe(true);
  });

  it('choose and take out against what is left, so the stored picks forget the one that is gone', () => {
    const selection = picks(['a', 'gone', 'b']);
    const live = keepAvailablePicks(selection, new Set(['a', 'b', 'c']));
    live.toggle('c');
    expect(selection.replace).toHaveBeenLastCalledWith(['a', 'b', 'c']);
    live.toggle('a');
    expect(selection.replace).toHaveBeenLastCalledWith(['b']);
    expect(selection.toggle).not.toHaveBeenCalled();
  });

  it('take no sixth', () => {
    const selection = picks(['a', 'b', 'c', 'd', 'e', 'gone']);
    const live = keepAvailablePicks(selection, new Set(['a', 'b', 'c', 'd', 'e', 'f']));
    live.toggle('f');
    expect(selection.replace).toHaveBeenLastCalledWith(['a', 'b', 'c', 'd', 'e']);
  });
});
