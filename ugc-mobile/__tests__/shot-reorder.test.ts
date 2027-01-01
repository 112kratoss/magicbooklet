import { describe, expect, it } from 'vitest';

import { movedPlaces, placeOfHeldShot, shotPlaces, shotScrolledTo, shotScrollStep } from '@/lib/shot-reorder';

/** Moving a shot in the app's project editor (owner, 2026-12-23), as arithmetic. */

const STEP = 70;

describe('the places of the shots', () => {
  const places = shotPlaces([{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }]);

  it('makes room for a shot moved later, and earlier, and leaves the rest', () => {
    expect(movedPlaces(places, 'a', 2)).toEqual({ a: 2, b: 0, c: 1, d: 3 });
    expect(movedPlaces(places, 'd', 1)).toEqual({ a: 0, b: 2, c: 3, d: 1 });
  });

  it('answers the same places where nothing moves, or for a shot that is not there', () => {
    expect(movedPlaces(places, 'b', 1)).toBe(places);
    expect(movedPlaces(places, 'gone', 0)).toBe(places);
  });
});

describe('the place under the finger', () => {
  it('takes the next place a little past the middle, so a finger resting there does not flick the rows', () => {
    expect(placeOfHeldShot(STEP + STEP / 2 + 3, STEP, 10, 1)).toBe(1);
    expect(placeOfHeldShot(STEP + STEP / 2 + 5, STEP, 10, 1)).toBe(2);
    // On the way back the row it has just taken holds as firmly.
    expect(placeOfHeldShot(STEP * 2 - STEP / 2 - 3, STEP, 10, 2)).toBe(2);
    expect(placeOfHeldShot(STEP * 2 - STEP / 2 - 5, STEP, 10, 2)).toBe(1);
  });

  it('jumps several rows at once, and stays in the list', () => {
    expect(placeOfHeldShot(STEP * 7, STEP, 10, 1)).toBe(7);
    expect(placeOfHeldShot(STEP * 30, STEP, 10, 1)).toBe(9);
    expect(placeOfHeldShot(-STEP * 3, STEP, 10, 4)).toBe(0);
  });
});

describe('the page under a held shot', () => {
  const height = 600;
  const middle = 300;

  it('stands still until the finger nears its head or its foot, then goes that way, faster the nearer', () => {
    expect(shotScrollStep(middle, middle, height, 16)).toBe(0);
    expect(shotScrollStep(96, middle, height, 16)).toBe(0);
    expect(shotScrollStep(60, middle, height, 16)).toBeLessThan(0);
    expect(shotScrollStep(540, middle, height, 16)).toBeGreaterThan(0);
    expect(shotScrollStep(590, middle, height, 16)).toBeGreaterThan(shotScrollStep(540, middle, height, 16));
    // Past the page's edge it goes no faster.
    expect(shotScrollStep(900, middle, height, 16)).toBe(shotScrollStep(height, middle, height, 16));
  });

  it('does not run off at once with a shot picked up inside an edge', () => {
    expect(shotScrollStep(560, 560, height, 16)).toBe(0);
    expect(shotScrollStep(580, 560, height, 16)).toBeGreaterThan(0);
    // The way back out stands still again.
    expect(shotScrollStep(530, 560, height, 16)).toBe(0);
    expect(shotScrollStep(40, 40, height, 16)).toBe(0);
  });

  it('goes as far in two short frames as in one long one, and nowhere on a page not measured', () => {
    expect(shotScrollStep(580, middle, height, 16) * 2).toBeCloseTo(shotScrollStep(580, middle, height, 32));
    expect(shotScrollStep(580, middle, 0, 16)).toBe(0);
  });

  // It went on to the page's own ends, and the shot, which stops with its list, left the finger.
  it('goes on only while the end of the list on that side is out of sight', () => {
    const list = { top: 500, height: 1000 };
    expect(shotScrolledTo(700, 20, list, height)).toBe(720);
    expect(shotScrolledTo(905, 20, list, height)).toBe(500 + 1000 + 8 - height);
    expect(shotScrolledTo(700, -20, list, height)).toBe(680);
    expect(shotScrolledTo(495, -20, list, height)).toBe(500 - 8);
    // An end in sight already, however far in, moves nothing, and brings nothing back.
    expect(shotScrolledTo(1100, 20, list, height)).toBe(1100);
    expect(shotScrolledTo(300, -20, list, height)).toBe(300);
    expect(shotScrolledTo(700, 0, list, height)).toBe(700);
  });
});
