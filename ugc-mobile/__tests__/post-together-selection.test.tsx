import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// @vitest-environment node
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { usePostTogetherBackKey } from '../lib/post-together-back-key';
import {
  clearPostTogetherSelection,
  usePostTogetherSelection,
  type PostTogetherSelection,
} from '../lib/post-together-selection';

/** Android's back key as React Native hands it out: the listeners registered now, newest last. */
const { backKey } = vi.hoisted(() => {
  const listeners: Array<() => boolean> = [];
  return {
    backKey: {
      listeners,
      addEventListener: (_event: string, listener: () => boolean) => {
        listeners.push(listener);
        return {
          remove: () => {
            const at = listeners.indexOf(listener);
            if (at >= 0) listeners.splice(at, 1);
          },
        };
      },
      /** A press: true when a listener took it, false when it is the navigator's. */
      press: () => {
        const listener = listeners[listeners.length - 1];
        return listener ? listener() : false;
      },
    },
  };
});

vi.mock('react-native', () => ({ BackHandler: { addEventListener: backKey.addEventListener } }));

/**
 * The library's choosing lives outside the screen (owner's "the ui ux should be great",
 * 2026-12-22): on the simulator, Back from the composer came to a library with nothing chosen,
 * so changing one pick meant choosing them all again. The picks now stay until Cancel, until the
 * library leaves its finished creations, or until the composer has made the post.
 */

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function mountLibrary() {
  const seen: { current: PostTogetherSelection | null } = { current: null };
  function Library() {
    seen.current = usePostTogetherSelection();
    return null;
  }
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<Library />);
  });
  return { seen, tree };
}

afterEach(() => {
  act(() => clearPostTogetherSelection());
});

describe('the library’s choosing', () => {
  it('keeps the picks while the composer is open over the library, and after it is left by Back', () => {
    const library = mountLibrary();
    act(() => library.seen.current!.start());
    act(() => library.seen.current!.toggle(A));
    act(() => library.seen.current!.toggle(B));
    expect(library.seen.current).toMatchObject({ active: true, ids: [A, B] });

    // The library's screen is drawn again when the composer is left: the picks are still there.
    act(() => library.tree.unmount());
    const back = mountLibrary();
    expect(back.seen.current).toMatchObject({ active: true, ids: [A, B] });
    act(() => back.tree.unmount());
  });

  it('ends once the composer has made the post, and on Cancel', () => {
    const library = mountLibrary();
    act(() => library.seen.current!.start());
    act(() => library.seen.current!.toggle(A));
    act(() => clearPostTogetherSelection());
    expect(library.seen.current).toMatchObject({ active: false, ids: [] });

    act(() => library.seen.current!.start());
    act(() => library.seen.current!.toggle(B));
    act(() => library.seen.current!.cancel());
    expect(library.seen.current).toMatchObject({ active: false, ids: [], canAdd: true });
    act(() => library.tree.unmount());
  });
});

// Found on a Samsung S24 with the published update, 2026-12-24: Android's back key while
// choosing left Profile for Home with the bar still up on return. Nothing listened for it.
describe('Android’s back key while choosing', () => {
  /** The library's screen: the choosing, and whether that screen is the one in front. */
  function mountScreen(onScreen: boolean) {
    const seen: { current: PostTogetherSelection | null } = { current: null };
    function Library({ inFront }: { inFront: boolean }) {
      const selection = usePostTogetherSelection();
      usePostTogetherBackKey(selection, inFront);
      seen.current = selection;
      return null;
    }
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<Library inFront={onScreen} />);
    });
    return { seen, tree, setInFront: (inFront: boolean) => act(() => tree.update(<Library inFront={inFront} />)) };
  }

  it('ends the choosing as Cancel does, and is taken so the screen stays', () => {
    const screen = mountScreen(true);
    act(() => screen.seen.current!.start());
    act(() => screen.seen.current!.toggle(A));

    let taken = false;
    act(() => {
      taken = backKey.press();
    });
    expect(taken).toBe(true);
    expect(screen.seen.current).toMatchObject({ active: false, ids: [] });
    act(() => screen.tree.unmount());
  });

  it('is the navigator’s again once the choosing has ended, and while nothing is being chosen', () => {
    const screen = mountScreen(true);
    expect(backKey.press()).toBe(false);

    act(() => screen.seen.current!.start());
    act(() => {
      backKey.press();
    });
    // The second press leaves the screen as it always did.
    expect(backKey.press()).toBe(false);
    act(() => screen.tree.unmount());
  });

  it('is left to the screen in front while the library is under it, with the picks kept', () => {
    const screen = mountScreen(true);
    act(() => screen.seen.current!.start());
    act(() => screen.seen.current!.toggle(A));
    act(() => screen.seen.current!.toggle(B));

    // The composer opens over the library: its Back is its own, and returns here.
    screen.setInFront(false);
    expect(backKey.press()).toBe(false);
    expect(screen.seen.current).toMatchObject({ active: true, ids: [A, B] });

    // Back on the library, the key ends the choosing again.
    screen.setInFront(true);
    act(() => {
      expect(backKey.press()).toBe(true);
    });
    expect(screen.seen.current).toMatchObject({ active: false, ids: [] });
    act(() => screen.tree.unmount());
  });

  it('lets go of the key when the library’s screen is gone', () => {
    const screen = mountScreen(true);
    act(() => screen.seen.current!.start());
    act(() => screen.tree.unmount());
    expect(backKey.press()).toBe(false);
  });
});

// Max review of PR 1156: the picks are kept in the module so a Back from the composer finds them,
// which also kept them past a sign-out, for the next person on the phone to post from.
describe('the picks of a session that ended', () => {
  it('are dropped wherever the stored session is', () => {
    const auth = readFileSync(resolve(__dirname, '..', 'lib/auth.tsx'), 'utf8');
    const count = (needle: string) => auth.split(needle).length - 1;
    expect(count('clearPersistedSupabaseAuthSession()')).toBeGreaterThan(0);
    expect(count('clearPostTogetherSelection()')).toBe(count('clearPersistedSupabaseAuthSession()'));
  });
});
