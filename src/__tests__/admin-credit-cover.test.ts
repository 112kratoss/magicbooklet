import { describe, expect, it } from 'vitest';

import { judgeCreditCover } from '@/lib/admin-credit-cover';

const judge = (
  held: number,
  heldActive: number,
  credits: number | null,
  episodeLevel: 'ok' | 'low' | 'exhausted' = 'ok',
) => judgeCreditCover({ held, heldActive }, { credits, observedAt: '2026-12-25T04:10:00.000Z', episodeLevel });

describe('whether to recharge Kie', () => {
  it('says to when it holds less than active people do, and by how much', () => {
    expect(judge(50000, 12000, 9000.45)).toEqual({
      held: 50000,
      heldActive: 12000,
      kie: 9000,
      kieReadAt: '2026-12-25T04:10:00.000Z',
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

  it.each(['low', 'exhausted'] as const)('says to when the balance alert is %s, however little is held', (level) => {
    expect(judge(100, 50, 1500, level)).toMatchObject({
      recharge: true,
      verdict: 'The Kie balance is low, though it covers what active people hold.',
    });
  });

  it('counts a balance below zero as short by that much more', () => {
    expect(judge(500, 100, -72.29, 'exhausted')).toMatchObject({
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
});
