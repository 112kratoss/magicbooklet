// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutActorMark, LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { turnedWith } from '@/lib/layout-motion-play';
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
    // The way they were told to look is a way in the room.
    expect(own[1]!.arriveHeading! * (180 / Math.PI)).toBeCloseTo(30);
    expect(own[2]).toEqual(marksOf(doc).at(-1));
    expect(marksOf(edited(turned, turn(0)))).toEqual(marksOf(doc));
  });

  it('look where they were told to after it, whichever way they are turned', () => {
    const doc = edited(doing('wave'), lasting(12), { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: 10, x: 1, z: -2, gait: 'stand', faceHeadingDeg: -90 } } as LayoutOp);
    expect(marksOf(edited(doc, turn(180))).at(-1)).toEqual(marksOf(doc).at(-1));
  });

  // Those whose last marks are the furthest apart, or on the ground.
  it.each(['crawl', 'blown-back-explosion', 'goal-celebration', 'ledge-shimmy', 'dive-roll', 'dragged-by-feet', 'crawl-fast-military'])('%s: sat down at a mark of the motion itself, or stopped in the middle of it, they stay on its way', (id) => {
    const alone = doing(id);
    const last = marksOf(alone).at(-1)!;
    const sat = edited(alone, { op: 'update_mark', shotId: 'sh1', entityId: 'max', markId: last.id, gait: 'sit' } as LayoutOp);
    const [before, after] = marksOf(alone).filter((mark) => mark.keepFacing).slice(2, 4) as [LayoutActorMark, LayoutActorMark];
    const halfway = (axis: 'x' | 'z') => Math.round((before.position[axis] + after.position[axis]) * 500) / 1000;
    const middle = { x: halfway('x'), z: halfway('z') };
    const stopped = edited(alone, { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: (before.time + after.time) / 2, ...middle, gait: 'stand' } } as LayoutOp);
    for (const doc of [sat, stopped]) {
      const turned = edited(doc, turn(90));
      const steps = (of: LayoutDoc) => marksOf(of).slice(1).map((mark, nth) => Math.hypot(mark.position.x - marksOf(of)[nth]!.position.x, mark.position.z - marksOf(of)[nth]!.position.z));
      steps(turned).forEach((step, nth) => expect(step, `step ${nth}`).toBeCloseTo(steps(doc)[nth]!, 2));
      expect(marksOf(edited(turned, turn(0)))).toEqual(marksOf(doc));
    }
  });

  it.each([10, 90, 180])('stay on the chair they were told to sit on, turned to %i', (heading) => {
    const alone = doing('crawl');
    const { time, position: { x, z } } = marksOf(alone).at(-1)!;
    const doc = edited(
      alone,
      lasting(20),
      { op: 'add_entity', sceneId: 'sc1', entityId: 'seat', assetId: 'furniture.chair', x, z } as LayoutOp,
      { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: time + 6, x, z, gait: 'sit' } } as LayoutOp,
    );
    expect(marksOf(edited(doc, turn(heading))).at(-1)).toEqual(marksOf(doc).at(-1));
  });

  const sitting = (assetId: string, markId: string, headingDeg = 90, more: object = {}): LayoutOp[] => [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'thing', assetId, x: 1, z: -2, headingDeg, ...more } as LayoutOp,
    { op: 'update_mark', shotId: 'sh1', entityId: 'max', markId, gait: 'sit' } as LayoutOp,
  ];

  it('turns on the seat they were sat down on, and not where they were told a way to sit', () => {
    const alone = doing('wave');
    const last = marksOf(alone).at(-1)!;
    const doc = edited(alone, ...sitting('furniture.chair', last.id));
    expect(last.arriveHeading).toBe(0);
    expect(marksOf(edited(doc, turn(90))).at(-1)).toMatchObject({ gait: 'sit', position: last.position, arriveHeading: expect.closeTo(Math.PI / 2, 5) });
    const told = edited(doc, { op: 'update_mark', shotId: 'sh1', entityId: 'max', markId: last.id, faceHeadingDeg: 45 } as LayoutOp);
    expect(marksOf(edited(told, turn(90))).at(-1)).toEqual(marksOf(told).at(-1));
  });

  // It was so on all furniture, within all the ground it takes.
  it.each([['furniture.rug', 0], ['furniture.desk', 0], ['furniture.chandelier', 0], ['furniture.couch', 1.1]])('lies where it fell, on or by a %s', (assetId, beside) => {
    const alone = doing('trip-and-fall-flat');
    const { time, position: { x, z } } = marksOf(alone).at(-1)!;
    const lies = { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: time + 2, x, z, gait: 'lie' } } as LayoutOp;
    const doc = edited(alone, lasting(20), { op: 'add_entity', sceneId: 'sc1', entityId: 'thing', assetId, x: x + beside, z } as LayoutOp, lies);
    const fell = marksOf(edited(doc, turn(90))).filter((mark) => mark.keepFacing).at(-1)!.position;
    expect(marksOf(edited(doc, turn(90))).at(-1)!.position).toEqual(fell);
    expect(Math.hypot(fell.x - x, fell.z - z)).toBeGreaterThan(0.5);
  });

  it.each([['a stage', { x: 10, y: 0.5, z: 8 }, false], ['a kerb', { x: 2, y: 0.15, z: 1 }, false], ['a bench', { x: 2, y: 0.45, z: 1 }, true]] as const)('lies on what was built where it is a seat: %s', (_, size, isSeat) => {
    const alone = doing('trip-and-fall-flat');
    const { time, position: { x, z } } = marksOf(alone).at(-1)!;
    const lies = { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: time + 2, x, z, gait: 'lie' } } as LayoutOp;
    const doc = edited(alone, lasting(20), { op: 'build_object', sceneId: 'sc1', entityId: 'thing', x, z, parts: [{ shape: 'box', size }] } as LayoutOp, lies);
    const turned = marksOf(edited(doc, turn(90)));
    const fell = turned.filter((mark) => mark.keepFacing).at(-1)!.position;
    expect(turned.at(-1)!.position).toEqual(isSeat ? marksOf(doc).at(-1)!.position : fell);
    expect(Math.hypot(fell.x - x, fell.z - z)).toBeGreaterThan(0.5);
  });

  // As it is drawn, turned as it stands, and not only near its middle.
  it.each([['furniture.couch', 'sit', 0.7, 0, 0], ['furniture.couch', 'lie', 0, 0.7, 90], ['prop.bench', 'sit', 0.65, 0, 0], ['furniture.bed', 'lie', 0.5, 0.4, 0]])('stays at the end of a %s, to %s', (assetId, gait, beside, along, headingDeg) => {
    const alone = doing('dive-roll');
    const { time, position: { x, z } } = marksOf(alone).at(-1)!;
    const doc = edited(alone, lasting(20), { op: 'add_entity', sceneId: 'sc1', entityId: 'thing', assetId, x: x + beside, z: z + along, headingDeg } as LayoutOp, { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: time + 2, x, z, gait } } as LayoutOp);
    expect(marksOf(edited(doc, turn(90))).at(-1)!.position).toEqual(marksOf(doc).at(-1)!.position);
  });

  it.each(['crawl', 'tackle-lunge', 'dive-roll'])('%s: takes along two that were put in between the same two of its marks', (id) => {
    const alone = doing(id);
    const own = marksOf(alone).filter((mark) => mark.keepFacing);
    own.slice(1, 8).forEach((after, nth) => {
      const before = own[nth]!;
      const on = (share: number): LayoutOp => {
        const at = (axis: 'x' | 'z') => before.position[axis] + (after.position[axis] - before.position[axis]) * share;
        return { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: before.time + (after.time - before.time) * share, x: at('x'), z: at('z'), gait: 'stand' } } as LayoutOp;
      };
      const doc = edited(alone, on(0.3), on(0.6));
      const steps = (of: LayoutDoc) => marksOf(of).slice(1).map((mark, step) => Math.hypot(mark.position.x - marksOf(of)[step]!.position.x, mark.position.z - marksOf(of)[step]!.position.z));
      steps(edited(doc, turn(90))).forEach((step, at) => expect(step, `after mark ${nth}, step ${at}`).toBeCloseTo(steps(doc)[at]!, 2));
    });
  });

  it('walks between two motions to where it was told to, and what is near is so for the size they had', () => {
    const mark = (time: number, x: number, more: object = {}) => ({ id: `m${time}`, time, position: { x, y: 0, z: 0 }, gait: 'stand', hold: 0, easeIn: 0, easeOut: 0, ...more }) as LayoutActorMark;
    const own = { keepFacing: true, arriveHeading: 0 };
    const marks = [mark(0, 0, own), mark(1, 0.4, own), mark(3, 3, { gait: 'walk' }), mark(5, 6, own), mark(6, 6.1, { gait: 'sit' })];
    const turned = turnedWith(marks, { x: 0, y: 0, z: 0 }, Math.PI / 2, 1, () => false);
    expect(turned.map(({ position: { x, z } }) => [x, z])).toEqual([[0, 0], [0, -0.4], [3, 0], [0, -6], [0, -6.1]]);
    // Three times as large, a mark 0.3 m off is where they already are; told their size in the same breath, it is the size they had.
    const large = edited(createLayoutDoc(), man(0, { scale: 3 }), lasting(8), play('wave'), lasting(20), { op: 'add_mark', shotId: 'sh1', entityId: 'max', mark: { time: 12, x: 1.3, z: -2, gait: 'sit' } } as LayoutOp);
    expect(marksOf(edited(large, turn(90, { scale: 1 }))).at(-1)!.position).toMatchObject({ x: 1, z: -2.3 });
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
