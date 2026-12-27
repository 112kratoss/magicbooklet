import { describe, expect, it } from 'vitest';

import { judgeCreditCover } from '@/lib/admin-credit-cover';

const NOW = new Date('2026-12-25T05:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 60 * 60 * 1000).toISOString();

const judge = (
  held: number,
  heldActive: number,
  credits: number | null,
  { level = 'ok', age = 1 }: { level?: 'ok' | 'low' | 'exhausted'; age?: number } = {},
) => judgeCreditCover(
  { held, heldActive },
  { credits, observedAt: credits === null ? null : hoursAgo(age), episodeLevel: level },
  NOW,
);

describe('whether to recharge Kie', () => {
  it('says to when it holds less than active people do, and by how much', () => {
    expect(judge(50000, 12000, 9000.45)).toEqual({
      held: 50000,
      heldActive: 12000,
      kie: 9000,
      kieReadAt: hoursAgo(1),
      recharge: true,
      verdict: 'Kie is 3,000 credits short of what active people hold.',
    });
  });

  it('does not ask to cover the people who are gone, and says it does not', () => {
    expect(judge(50000, 9000, 9000)).toMatchObject({
      recharge: false,
      verdict: 'Kie covers everything active people hold. It is 41,000 short of everyone’s.',
    });
    expect(judge(9000, 100, 9000)).toMatchObject({ recharge: false, verdict: 'Kie covers everything people hold.' });
  });

  it('says to when the balance alert is open, however little is held', () => {
    expect(judge(100, 50, 1500, { level: 'low' })).toMatchObject({
      recharge: true,
      verdict: 'The Kie balance is low, though it covers what active people hold.',
    });
  });

  it.each([9000, null])('says Kie refuses runs when it does, whatever was last read (%s)', (credits) => {
    expect(judge(500, 100, credits, { level: 'exhausted' })).toMatchObject({
      recharge: true,
      verdict: 'Kie is refusing new generations until it is recharged.',
    });
  });

  it('counts a balance below zero as short by that much more', () => {
    expect(judge(500, 100, -72.29, { level: 'low' })).toMatchObject({
      kie: -73,
      verdict: 'Kie is 173 credits short of what active people hold.',
    });
  });

  it('gives no verdict without a reading', () => {
    expect(judge(500, 100, null)).toMatchObject({
      kie: null,
      recharge: null,
      verdict: 'The Kie balance could not be read. Look at it on Kie’s own site.',
    });
  });

  it('never says there is enough on an old reading, which the checks carry forward while they fail', () => {
    expect(judge(5000, 5000, 9000, { age: 2.4 })).toMatchObject({ recharge: false });
    for (const age of [2.6, 96]) {
      expect(judge(5000, 5000, 9000, { age })).toMatchObject({
        kie: 9000,
        recharge: null,
        verdict: 'The last reading of the Kie balance is out of date. Look at it on Kie’s own site.',
      });
    }
  });

  it('still says to recharge on one that was already short, and that it is old', () => {
    expect(judge(5000, 5000, 4000, { age: 96 })).toMatchObject({
      recharge: true,
      verdict: 'Kie was 1,000 credits short of what active people hold at its last reading, which is out of date.',
    });
  });
});
