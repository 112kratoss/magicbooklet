import { describe, expect, it } from 'vitest';

import { STILL_RATE, stillFor, stillTrims } from '@/lib/video-edit-still';

// How much each picture of a real clip differs from the one before it, a twenty-fourth of a second at
// a time from its first. Clips filmed on this site; only these numbers of them are kept.
const HOLDS_THEN_MOVES = [
  0.1, 0.3, 0.2, 0.2, 0.2, 0.3, 0.3, 0.3, 0.2, 0.2, 0.2, 0.2, 0.3, 0.6, 0.5, 0.4, 0.3, 0.2, 0.2, 0.3, 0.2, 0.2, 0.2, 0.2, 0.2, 0.3, 0.2, 5.8, 11.2, 10.3,
  3.9, 9.9, 6.9, 9.3, 7.6, 9, 11.7, 15, 12.9, 15.2, 17.3, 18.4, 19.5, 20.9, 18.8, 20.7, 21.2, 22, 21, 22.6, 21.5, 21.9, 21.2, 19.7, 18.9, 20.4, 16.9, 17.2, 16.9, 14.8,
];
// Filmed from a sheet of pictures: the sheet for 23 pictures, then the first shot, which is calm.
const HOLDS_A_SHEET_THEN_CUTS = [
  0, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.3, 0.1, 0.4, 77.2, 0.8, 0.3, 0.9, 0.2, 0.2, 0.9,
  0.1, 0.1, 1.2, 0.1, 0.1, 1.1, 0.1, 0.1, 1.2, 0.1, 0.1, 1.2, 0.1, 0.1, 1.1, 0.1, 0.1, 1.7, 0.1, 0.1, 1.4, 0.1, 0.1, 4.2, 0.1, 2.3, 0.2, 2.2, 0.1, 1.4,
];
const MOVES_AT_ONCE = [
  1.1, 17.2, 19.3, 12.8, 4.1, 6.7, 2.4, 5.8, 1.3, 6.7, 2.5, 8.8, 0.7, 7.5, 0.9, 7.3, 1, 7.1, 1.7, 10, 1.4, 11.3, 2.6, 13.7, 0.7, 12.3, 2.6, 15.1, 1.5, 13.9,
  0.8, 16.6, 1.1, 12.4, 1.2, 50.7, 1.6, 22.3, 17.2, 24.4, 2.8, 28.2, 24.4, 22.4, 20.8, 25.8, 16.1, 29.3, 3.7, 25.8, 22.9, 13.3, 6.8, 1.5, 0.8, 0.7, 0.4, 0.4, 0.5, 0.7,
];
const calm = (each: number) => Array.from({ length: 60 }, (_, index) => each * (index % 3 === 0 ? 1 : 0.3));

describe('a clip that holds its first picture', () => {
  it('is known by when it starts to move', () => {
    expect(stillFor(HOLDS_THEN_MOVES)).toEqual({ seconds: 27 / STILL_RATE, cut: false });
  });

  it('is known by the cut that ends it, to the picture', () => {
    // Twenty-four pictures of the sheet, and into the one after them.
    expect(stillFor(HOLDS_A_SHEET_THEN_CUTS)).toEqual({ seconds: 24.5 / STILL_RATE, cut: true });
  });

  it('is not one that moves at once, nor one that is calm throughout', () => {
    expect(stillFor(MOVES_AT_ONCE)).toBeNull();
    expect(stillFor(calm(0.6))).toBeNull();
    expect(stillFor(calm(0))).toBeNull();
    expect(stillFor([])).toBeNull();
    // Too short to see.
    expect(stillFor([0.1, 0.1, 0.2, ...HOLDS_THEN_MOVES.slice(27)])).toBeNull();
  });
});

describe('the trim that takes a hold out', () => {
  const long = 6;
  const start = { seconds: 27 / 24, cut: false };

  it('leaves a moment before the movement, and nothing at all of another picture', () => {
    const moving = stillTrims({ start, end: null }, { in: 0.042, out: 6, long });
    expect(moving.in!.to).toBeCloseTo(27 / 24 - 0.08);
    expect(moving.in!.held).toBeCloseTo(27 / 24 - 0.08 - 0.042);
    expect(moving.out).toBeNull();
    expect(stillTrims({ start: { seconds: 1, cut: true }, end: null }, { in: 0, out: 6, long }).in).toEqual({ held: 1, to: 1 });
  });

  it('is measured from the clip’s own end for a hold there', () => {
    const { out } = stillTrims({ start: null, end: { seconds: 1, cut: false } }, { in: 0, out: 6, long });
    expect(out!.to).toBeCloseTo(5.08);
    expect(out!.held).toBeCloseTo(0.92);
  });

  it('is offered for what is still in the film only, and never for all of a shot', () => {
    expect(stillTrims({ start, end: null }, { in: 1, out: 6, long }).in).toBeNull();
    expect(stillTrims({ start, end: null }, { in: 0, out: 1.1, long }).in).toBeNull();
    expect(stillTrims({ start: null, end: { seconds: 1, cut: false } }, { in: 0, out: 5, long }).out).toBeNull();
    expect(stillTrims({ start: null, end: { seconds: 1, cut: false } }, { in: 5, out: 6, long }).out).toBeNull();
    // A picture has no length of its own.
    expect(stillTrims({ start: null, end: { seconds: 1, cut: false } }, { in: 0, out: 4, long: 0 }).out).toBeNull();
  });
});
