import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { InSteps } from '@/lib/layout-in-steps';
import { useLayoutWork } from '@/lib/use-layout-work';

/** Work of so many steps, each of which takes a while. */
const work = (value: string, steps: number, log: string[], takesMs = 5) =>
  function* (): InSteps<string> {
    for (let step = 1; step <= steps; step++) {
      vi.setSystemTime(Date.now() + takesMs);
      clock += takesMs;
      log.push(`${value}${step}`);
      yield;
    }
    return value;
  };
let clock = 0;

describe('what takes long to work out in the studio', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const later = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  it('is done a few milliseconds at a time, not while drawing, and once for a change', () => {
    const log: string[] = [];
    const first = work('a', 6, log);
    const { result, rerender } = renderHook(({ of }) => useLayoutWork(of), { initialProps: { of: first } });
    expect(log).toEqual([]);
    expect(result.current.value).toBeNull();
    act(() => vi.advanceTimersToNextTimer());
    // 8 ms of a frame, then the page has its turn.
    expect(log).toEqual(['a1', 'a2']);
    later(50);
    expect(result.current).toMatchObject({ value: 'a', isOld: false });
    for (let draw = 0; draw < 5; draw++) rerender({ of: first });
    later(1000);
    expect(log).toHaveLength(6);
  });

  it('is left where it is when the layout changes, and the value before stays until the new one is there', () => {
    const log: string[] = [];
    const { result, rerender } = renderHook(({ of }) => useLayoutWork(of), { initialProps: { of: work('a', 1, log) } });
    later(50);
    rerender({ of: work('b', 100, log) });
    expect(result.current).toMatchObject({ value: 'a', isOld: true });
    later(100);
    // Nothing begins while one change follows the other.
    expect(log).toEqual(['a1']);
    act(() => vi.advanceTimersToNextTimer());
    expect(log).toContain('b2');
    rerender({ of: work('c', 3, log) });
    later(400);
    expect(result.current).toMatchObject({ value: 'c', isOld: false });
    expect(log.filter((step) => step.startsWith('b')).length).toBeLessThan(10);
  });

  it('is done at once for a press that must not take an old one', () => {
    const log: string[] = [];
    const { result, rerender } = renderHook(({ of }) => useLayoutWork(of), { initialProps: { of: work('a', 1, log) } });
    later(50);
    rerender({ of: work('b', 4, log) });
    let pressed: string | null = null;
    act(() => void (pressed = result.current.now()));
    expect(pressed).toBe('b');
    expect(result.current).toMatchObject({ value: 'b', isOld: false });
    // Pressed half way, it does the rest, and nothing of it twice.
    rerender({ of: work('c', 6, log) });
    later(149);
    act(() => vi.advanceTimersToNextTimer());
    expect(log.at(-1)).toBe('c2');
    act(() => void (pressed = result.current.now()));
    later(1000);
    expect(pressed).toBe('c');
    expect(result.current).toMatchObject({ value: 'c', isOld: false });
    expect(log.filter((step) => step.startsWith('c'))).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
  });

  it('says nothing where there is nothing to say, and hands an error to whatever catches the studio’s', () => {
    const { result, rerender } = renderHook(({ of }: { of: (() => InSteps<string>) | null }) => useLayoutWork(of), { initialProps: { of: work('a', 1, []) as (() => InSteps<string>) | null } });
    later(50);
    rerender({ of: null });
    expect(result.current).toMatchObject({ value: null, isOld: false });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rerender({
      of: function* (): InSteps<string> {
        yield;
        throw new Error('no shot');
      },
    });
    expect(() => later(400)).toThrow('no shot');
  });
});
