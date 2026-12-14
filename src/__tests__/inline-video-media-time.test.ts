import { describe, expect, it } from 'vitest';

import { formatMediaTime } from '@/components/inline-video/media-time';

describe('formatMediaTime', () => {
  it('writes minutes and seconds, and hours once there are any', () => {
    expect(formatMediaTime(6)).toBe('0:06');
    expect(formatMediaTime(65)).toBe('1:05');
    expect(formatMediaTime(600)).toBe('10:00');
    expect(formatMediaTime(3600)).toBe('1:00:00');
    expect(formatMediaTime(3723)).toBe('1:02:03');
  });

  it('rounds down, so the time never reads ahead of the picture', () => {
    expect(formatMediaTime(6.99)).toBe('0:06');
    expect(formatMediaTime(59.9)).toBe('0:59');
  });

  it('reads 0:00 for anything that is not a position', () => {
    expect(formatMediaTime(Number.NaN)).toBe('0:00');
    expect(formatMediaTime(Number.POSITIVE_INFINITY)).toBe('0:00');
    expect(formatMediaTime(-3)).toBe('0:00');
    expect(formatMediaTime(0)).toBe('0:00');
  });
});
