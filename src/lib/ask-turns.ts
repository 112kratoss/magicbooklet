/**
 * Turns for asks that are made many at a time: at most so many begin in any stretch of seconds, and the rest wait.
 *
 * The models are asked through one account, which takes twenty requests in ten seconds from everybody together. A
 * fight of eight panels sent twenty asks in one instant, and the look at a 45 second film twenty-one: whoever started
 * something of their own in those seconds could be told that the service is busy (review of PR 1254).
 */

/** Of the account's twenty, what one run or one check takes at the most. */
export const MOST_ASKS = 8;
export const ASKS_WITHIN_MS = 10_000;

export function takeTurns({ most = MOST_ASKS, withinMs = ASKS_WITHIN_MS, now = Date.now, pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }) }: Readonly<{
  most?: number;
  withinMs?: number;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
}> = {}): () => Promise<void> {
  const begun: number[] = [];
  let line = Promise.resolve();
  return () => {
    line = line.then(async () => {
      const wait = begun.length < most ? 0 : begun[begun.length - most] + withinMs - now();
      if (wait > 0) await pause(wait);
      begun.push(now());
    });
    return line;
  };
}
