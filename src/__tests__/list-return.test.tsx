import { act, render } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  forgetKeptListPages,
  isReturnMount,
  keepListPages,
  LIST_RETURN_LIFETIME_MS,
  LIST_RETURN_MAX_LISTS,
  LIST_RETURN_MAX_PLACES,
  LIST_RETURN_MOUNT_WINDOW_MS,
  readReturnPages,
  readReturnPlace,
  rememberPlace,
  spendReturn,
  useKeptListForgets,
  withLaterPages,
} from '@/lib/list-return';
import { usePlaceOnReturn } from '@/lib/use-place-on-return';

// Back to a list draws every page it had loaded, at the place the reader left (owner, 2026-12-14).

function goTo(address: string) {
  window.history.pushState(null, '', address);
}

/** Back or Forward, as the browser does it: the address changes, then the popstate is dispatched. */
function traverseTo(address: string) {
  window.history.replaceState(null, '', address);
  window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
}

beforeEach(() => {
  goTo('/start');
});

describe('a return', () => {
  it('is a mount that Back or Forward landed on, until the page is pressed or a key is', () => {
    goTo('/notifications');
    expect(isReturnMount()).toBe(false);

    traverseTo('/notifications');
    expect(isReturnMount()).toBe(true);
    window.dispatchEvent(new Event('pointerdown'));
    expect(isReturnMount()).toBe(false);

    traverseTo('/notifications');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    expect(isReturnMount()).toBe(false);
  });

  it('lasts a moment, at the address it landed on, unless the page spends it', () => {
    const landedAt = Date.now();
    traverseTo('/profile');
    // A list that mounts after a session check or a segment fetched again is still a return.
    expect(isReturnMount(landedAt + LIST_RETURN_MOUNT_WINDOW_MS - 1_000)).toBe(true);
    expect(isReturnMount(landedAt + LIST_RETURN_MOUNT_WINDOW_MS + 1_000)).toBe(false);
    goTo('/profile?tab=saved');
    expect(isReturnMount()).toBe(false);

    // The page's own entries traversed while it stayed (a preview's Back).
    traverseTo('/profile');
    spendReturn();
    expect(isReturnMount()).toBe(false);
  });

  it('is read by a render inside the popstate, before this module has heard of it', () => {
    // Next's listener runs first, and React draws the entry inside it when it can draw it at once.
    const seenInsideTheEvent: boolean[] = [];
    const drawInsideTheEvent = () => seenInsideTheEvent.push(isReturnMount());
    window.addEventListener('popstate', drawInsideTheEvent, { capture: true });
    try {
      traverseTo('/creators/maya');
    } finally {
      window.removeEventListener('popstate', drawInsideTheEvent, { capture: true });
    }
    expect(seenInsideTheEvent).toEqual([true]);
    // And a part of the page that mounts a moment later, until the reader presses something.
    expect(isReturnMount()).toBe(true);
    window.dispatchEvent(new Event('pointerdown'));
    expect(isReturnMount()).toBe(false);
  });
});

describe('a list kept for Back', () => {
  it('is given back only on a return, and only to the account it was asked for', () => {
    goTo('/creations?view=unlocks');
    keepListPages('studio:unlocks', 'user-a', { items: ['a', 'b'] });
    expect(readReturnPages('studio:unlocks', 'user-a')).toBeNull();

    traverseTo('/creations?view=unlocks');
    expect(readReturnPages('studio:unlocks', 'user-a')).toEqual({ items: ['a', 'b'] });
    expect(readReturnPages('studio:unlocks', 'user-b')).toBeNull();
    expect(readReturnPages('studio:unlocks', null)).toBeNull();
    expect(readReturnPages('alerts', 'user-a')).toBeNull();
  });

  it('is given back for ten minutes after it was kept, a few lists at a time', () => {
    const keptAt = 1_000_000;
    keepListPages('alerts', 'user-a', { items: [1] }, keptAt);
    traverseTo('/notifications');
    expect(readReturnPages('alerts', 'user-a', keptAt + LIST_RETURN_LIFETIME_MS)).toEqual({ items: [1] });
    expect(readReturnPages('alerts', 'user-a', keptAt + LIST_RETURN_LIFETIME_MS + 1)).toBeNull();

    for (let index = 0; index < LIST_RETURN_MAX_LISTS; index += 1) {
      keepListPages(`list-${index}`, null, index, keptAt);
    }
    // The one kept longest ago made room.
    expect(readReturnPages('alerts', 'user-a', keptAt)).toBeNull();
    expect(readReturnPages(`list-${LIST_RETURN_MAX_LISTS - 1}`, null, keptAt)).toBe(LIST_RETURN_MAX_LISTS - 1);
  });
});

