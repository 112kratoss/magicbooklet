/**
 * Work that only so much of may go on at once, whoever it is for, with its places given out in turn: each
 * time one is free it goes to the next of those who wait, not to whoever asked first. Somebody who wants
 * one thing done waits for a turn, and not until all of another's thousand are done. Portable.
 */
export function createFairTurns(atOnce: number): <T>(who: string, work: () => Promise<T>) => Promise<T> {
  let going = 0;
  /** What each of them waits for, the one whose turn is next first. */
  const waiting = new Map<string, Array<() => void>>();
  const giveUpPlace = () => {
    const next = waiting.entries().next();
    if (next.done) {
      going -= 1;
      return;
    }
    const [who, theirs] = next.value;
    const go = theirs.shift();
    // To the back of the row, where there is more of theirs.
    waiting.delete(who);
    if (theirs.length > 0) waiting.set(who, theirs);
    go?.();
  };
  return async (who, work) => {
    if (going < atOnce) going += 1;
    else {
      await new Promise<void>((go) => {
        const theirs = waiting.get(who);
        if (theirs) theirs.push(go);
        else waiting.set(who, [go]);
      });
    }
    try {
      return await work();
    } finally {
      giveUpPlace();
    }
  };
}
