// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { FACE_HEAD_LIMITS } from '@/lib/layout-face';
import { layeredJoints } from '@/vendor/blockout/engine/evaluate';
import type { PoseBeat } from '@/vendor/blockout/engine/types';

// A pose that lies over what the marks do. That a layout with none plays as it always did is held
// by layout-saved-playback.test.ts, on layouts stored before there were layers.

describe('a pose over a pose', () => {
  const beats: PoseBeat[] = [
    { time: 1, over: 0.5, joints: { headY: 0.4 } },
    { time: 3, over: 1, joints: { headX: 0.2 } },
  ];
  const at = (t: number, body?: Record<string, number>) => layeredJoints(body, { face: beats }, t);

  it('gives the very same pose back where it says nothing', () => {
    const body = { elbowL: 1 };
    expect(at(0.2, body)).toBe(body);
    expect(at(0.2)).toBeUndefined();
    expect(layeredJoints(body, {}, 1)).toBe(body);
    expect(layeredJoints(body, { face: undefined }, 1)).toBe(body);
  });

  it('arrives from rest, is held, and gives way to the next', () => {
    expect(at(0.75)!.headY).toBeCloseTo(0.2, 9);
    expect(at(1)).toEqual({ headY: 0.4 });
    expect(at(1.9)).toEqual({ headY: 0.4 });
    expect(at(2.5)).toEqual({ headY: 0.2, headX: 0.1 });
    expect(at(3)).toEqual({ headX: 0.2 });
    expect(at(99)).toEqual({ headX: 0.2 });
  });

  it('adds to the body and leaves the body it was given alone', () => {
    const body = { headY: 0.1, elbowL: 1 };
    expect(at(1, body)).toEqual({ headY: 0.5, elbowL: 1 });
    expect(body).toEqual({ headY: 0.1, elbowL: 1 });
  });

  it('puts one layer over another', () => {
    expect(layeredJoints(undefined, { face: beats, hands: [{ time: 0, over: 0, joints: { headY: 0.1, elbowL: 2 } }] }, 1)).toEqual({ headY: 0.5, elbowL: 2 });
  });

  it('turns a head the body has turned already no further than a neck goes, and leaves what the marks say', () => {
    const turn = (body: number, over: number) => layeredJoints({ headY: body }, { face: [{ time: 0, over: 0, joints: { headY: over } }] }, 1)!.headY;
    expect(turn(0.8, 1.4)).toBe(FACE_HEAD_LIMITS.headY);
    expect(turn(-0.8, -1.4)).toBe(-FACE_HEAD_LIMITS.headY);
    expect(turn(0.5, -0.2)).toBeCloseTo(0.3);
    // A blow may turn it further by itself: a face neither adds to that nor takes it away.
    expect(turn(1.9, 0.5)).toBe(1.9);
    for (const [joint, most] of Object.entries(FACE_HEAD_LIMITS)) expect(layeredJoints({ [joint]: most }, { face: [{ time: 0, over: 0, joints: { [joint]: most } }] }, 1)![joint], joint).toBe(most);
  });
});
