import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useLayoutAssistantStart } from '@/lib/use-layout-assistant-start';

// The studio starts its assistant once and keeps it. Page review of 1153: the effect that starts
// it depended on the balance callback, which the app's AuthProvider makes anew on every render
// (a return to the tab, a token refresh), so the assistant was stopped and started again in the
// middle of a message: its hold on edits and "Working on it…" went while the message still ran
// and was still charged, and a change waiting to be shown was forgotten.

function assistant() {
  const stop = vi.fn();
  let tell: ((remainingCredits: number) => void) | undefined;
  const start = vi.fn((options?: { balance?: (remainingCredits: number) => void }) => {
    tell = options?.balance;
    return stop;
  });
  return { start, stop, balance: (remainingCredits: number) => tell?.(remainingCredits) };
}

describe('starting the layout assistant with the studio', () => {
  it('is done once, and a render that brings a new balance callback neither stops nor restarts it', () => {
    const studio = assistant();
    const first = vi.fn();
    const { rerender } = renderHook(({ tell }) => useLayoutAssistantStart(studio, tell), { initialProps: { tell: first } });
    expect(studio.start).toHaveBeenCalledTimes(1);
    // A message is being answered. The provider renders again, as it does when the tab comes back.
    rerender({ tell: vi.fn() });
    rerender({ tell: vi.fn() });
    expect(studio.stop).not.toHaveBeenCalled();
    expect(studio.start).toHaveBeenCalledTimes(1);
  });

  it('tells the newest callback what a message left of the balance', () => {
    const studio = assistant();
    const first = vi.fn();
    const newest = vi.fn();
    const { rerender } = renderHook(({ tell }) => useLayoutAssistantStart(studio, tell), { initialProps: { tell: first } });
    rerender({ tell: newest });
    studio.balance(497);
    expect(newest).toHaveBeenCalledWith(497);
    expect(first).not.toHaveBeenCalled();
  });

  it('stops it when the studio goes, and starts another studio\'s', () => {
    const one = assistant();
    const other = assistant();
    const { rerender, unmount } = renderHook(({ studio }) => useLayoutAssistantStart(studio, vi.fn()), { initialProps: { studio: one } });
    rerender({ studio: other });
    expect(one.stop).toHaveBeenCalledTimes(1);
    expect(other.start).toHaveBeenCalledTimes(1);
    unmount();
    expect(other.stop).toHaveBeenCalledTimes(1);
  });
});
