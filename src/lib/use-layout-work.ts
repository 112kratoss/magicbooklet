'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { allAtOnce, type InSteps } from './layout-in-steps';

/** A change is followed by another while something is dragged or typed: the work begins once it has been quiet for so long, milliseconds. */
const QUIET_MS = 150;
/** How much of a frame it may take before the page has its turn. */
const SLICE_MS = 8;

interface Worked<T> {
  of: () => InSteps<T>;
  value: T;
}

/**
 * Something the studio says of the layout that takes long to work out: once for a change and never
 * while drawing, a few milliseconds at a time, and left where it is when the layout changes again.
 *
 * `work` is the same function for as long as what it is made of has not changed (`useMemo`), and null
 * where there is nothing to say. Until the new value is there, `value` is the one before and `isOld`
 * says so. `now()` is for a press that must not take an old one: it does the rest at once.
 */
export function useLayoutWork<T>(work: (() => InSteps<T>) | null): { value: T | null; isOld: boolean; now(): T | null } {
  const [worked, setWorked] = useState<Worked<T> | null>(null);
  const [failed, setFailed] = useState<{ of: () => InSteps<T>; error: unknown } | null>(null);
  const running = useRef<{ of: () => InSteps<T>; steps: InSteps<T> } | null>(null);
  /** What a press has finished: there is nothing left of it to do bit by bit. */
  const pressed = useRef<(() => InSteps<T>) | null>(null);
  const isFirst = worked === null;

  useEffect(() => {
    if (!work) return;
    let timer: ReturnType<typeof setTimeout>;
    const slice = () => {
      if (pressed.current === work) return;
      const steps = (running.current ??= { of: work, steps: work() }).steps;
      const until = performance.now() + SLICE_MS;
      try {
        do {
          const step = steps.next();
          if (step.done) {
            running.current = null;
            setWorked({ of: work, value: step.value });
            return;
          }
        } while (performance.now() < until);
      } catch (error) {
        running.current = null;
        setFailed({ of: work, error });
        return;
      }
      timer = setTimeout(slice, 0);
    };
    timer = setTimeout(slice, isFirst ? 0 : QUIET_MS);
    return () => {
      clearTimeout(timer);
      running.current = null;
    };
    // Whether it is the first is read as the work begins: its own end is no reason to begin again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work]);

  const now = useCallback((): T | null => {
    if (!work) return null;
    if (worked?.of === work) return worked.value;
    const value = allAtOnce(running.current?.of === work ? running.current.steps : work());
    running.current = null;
    pressed.current = work;
    setWorked({ of: work, value });
    return value;
  }, [work, worked]);

  // As if it had been worked out while drawing: whatever catches the studio's errors catches this one.
  if (work && failed?.of === work) throw failed.error;
  return { value: work && worked ? worked.value : null, isOld: work !== null && worked !== null && worked.of !== work, now };
}
