// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutActorMark, LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { applyLayoutOps } from '@/lib/layout-ops';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';

// Somebody who is turned after they were given a motion does it the way they face now.

function edited(doc: LayoutDoc, ...ops: LayoutOp[]): LayoutDoc {
  const applied = applyLayoutOps(doc, ops);
  if (!applied.ok) throw new Error(JSON.stringify(applied));
  expect(validateLayoutDoc(applied.doc)).toEqual([]);
  return applied.doc;
}
const man = (headingDeg = 0, more: object = {}): LayoutOp => ({ op: 'add_entity', sceneId: 'sc1', entityId: 'max', assetId: 'person.man', x: 1, z: -2, headingDeg, ...more }) as LayoutOp;
const lasting = (durationS: number): LayoutOp => ({ op: 'update_shot', shotId: 'sh1', durationS });
const play = (presetId: string, startS = 0): LayoutOp => ({ op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['max'], presetId, startS });
const turn = (headingDeg: number, more: object = {}): LayoutOp => ({ op: 'move_entity', entityId: 'max', headingDeg, ...more }) as LayoutOp;
const doing = (presetId: string, startS = 0, headingDeg = 0): LayoutDoc => edited(createLayoutDoc(), man(headingDeg), lasting(8), play(presetId, startS));

const marksOf = (doc: LayoutDoc, id = 'max'): LayoutActorMark[] => doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === id)?.marks ?? [];

/** Where somebody is and which way they face, four times a second, in turns that do not wind up. */
function seen(doc: LayoutDoc, id = 'max') {
  const scene = doc.scenes[0]!;
  const evaluator = new ShotEvaluator(scene, scene.shots[0]!);
  return Array.from({ length: 33 }, (_, step) => {
    const state = evaluator.evaluate(step / 4).entities.find((one) => one.entityId === id)!;
    return [state.position.x, state.position.y, state.position.z, Math.cos(state.heading), Math.sin(state.heading), ...Object.values(state.joints ?? {})];
  });
}
function expectAlike(one: number[][], other: number[][]): void {
  one.forEach((state, step) => state.forEach((value, nth) => expect(Math.abs(value - other[step]![nth]!), `step ${step}, ${nth}`).toBeLessThan(0.004)));
}

describe('somebody turned after they were given a motion', () => {
  it.each(MOTION_PRESETS.map(({ id }) => id))('%s: is as one given it the way they face now, and turned back is as before', (id) => {
    const doc = doing(id);
    const turned = edited(doc, turn(90));
    expectAlike(seen(turned), seen(doing(id, 0, 90)));
    expect(marksOf(edited(turned, turn(0)))).toEqual(marksOf(doc));
  });

  it('is so for one that starts later, moved at the same time, and over many turns', () => {
    const doc = doing('crawl', 3);
    expectAlike(seen(edited(doc, turn(-130))), seen(doing('crawl', 3, -130)));
    const there = edited(doc, turn(45, { x: 3, z: 1 }));
    expectAlike(seen(there), seen(edited(createLayoutDoc(), man(45, { x: 3, z: 1 }), lasting(8), play('crawl', 3))));
    const round = [30, 75, 120, 180, -120, -60, 10, 0].reduce((at, heading) => edited(at, turn(heading)), doc);
    expect(marksOf(round)).toEqual(marksOf(doc));
  });

  it.each(['crawl', 'soccer-kick', 'leap-gap', 'combat-roll', 'fall-backwards'])('%s: what they do where it left them turns with it, and where they go from there does not', (id) => {
    const alone = doing(id);
    const { time, position } = marksOf(alone).at(-1)!;
    const later = (after: number, mark: object): LayoutOp => ({ op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: time + after, ...mark } }) as LayoutOp;
    const doc = edited(alone, lasting(20), later(2, { x: position.x, z: position.z, gait: 'sit' }), later(4, { x: position.x + 0.1, z: position.z, gait: 'stand', faceHeadingDeg: 30 }), later(8, { x: 5, z: 5, gait: 'walk' }));
    const turned = edited(doc, turn(90));
    const own = marksOf(turned).filter((mark) => !mark.keepFacing);
    const left = marksOf(turned).filter((mark) => mark.keepFacing && !mark.fallen).at(-1)!.position;
    expect(own.map((mark) => Math.hypot(mark.position.x - left.x, mark.position.z - left.z) < 0.11)).toEqual([true, true, false]);
    expect(own[1]!.arriveHeading! * (180 / Math.PI)).toBeCloseTo(120);
    expect(own[2]).toEqual(marksOf(doc).at(-1));
    // Turned back they are as before; a facing somebody was told is kept to a millionth.
    const facings = (of: LayoutDoc) => marksOf(of).map((mark) => ({ ...mark, arriveHeading: mark.arriveHeading === undefined ? null : Math.round(mark.arriveHeading * 1e5) }));
    expect(facings(edited(turned, turn(0)))).toEqual(facings(doc));
  });

  it('leaves alone where they were told to walk, before it and after it', () => {
    const doc = edited(
      createLayoutDoc(),
      man(),
      lasting(8),
      play('push-ups', 4),
      lasting(20),
      { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: 1.5, x: 2, z: -2, gait: 'walk' } },
      { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: 14, x: 4, z: 0, gait: 'walk', faceHeadingDeg: 20 } },
    );
    const turned = edited(doc, turn(90));
    const walked = (one: LayoutDoc) => marksOf(one).filter((mark) => !mark.keepFacing);
    expect(walked(turned)).toEqual(walked(doc));
    const down = (one: LayoutDoc) => marksOf(one).filter((mark) => mark.keepFacing && !mark.fallen).map((mark) => mark.arriveHeading! * (180 / Math.PI));
    expect(down(doc).every((facing) => Math.abs(facing) < 0.1)).toBe(true);
    expect(down(turned).every((facing) => Math.abs(facing - 90) < 0.1)).toBe(true);
    // What gets them up off the floor is worked out from it again.
    expect(marksOf(turned).filter((mark) => mark.fallen).length).toBe(marksOf(doc).filter((mark) => mark.fallen).length);
    expect(marksOf(edited(turned, turn(0)))).toEqual(marksOf(doc));
  });

  it.each(['fight', 'dance', 'chase'] as const)('leaves a %s as it is', (kind) => {
    const doc = edited(createLayoutDoc(), man(), { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: 2.5, z: -2 } as LayoutOp, lasting(8), { op: 'choreograph_entities', shotId: 'sh1', entityIds: ['max', 'ana'], kind, seed: 3 });
    for (const id of ['max', 'ana']) {
      expect(marksOf(edited(doc, { op: 'move_entity', entityId: id, headingDeg: 77 }), id)).toEqual(marksOf(doc, id));
    }
  });
});
