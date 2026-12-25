import { useEffect } from 'react';

import { useAppForeground } from '@/lib/app-foreground';

const EVERY_MS = 5_000;
/** Two minutes: the server makes a cover within about one, and a failed one says so. */
export const PROJECT_COVER_TRIES = 24;

/**
 * A project's final cut is a fresh upload, so its cover is still being made when a publish lands on
 * the creator's posts (owner, 2026-12-23). Until it is here their first page is read again, and the
 * picture takes the plate's place by itself.
 */
export function useProjectCoverRefresh(isWaiting: boolean, refresh: () => Promise<unknown>) {
  const inFront = useAppForeground(isWaiting);
  const reads = isWaiting && inFront;
  useEffect(() => {
    if (!reads) return undefined;
    let left = PROJECT_COVER_TRIES;
    const timer = setInterval(() => {
      left -= 1;
      if (left === 0) clearInterval(timer);
      void refresh().catch(() => undefined);
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [reads, refresh]);
}
