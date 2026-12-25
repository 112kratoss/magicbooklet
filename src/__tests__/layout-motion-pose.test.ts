// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { bodyPoints, mannequinRig, type Joints } from '@/lib/layout-mannequin';
import { drawnJoints, groundedPose } from '@/lib/layout-motion-pose';
import { applyLayoutOps } from '@/lib/layout-ops';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';

// The motion library's bends, turned the right way as a motion is put on the timeline. The person
// faces -z, so what is in front of them is below 0. Every pose here is read from the marks
// `apply_motion_preset` stored, through the skeleton the drawing code shares.

const person = { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0 };
const rig = mannequinRig('person.man');

function applied(presetId: string): { joints: Joints; y: number; time: number }[] {
  const result = applyLayoutOps(createLayoutDoc(), [
    { op: 'update_shot', shotId: 'sh1', durationS: 20 },
    person,
    { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const marks = (result.doc as LayoutDoc).scenes[0]!.blocking[0]!.tracks[0]!.marks;
  return marks.filter((mark) => mark.joints).map((mark) => ({ joints: mark.joints!, y: mark.position.y, time: mark.time }));
}
const points = (presetId: string) => applied(presetId).map((pose) => ({ ...pose, at: bodyPoints(rig, pose.joints) }));
const lowest = ({ at, y }: ReturnType<typeof points>[number]): number =>
  y + Math.min(...[at.foot, at.knee, at.hand, at.elbow].flatMap((pair) => [pair.L.y, pair.R.y]), at.pelvis.y - 0.1 * rig.s, at.chest.y - 0.1 * rig.s, at.head.y - rig.headR);

/** Written again in layout-motions-own.ts, and held by the body as it is drawn in layout-motions-own.test.ts. */
const OWN = ['crawl-fast-military', 'slide-under', 'low-sweep'];
const IDS = MOTION_PRESETS.map((preset) => preset.id);

describe('a motion of the library, put on the timeline', () => {
  it.each(['jab-cross', 'point-ahead', 'clap', 'grapple-shove', 'open-door', 'shoot-squirt-gun', 'applause'])('%s: the hands work in front of the person', (presetId) => {
    const reach = Math.min(...points(presetId).flatMap(({ at }) => [at.hand.L.z - at.chest.z, at.hand.R.z - at.chest.z]));
    expect(reach).toBeLessThan(-0.35);
  });

  it.each(['high-kick', 'roundhouse-kick', 'front-kick-combo'])('%s: the foot goes out in front, at hip height', (presetId) => {
    const kick = points(presetId).flatMap(({ at }) => [at.foot.L, at.foot.R]).sort((a, b) => a.z - b.z)[0]!;
    expect(kick.z).toBeLessThan(-0.5);
    expect(kick.y).toBeGreaterThan(0.6);
  });

  it.each(['bow', 'bow-formal', 'laugh-double-over', 'headbang'])('%s: the person bends forward', (presetId) => {
    expect(Math.min(...points(presetId).map(({ at }) => at.head.z - at.pelvis.z))).toBeLessThan(-0.25);
  });

  // Out: away from the middle, on the limb's own side. Until 2026-12-24 these crossed the body.
  const rest = bodyPoints(rig, {});
  const out = (presetId: string, part: 'hand' | 'foot', side: 'L' | 'R'): number[] => points(presetId).map(({ at }) => at[part][side].x * Math.sign(rest[part][side].x));
  it.each([
    ['jumping-jacks', 'foot', 0.3],
    ['jumping-jacks', 'hand', 0.4],
    ['goal-celebration', 'hand', 0.4],
    ['cartwheel', 'foot', 0.4],
  ] as const)('%s: each %s goes out to its own side', (presetId, part, farther) => {
    for (const side of ['L', 'R'] as const) expect(Math.max(...out(presetId, part, side)), side).toBeGreaterThan(farther);
  });
  it.each([
    ['side-kick', 'foot', 0.5],
    ['low-sweep', 'foot', 0.5],
    ['arm-wave', 'hand', 0.4],
    ['wave', 'hand', 0.3],
  ] as const)('%s: a %s goes out to its own side', (presetId, part, farther) => {
    expect(Math.max(...out(presetId, part, 'L'), ...out(presetId, part, 'R'))).toBeGreaterThan(farther);
  });
  // But a sweep, which goes across.
  it.each(IDS.filter((id) => id !== 'low-sweep'))('%s: no foot crosses the body', (presetId) => {
    expect(Math.min(...out(presetId, 'foot', 'L'), ...out(presetId, 'foot', 'R'))).toBeGreaterThan(-0.05);
  });

  it('sits with the thighs forward, the feet on the floor and the seat at a chair’s height', () => {
    const seated = points('sit-down').at(-1)!;
    expect(seated.at.knee.L.z).toBeLessThan(seated.at.pelvis.z - 0.3);
    expect(seated.at.knee.R.z).toBeLessThan(seated.at.pelvis.z - 0.3);
    expect(Math.min(seated.at.foot.L.y, seated.at.foot.R.y)).toBeCloseTo(0, 1);
    expect(seated.at.pelvis.y).toBeGreaterThan(0.35);
    expect(seated.at.pelvis.y).toBeLessThan(0.65);
  });

  it('lays someone who falls on the ground, not at the height of their hips', () => {
    for (const presetId of ['stumble-back-fall', 'lie-down-sleep', 'trip-and-fall-flat', 'thrown-backward']) {
      expect(points(presetId).at(-1)!.at.pelvis.y, presetId).toBeLessThan(0.45);
    }
  });

  it.each(IDS.filter((id) => !OWN.includes(id)))('%s: never in the floor, and on it unless the motion leaps', (presetId) => {
    for (const pose of points(presetId)) {
      expect(lowest(pose)).toBeGreaterThan(-0.02);
      if (pose.y < 0.005) expect(lowest(pose)).toBeLessThan(0.02);
    }
  });

  it('does push-ups with the body in one line, off the hands', () => {
    for (const { at } of points('push-ups')) {
      expect(Math.abs(at.head.y - at.foot.L.y)).toBeLessThan(0.75);
      expect(at.foot.L.z - at.head.z).toBeGreaterThan(1.3);
    }
    // Up on straight arms, the hands and the toes are both on the floor.
    const up = points('push-ups')[0]!;
    expect(up.y + up.at.hand.L.y).toBeCloseTo(0, 1);
    expect(up.y + up.at.foot.L.y).toBeCloseTo(0, 1);
  });

  it('keeps a leap in the air', () => {
    expect(Math.max(...points('jump').map(lowest))).toBeGreaterThan(0.5);
  });
});

describe('a pose of the library in the drawing code’s signs', () => {
  it('turns arms, back, nod and the limbs out to the side, and leaves twists, sideways bends of the back and head, and knees', () => {
    expect(drawnJoints({ shoulderLX: -1, shoulderRX: -0.9, elbowL: 1.1, elbowR: 1.2, torsoX: 0.3, headX: 0.1, torsoY: 0.4, shoulderRZ: 0.2, hipLZ: 0.6, torsoZ: 0.1, headZ: 0.2, kneeL: 0.5 })).toEqual({
      shoulderLX: 1, shoulderRX: 0.9, elbowL: -1.1, elbowR: -1.2, torsoX: -0.3, headX: -0.1, torsoY: 0.4, shoulderRZ: -0.2, hipLZ: -0.6, torsoZ: 0.1, headZ: 0.2, kneeL: 0.5,
    });
  });

  it('turns a leg that works alone, and leaves two that are bent together', () => {
    expect(drawnJoints({ hipLX: -1.4, kneeL: 0.2 })).toMatchObject({ hipLX: 1.4, kneeL: 0.2 });
    expect(drawnJoints({ hipLX: 1.1, hipRX: 1, kneeL: 1.6, kneeR: 1.5 })).toMatchObject({ hipLX: 1.1, hipRX: 1 });
  });

  it('writes no -0, which a stored layout would give back as 0', () => {
    expect(Object.is(drawnJoints({ torsoX: 0 }).torsoX, 0)).toBe(true);
  });

  it('puts a squat on its feet and leaves a pose that stands as it is', () => {
    const squat = groundedPose('person.man', { hipLX: 1.1, hipRX: 1.1, kneeL: 1.8, kneeR: 1.8 }, 0);
    expect(squat.bodyLift).toBeLessThan(-0.15);
    const standing = { shoulderLX: 1 };
    expect(groundedPose('person.man', standing, 0)).toBe(standing);
  });
});
