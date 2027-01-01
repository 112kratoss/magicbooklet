import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_STOCK } from '@/lib/video-edit-doc';
import { STOCK_RATE, STOCK_SECONDS, makeStock } from '@/lib/video-edit-stock';

const peakOf = (side: Float32Array): { at: number; height: number } => side.reduce((best, value, index) => (Math.abs(value) > best.height ? { at: index / STOCK_RATE, height: Math.abs(value) } : best), { at: 0, height: 0 });
const powerOf = (side: Float32Array, from: number, to: number): number => {
  const part = side.subarray(Math.round(from * STOCK_RATE), Math.round(to * STOCK_RATE));
  return Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / Math.max(1, part.length));
};

describe('the editor’s own sounds', () => {
  const made = new Map(VIDEO_EDIT_STOCK.map((name) => [name, makeStock(name)]));

  it.each([...VIDEO_EDIT_STOCK])('%s is as long as it says, is heard, does not tear, and ends in silence', (name) => {
    const [left, right] = made.get(name)!;
    expect(left.length).toBe(Math.round(STOCK_SECONDS[name] * STOCK_RATE));
    expect(right.length).toBe(left.length);
    for (const side of [left, right]) {
      expect(side.every(Number.isFinite)).toBe(true);
      expect(peakOf(side).height).toBeLessThanOrEqual(0.9);
      expect(peakOf(side).height).toBeGreaterThan(0.25);
      expect(Math.abs(side[side.length - 1])).toBeLessThan(0.02);
      // No weight on one side of nothing, which would click where it begins and ends.
      expect(Math.abs(side.reduce((sum, value) => sum + value, 0) / side.length)).toBeLessThan(0.03);
    }
  });

  it('is the same sound every time', () => {
    expect([...makeStock('glitch')[0].slice(0, 4000)]).toEqual([...made.get('glitch')![0].slice(0, 4000)]);
  });

  it('strikes at once where it is a stroke, swells where it is air, and rises where it is a riser', () => {
    for (const name of ['hit', 'pop', 'click', 'tick', 'ding'] as const) expect(peakOf(made.get(name)![0]).at, name).toBeLessThan(0.06);
    for (const name of ['whoosh', 'swish'] as const) {
      const long = STOCK_SECONDS[name];
      const { at } = peakOf(made.get(name)![0]);
      expect(at / long, name).toBeGreaterThan(0.2);
      expect(at / long, name).toBeLessThan(0.8);
    }
    const [riser] = made.get('riser')!;
    const quarters = [0, 1, 2, 3].map((index) => powerOf(riser, (index * 2.5) / 4, ((index + 1) * 2.5) / 4));
    expect([...quarters].sort((a, b) => a - b)).toEqual(quarters);
    const [heart] = made.get('heart')!;
    expect(powerOf(heart, 0.3, 0.4)).toBeGreaterThan(powerOf(heart, 0.2, 0.29) * 2);
  });
});
