// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { drawnPerson, type DrawnBody } from './fixtures/layout-drawn-body';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';

// What a motion's name promises, measured on the body the studio draws. The library writes some
// joints one way and the drawing code turns them the other, so a motion can be applied without an
// error and be drawn behind the person. layout-motion-pose.test.ts holds the conversion by its own
// skeleton; this holds what comes out of it by the groups that are drawn.
const pose = drawnPerson('person.man');

function drawn(presetId: string): DrawnBody[] {
  const result = applyLayoutOps(createLayoutDoc(), [
    { op: 'update_shot', shotId: 'sh1', durationS: 20 },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0 },
    { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const marks = (result.doc as LayoutDoc).scenes[0]!.blocking[0]!.tracks[0]!.marks;
  return marks.map((mark) => pose({ gait: mark.gait, overrides: mark.joints }));
}
const most = (bodies: DrawnBody[], measure: (body: DrawnBody) => number) => Math.max(...bodies.map(measure));
const outL = (body: DrawnBody, part: 'hand' | 'foot') => -body[part].L.right;
const outR = (body: DrawnBody, part: 'hand' | 'foot') => body[part].R.right;

describe('a motion does what its name says, as it is drawn', () => {
  it.each(['jab-cross', 'uppercut', 'haymaker', 'shove-two-hands', 'sword-thrust', 'pistol-aim-fire', 'point-ahead', 'clap', 'applause', 'open-door', 'close-door', 'shoot-squirt-gun', 'texting', 'photo-snap', 'typing-seated', 'push-heavy-object', 'pull-heavy-object', 'lift-and-carry', 'basketball-dribble', 'catch-object'])(
    '%s: a hand works in front of the chest',
    (presetId) => {
      expect(most(drawn(presetId), (body) => Math.max(body.hand.L.ahead, body.hand.R.ahead) - body.chest.ahead)).toBeGreaterThan(0.3);
    },
  );

  it.each(['high-kick', 'front-kick', 'front-kick-combo', 'teep-push-kick', 'roundhouse-kick', 'soccer-kick', 'soccer-kicks'])('%s: a foot goes out ahead of the hips', (presetId) => {
    expect(most(drawn(presetId), (body) => Math.max(body.foot.L.ahead, body.foot.R.ahead) - body.hips.ahead)).toBeGreaterThan(0.45);
  });

  it.each(['side-kick', 'low-sweep'])('%s: the foot goes out to its own side', (presetId) => {
    expect(most(drawn(presetId), (body) => Math.max(outL(body, 'foot'), outR(body, 'foot')))).toBeGreaterThan(0.5);
  });

  it.each(['jumping-jacks', 'cartwheel'])('%s: both feet go out, each to its own side', (presetId) => {
    expect(most(drawn(presetId), (body) => Math.min(outL(body, 'foot'), outR(body, 'foot')))).toBeGreaterThan(0.35);
  });

  it.each(['arm-wave', 'goal-celebration', 'blown-back-explosion', 'freefall-flail', 'jumping-jacks', 'fall-backwards'])('%s: the arms are spread', (presetId) => {
    expect(most(drawn(presetId), (body) => outL(body, 'hand') + outR(body, 'hand'))).toBeGreaterThan(0.9);
  });

  it.each(['bow', 'bow-formal', 'laugh-double-over', 'headbang', 'sob-cry', 'kneel-tie-shoe'])('%s: the head goes ahead of the hips', (presetId) => {
    expect(most(drawn(presetId), (body) => body.head.ahead - body.hips.ahead)).toBeGreaterThan(0.25);
  });

  it.each(['fall-backwards', 'stumble-back-fall', 'thrown-backward', 'blown-back-explosion', 'lie-down-sleep'])('%s: ends with the head behind the hips', (presetId) => {
    expect(most(drawn(presetId), (body) => body.hips.ahead - body.head.ahead)).toBeGreaterThan(0.6);
  });

  it('sits with the knees ahead of the hips and the feet under them', () => {
    const seated = drawn('sit-down').at(-1)!;
    for (const side of ['L', 'R'] as const) {
      expect(seated.knee[side].ahead - seated.hips.ahead).toBeGreaterThan(0.25);
      expect(seated.foot[side].ahead - seated.hips.ahead).toBeGreaterThan(0.15);
    }
  });
});

describe('a body bends only the ways it can', () => {
  // Both arms are wound the wrong way round in the library itself, whatever the sign.
  const ODD: Record<string, string> = { 'spin-freeze': 'elbowBend' };

  it.each(MOTION_PRESETS.map((preset) => preset.id))('%s', (presetId) => {
    for (const body of drawn(presetId)) {
      for (const side of ['L', 'R'] as const) {
        if (ODD[presetId] !== 'elbowBend') expect(body.elbowBend[side]).toBeGreaterThan(-6);
        expect(body.kneeBend[side]).toBeLessThan(6);
        // A hand or a foot crosses the middle a little, as in a clap or a cross punch, never far.
        expect(-body.foot[side].right * (side === 'L' ? -1 : 1)).toBeLessThan(0.3);
      }
    }
  });
});