describe('the place kept for Back', () => {
  it('is put back only on a return to the address it was left at, for ten minutes', () => {
    const leftAt = 2_000_000;
    rememberPlace('/notifications', 6_720.4, leftAt);
    goTo('/notifications');
    expect(readReturnPlace(leftAt)).toBeNull();

    traverseTo('/notifications');
    expect(readReturnPlace(leftAt)).toBe(6_720);
    expect(readReturnPlace(leftAt + LIST_RETURN_LIFETIME_MS + 1)).toBeNull();

    traverseTo('/notifications?filter=unread');
    expect(readReturnPlace(leftAt)).toBeNull();
  });

  it('keeps a few addresses, the one left longest ago making room', () => {
    for (let index = 0; index <= LIST_RETURN_MAX_PLACES; index += 1) {
      rememberPlace(`/list-${index}`, index * 100, 3_000_000);
    }
    traverseTo('/list-0');
    expect(readReturnPlace(3_000_000)).toBeNull();
    traverseTo(`/list-${LIST_RETURN_MAX_PLACES}`);
    expect(readReturnPlace(3_000_000)).toBe(LIST_RETURN_MAX_PLACES * 100);
  });
});

describe('withLaterPages', () => {
  const idOf = (item: string) => item.replace(/'$/, '');

  it('is the fresh page alone when it is the whole list or reaches none of what was held', () => {
    expect(withLaterPages(['a', 'b', 'c', 'd'], ['a', 'b'], idOf, false)).toEqual(['a', 'b']);
    expect(withLaterPages(['a', 'b', 'c', 'd'], ['x', 'y'], idOf, true)).toEqual(['x', 'y']);
    expect(withLaterPages([], ['a', 'b'], idOf, true)).toEqual(['a', 'b']);
  });

  it('keeps the later pages after the last item the fresh page reaches', () => {
    // A new item at the head, one read again, one gone from inside the fresh page's reach.
    expect(withLaterPages(['a', 'b', 'c', 'd', 'e', 'f'], ["new", "a'", 'c'], idOf, true))
      .toEqual(['new', "a'", 'c', 'd', 'e', 'f']);
  });
});

describe('usePlaceOnReturn', () => {
  let scrollTo: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(() => {
    scrollTo.mockRestore();
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  });

  function PlaceProbe({ ready }: { ready: boolean }) {
    usePlaceOnReturn(ready);
    // The press is noted; jsdom cannot follow the link itself.
    return <a href="/terms" onClick={(event) => event.preventDefault()}>Terms</a>;
  }

  it('notes the place as the page is left and puts it back on Back once the list is drawn', () => {
    goTo('/notifications');
    const first = render(<PlaceProbe ready />);
    expect(scrollTo).not.toHaveBeenCalled();
    Object.defineProperty(window, 'scrollY', { value: 6_720, configurable: true });
    // A press on a link notes the place before the next page scrolls the window.
    first.getByText('Terms').click();
    first.unmount();

    goTo('/terms');
    traverseTo('/notifications');
    const back = render(<PlaceProbe ready={false} />);
    expect(scrollTo).not.toHaveBeenCalled();
    act(() => back.rerender(<PlaceProbe ready />));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ top: 6_720, behavior: 'instant' });
    act(() => back.rerender(<PlaceProbe ready={false} />));
    act(() => back.rerender(<PlaceProbe ready />));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    back.unmount();
  });

  it('opens a visit where the browser puts it, not at the place noted', () => {
    goTo('/notifications');
    Object.defineProperty(window, 'scrollY', { value: 2_000, configurable: true });
    render(<PlaceProbe ready />).unmount();

    goTo('/notifications');
    render(<PlaceProbe ready />).unmount();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

// Review of #1075: a list Back drew again kept its later pages as they were, so a post deleted or
// unsaved on another page came back with it. Such a change forgets the lists kept; a list still on
// screen took the change in, and keeps what it shows again.
describe('kept lists forgotten after a change made elsewhere', () => {
  function ListOnScreen({ pages }: { pages: string[] }) {
    const forgets = useKeptListForgets();
    useEffect(() => {
      keepListPages('probe:on-screen', null, pages);
    }, [forgets, pages]);
    return null;
  }

  it("drops the copies of lists no longer drawn, and a list on screen keeps its own again", () => {
    keepListPages('probe:gone', null, ['as it was']);
    const shown = ['as shown'];
    render(<ListOnScreen pages={shown} />);

    act(() => forgetKeptListPages());
    traverseTo('/start');

    expect(readReturnPages('probe:gone', null)).toBeNull();
    expect(readReturnPages('probe:on-screen', null)).toEqual(['as shown']);
  });
});
