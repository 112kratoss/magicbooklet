import { describe, expect, it } from 'vitest';

import { takeTurns } from '@/lib/ask-turns';

describe('turns for asks that are made many at a time', () => {
  it('begin no more than eight in any ten seconds, in the order they came', async () => {
    let clock = 0;
    const turn = takeTurns({ now: () => clock, pause: async (ms) => { clock += ms; } });
    const begun: Array<[number, number]> = [];
    await Promise.all(Array.from({ length: 21 }, async (_, index) => { await turn(); begun.push([index, clock]); }));
    expect(begun.map(([index]) => index)).toEqual(Array.from({ length: 21 }, (_, index) => index));
    expect(begun.map(([, at]) => at)).toEqual([...Array(8).fill(0), ...Array(8).fill(10_000), ...Array(5).fill(20_000)]);
    for (const [, from] of begun) expect(begun.filter(([, at]) => at >= from && at < from + 10_000).length).toBeLessThanOrEqual(8);
  });

  it('let one begin at once when those before it are long gone', async () => {
    let clock = 0;
    const waits: number[] = [];
    const turn = takeTurns({ most: 2, withinMs: 100, now: () => clock, pause: async (ms) => { waits.push(ms); clock += ms; } });
    await turn(); await turn();
    clock = 40;
    await turn();
    expect(waits).toEqual([60]);
    clock = 500;
    await turn();
    expect(waits).toEqual([60]);
  });
});
