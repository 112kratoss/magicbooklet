// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { drawnPerson, type DrawnBody } from './fixtures/layout-drawn-body';
import { LAYOUT_JOINT_KEYS } from '@/lib/layout-doc-limits';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
import { GAITS } from '@/vendor/blockout/engine/gaits';

// What a gait word does to a body is written in the drawing code alone, so nothing but the drawn
// body can say it is right. A sitter's legs once went out through the back of the chair, a runner
// and a croucher leaned back, a talker waved behind their own head, and the elbows of everyone who
// walked bent the wrong way. No report could see it.
const PEOPLE = ASSET_CATALOG.filter((asset) => asset.id.startsWith('person.')).map((asset) => asset.id);
const CYCLE = Array.from({ length: 24 }, (_, step) => step / 24);
const SIDES = ['L', 'R'] as const;

describe.each(PEOPLE)('%s', (assetId) => {
  const pose = drawnPerson(assetId);
  const lean = (body: ReturnType<typeof pose>) => body.head.ahead - body.hips.ahead;
  const standing = lean(pose({ gait: 'stand' }));

  it('sits with the knees in front of the seat, the feet under them and on the floor', () => {
    const body = pose({ gait: 'sit' });
    for (const side of SIDES) {
      expect(body.knee[side].ahead - body.hips.ahead).toBeGreaterThan(0.25);
      expect(body.knee[side].up).toBeCloseTo(body.hips.up, 1);
      expect(body.foot[side].ahead).toBeCloseTo(body.knee[side].ahead, 2);
      expect(Math.abs(body.foot[side].up)).toBeLessThan(0.08);
    }
  });

  it('runs and crouches leaning the way they go', () => {
    for (const phase of CYCLE) expect(lean(pose({ gait: 'run', phase, speed: 5 }))).toBeGreaterThan(standing + 0.05);
    expect(lean(pose({ gait: 'crouch' }))).toBeGreaterThan(standing + 0.1);
    for (const phase of CYCLE) expect(lean(pose({ gait: 'crouch', phase, speed: 0.6 }))).toBeGreaterThan(standing + 0.1);
  });

  it.each(['walk', 'jog', 'run'] as const)('bends elbows and knees as a body can, through a whole %s', (gait) => {
    for (const phase of CYCLE) {
      const body = pose({ gait, phase, speed: GAITS[gait].minSpeed });
      for (const side of SIDES) {
        expect(body.elbowBend[side]).toBeGreaterThan(5);
        expect(body.kneeBend[side]).toBeLessThan(1e-6);
      }
      // The arm on one side goes with the leg on the other.
      const stride = body.knee.L.ahead - body.knee.R.ahead;
      if (Math.abs(stride) > 0.05) expect(Math.sign(body.elbow.R.ahead - body.elbow.L.ahead)).toBe(Math.sign(stride));
    }
  });

  it('talks with a hand raised in front, not behind the head', () => {
    for (let time = 0; time < 4; time += 0.25) {
      const body = pose({ gait: 'gesture', time });
      expect(body.hand.R.ahead - body.chest.ahead).toBeGreaterThan(0.15);
      expect(body.elbow.R.ahead - body.chest.ahead).toBeGreaterThan(0.1);
      expect(body.hand.R.up).toBeGreaterThan(body.shoulder.R.up);
      expect(body.elbowBend.R).toBeGreaterThan(5);
    }
  });
});

describe("the signs a pose's joints are drawn with", () => {
  // The notes on `AnimInput.overrides` in builders.ts say these; anything that writes a pose reads them there.
  const pose = drawnPerson('person.man');
  const moves: [string, string, (body: DrawnBody) => number][] = [
    ['shoulderRX', 'the arm goes ahead', (body) => body.hand.R.ahead],
    ['shoulderLX', 'the arm goes ahead', (body) => body.hand.L.ahead],
    ['shoulderRZ', 'the arm goes across the body', (body) => -body.hand.R.right],
    ['shoulderLZ', 'the arm goes across the body', (body) => body.hand.L.right],
    ['elbowR', 'the forearm goes back', (body) => -body.hand.R.ahead],
    ['elbowL', 'the forearm goes back', (body) => -body.hand.L.ahead],
    ['hipLX', 'the leg goes ahead', (body) => body.foot.L.ahead],
    ['hipRX', 'the leg goes ahead', (body) => body.foot.R.ahead],
    ['hipRZ', 'the leg goes across the body', (body) => -body.foot.R.right],
    ['hipLZ', 'the leg goes across the body', (body) => body.foot.L.right],
    ['kneeL', 'the shin folds back', (body) => -body.foot.L.ahead],
    ['kneeR', 'the shin folds back', (body) => -body.foot.R.ahead],
    ['torsoX', 'the back leans back', (body) => -body.head.ahead],
    ['torsoY', 'the chest turns to its left, the right shoulder ahead', (body) => body.shoulder.R.ahead],
    ['torsoZ', 'the body leans to its right', (body) => body.head.right],
    ['headX', 'the chin lifts', (body) => -body.head.ahead],
    ['headY', 'the face turns to its left', (body) => -body.nose.right],
    ['headZ', 'the head tilts to its right', (body) => body.head.right],
    ['bodyPitch', 'the whole body tips onto its back', (body) => -body.head.ahead],
    ['bodyLift', 'the whole body rises', (body) => body.hips.up],
  ];
  it('looks at every joint a pose can carry', () => {
    expect(moves.map(([joint]) => joint).sort()).toEqual([...LAYOUT_JOINT_KEYS].sort());
  });

  it.each(moves)('%s above 0: %s', (joint, _says, measure) => {
    const rest = measure(pose({}));
    expect(measure(pose({ overrides: { [joint]: 0.4 } }))).toBeGreaterThan(rest + 0.02);
    expect(measure(pose({ overrides: { [joint]: -0.4 } }))).toBeLessThan(rest - 0.02);
  });
});
