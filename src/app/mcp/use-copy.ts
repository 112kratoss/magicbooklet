'use client';

import { useEffect, useRef, useState } from 'react';

type CopyState = 'idle' | 'copied' | 'failed';

/** How long a button shows that the copy worked, as the prompt copy in media details does. */
const COPIED_RESET_MS = 2000;

/** Copies a text and says how it went, for a button that shows it. */
export function useCopy(text: string) {
  const [state, setState] = useState<CopyState>('idle');
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
  }, []);

  async function copy() {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    let next: CopyState = 'failed';
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        next = 'copied';
      }
    } catch {
      next = 'failed';
    }
    setState(next);
    // Only the confirmation goes by itself. The failure tells the person what to do instead, so it
    // stays until the next press, or until the caller clears it.
    if (next === 'copied') resetTimer.current = setTimeout(() => setState('idle'), COPIED_RESET_MS);
  }

  return { state, copy, clear: () => setState('idle') };
}
