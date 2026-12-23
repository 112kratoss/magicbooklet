import { describe, expect, it, vi } from 'vitest';

import { keepAvailablePicks, type PostTogetherPicks } from '@/lib/post-together-picks';
import { PROJECT_MAX_SHOTS } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

/**
 * Studio's picks, for a post of several or a project, held to the creations still in the library.
 * Max review of PR 1156: a pick archived or deleted while choosing stayed counted, so the bar said
 * four where three tiles carried a number, the last place could not be filled, and the composer
 * opened on a refusal. A selection takes as many as a project holds (owner, 2026-12-23).
 */
const FULL = Array.from({ length: PROJECT_MAX_SHOTS }, (_, index) => `c${index}`);

function picks(ids: string[]) {
  return {
    ids,
    toggle: vi.fn<PostTogetherPicks['toggle']>(),
    replace: vi.fn<PostTogetherPicks['replace']>(),
    positionOf: (id: string) => (ids.includes(id) ? ids.indexOf(id) + 1 : null),
    canAdd: ids.length < PROJECT_MAX_SHOTS,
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

  it('leave room for one more where a pick that is gone held the last place', () => {
    expect(keepAvailablePicks(picks([...FULL.slice(1), 'gone']), new Set(FULL)).canAdd).toBe(true);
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

  it('take no more than a project holds', () => {
    const selection = picks([...FULL, 'gone']);
    keepAvailablePicks(selection, new Set([...FULL, 'one more'])).toggle('one more');
    expect(selection.replace).toHaveBeenLastCalledWith(FULL);
  });
});
