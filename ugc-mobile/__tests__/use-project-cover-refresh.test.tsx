(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ inFront: true }));
vi.mock('@/lib/app-foreground', () => ({ useAppForeground: () => state.inFront }));

import { PROJECT_COVER_TRIES, useProjectCoverRefresh } from '@/lib/use-project-cover-refresh';

/** A new project's tile waits for its picture, and the list brings it without a pull (owner, 2026-12-23). */

const refresh = vi.fn(async () => undefined);
function Posts({ waiting }: { waiting: boolean }) {
  useProjectCoverRefresh(waiting, refresh);
  return null;
}
let tree: renderer.ReactTestRenderer;
const draw = (waiting: boolean) => act(() => {
  if (tree) tree.update(<Posts waiting={waiting} />);
  else tree = renderer.create(<Posts waiting={waiting} />);
});
const pass = (seconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000); });

beforeEach(() => { vi.useFakeTimers(); refresh.mockClear(); state.inFront = true; });
afterEach(() => {
  act(() => tree.unmount());
  tree = undefined as never;
  vi.useRealTimers();
});

describe('a project’s cover on its way', () => {
  it('is asked for again until it is here, and not after', async () => {
    draw(true);
    expect(refresh).not.toHaveBeenCalled();
    await pass(11);
    expect(refresh).toHaveBeenCalledTimes(2);
    draw(false);
    await pass(60);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('is not asked for forever, nor with the app behind another', async () => {
    refresh.mockRejectedValue(new Error('offline'));
    draw(true);
    await pass(3600);
    expect(refresh).toHaveBeenCalledTimes(PROJECT_COVER_TRIES);
    act(() => tree.unmount());
    tree = undefined as never;
    refresh.mockClear();
    state.inFront = false;
    draw(true);
    await pass(60);
    expect(refresh).not.toHaveBeenCalled();
  });
});
