import { describe, expect, it } from 'vitest';

import { airInk, airIsLines, airMarks } from '@/lib/video-edit-air';
import { VIDEO_EDIT_AIRS, type VideoEditAir } from '@/lib/video-edit-doc';

const stage = { width: 1920, height: 1080 };
const air = (kind: VideoEditAir['kind'], much = 50): VideoEditAir => ({ kind, much });

describe('what is drawn over a shot', () => {
  it.each([...VIDEO_EDIT_AIRS])('is the same at the same moment, in the player and in the file, and more of it is more: %s', (kind) => {
    for (const time of [0, 0.4, 7.25]) {
      const large = airMarks(air(kind), time, stage);
      expect(airMarks(air(kind), time, stage)).toEqual(large);
      // The player's small canvas has the same marks, each where it is in the large one.
      const small = airMarks(air(kind), time, { width: 480, height: 270 });
      expect(small).toHaveLength(large.length);
      small.forEach(({ x, y, wide }, index) => {
        expect(x * 4).toBeCloseTo(large[index].x, 4);
        expect(y * 4).toBeCloseTo(large[index].y, 4);
        expect(wide * 4).toBeCloseTo(large[index].wide, 4);
      });
      expect(large.every(({ x, y, wide, alpha }) => [x, y, wide, alpha].every(Number.isFinite) && wide > 0 && alpha <= 1)).toBe(true);
    }
    expect(airMarks(air(kind, 100), 1, stage).length).toBeGreaterThan(airMarks(air(kind, 10), 1, stage).length * 1.5);
  });

  it('leaves the middle clear where lines run to it, and draws them anew twelve times a second', () => {
    const marks = airMarks(air('rush', 100), 2, stage);
    for (const { x, y, to } of marks) {
      // From outside the picture, to a place well short of its middle.
      expect(Math.abs(x - 960) > 960 || Math.abs(y - 540) > 540).toBe(true);
      expect(Math.hypot((to!.x - 960) / 960, (to!.y - 540) / 540)).toBeGreaterThan(0.35);
    }
    expect(airMarks(air('rush'), 2.04, stage)).toEqual(airMarks(air('rush'), 2, stage));
    expect(airMarks(air('rush'), 2.09, stage)).not.toEqual(airMarks(air('rush'), 2, stage));
  });

  it('falls or hangs without a jump from one picture to the next', () => {
    for (const kind of ['dust', 'embers', 'snow'] as const) {
      const [now, next] = [airMarks(air(kind), 3, stage), airMarks(air(kind), 3 + 1 / 24, stage)];
      const jumps = now.filter(({ x, y }, index) => Math.hypot(next[index].x - x, next[index].y - y) > 40);
      // But for one or two that left the picture and came in at the other side.
      expect(jumps.length).toBeLessThan(now.length * 0.06);
    }
  });

  it('takes a colour for lines alone', () => {
    expect(VIDEO_EDIT_AIRS.filter(airIsLines)).toEqual(['rush', 'streaks']);
    expect(airInk({ kind: 'rush', much: 50, ink: '#000000' })).toBe('#000000');
    expect(airInk({ kind: 'rain', much: 50, ink: '#000000' })).not.toBe('#000000');
  });
});
