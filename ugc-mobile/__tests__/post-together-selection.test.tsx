import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// @vitest-environment node
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, describe, expect, it } from 'vitest';

import {
  clearPostTogetherSelection,
  usePostTogetherSelection,
  type PostTogetherSelection,
} from '../lib/post-together-selection';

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
