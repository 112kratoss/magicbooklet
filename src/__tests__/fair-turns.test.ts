import { describe, expect, it } from 'vitest';

import { createFairTurns } from '@/lib/fair-turns';

const soon = () => new Promise<void>((go) => { setTimeout(go, 0); });

describe('work that only so much of goes on at once', () => {
  it('gives somebody who wants one thing done a turn before another’s hundred are through', async () => {
    const inTurn = createFairTurns(3);
    const done: string[] = [];
    let [now, most] = [0, 0];
    const work = (name: string) => async () => {
      most = Math.max(most, now += 1);
      await soon();
      now -= 1;
      done.push(name);
      return name;
    };
    const many = Array.from({ length: 100 }, (_, n) => inTurn('a', work(`a${n}`)));
    const one = inTurn('b', work('b'));
    expect(await one).toBe('b');
    expect(done.length).toBeLessThanOrEqual(6);
    await Promise.all(many);
    expect(done).toHaveLength(101);
    expect(most).toBe(3);
    // Every place is free again.
    await Promise.all(['a', 'b', 'c'].map((who) => inTurn(who, work(who))));
    expect(done).toHaveLength(104);
  });

  it('gives the place on where the work fails', async () => {
    const inTurn = createFairTurns(1);
    const failed = inTurn('a', async () => { await soon(); throw new Error('boom'); });
    const after = inTurn('b', async () => 'after');
    await expect(failed).rejects.toThrow('boom');
    expect(await after).toBe('after');
  });
});
