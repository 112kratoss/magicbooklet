// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { crownOf } from '@/lib/layout-mannequin';
import { applyLayoutOps, type LayoutApplyResult } from '@/lib/layout-ops';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// The editor selects one mark on the timeline and drags it. For that a mark has to stay the same
// mark while it moves: its id is its name, and no edit to it or around it changes that name. The
// Phase 0 prototype renumbered a track's marks by time after every change, so dragging the second
// mark past the third swapped their ids under the editor's selection. Ids are now kept for the
// life of a mark and never given to another: each track, and each shot's camera, stores the
// highest number it has given out (`markSeq`), and a new mark takes the next. The count is in the
// document, so the same operations still give the same bytes, and a selection, an undo entry and
// a stored revision that name a mark go on meaning that mark.

const ok = (result: LayoutApplyResult): LayoutDoc => {
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const refusal = (doc: LayoutDoc, ops: unknown[]): string => {
  const result = applyLayoutOps(doc, ops);
  if (result.ok) throw new Error('expected a refusal');
  return result.errors.map((error) => `${error.index} ${error.path ?? ''} ${error.message}`).join(' | ');
};

const trackOf = (doc: LayoutDoc, entityId = 'a') =>
  doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === entityId);
const marksOf = (doc: LayoutDoc, entityId = 'a') => trackOf(doc, entityId)?.marks ?? [];
const idsAndTimes = (doc: LayoutDoc, entityId = 'a') => marksOf(doc, entityId).map((mark) => [mark.id, mark.time]);
const cameraOf = (doc: LayoutDoc) => doc.scenes[0]!.shots[0]!.camera.marks;
const cameraIdsAndTimes = (doc: LayoutDoc) => cameraOf(doc).map((mark) => [mark.id, mark.time]);

const mark = (time: number, x: number, extra: Record<string, unknown> = {}) => ({
  op: 'add_mark',
  shotId: 'sh1',
  entityId: 'a',
  mark: { time, x, z: 0, gait: 'walk', ...extra },
});
const key = (time: number, x: number, extra: Record<string, unknown> = {}) => ({
  op: 'add_camera_mark',
  shotId: 'sh1',
  mark: { time, x, y: 1.6, z: 8, panDeg: 0, tiltDeg: 0, ...extra },
});

/** A person at x = -4 with marks at 0, 2, 4 and 6 s, and a camera with keys at 0, 3 and 6 s. */
const staged = (): LayoutDoc =>
  ok(
    applyLayoutOps(createLayoutDoc(), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.woman', x: -4, z: 0, label: 'Ana' },
      mark(2, -2),
      mark(4, 0),
      mark(6, 2),
      key(0, -3),
      key(3, 0),
      key(6, 3),
    ]),
  );

describe("a subject's marks keep their ids", () => {
  it('names them in the order they were made', () => {
    expect(idsAndTimes(staged())).toEqual([
      ['a.m1', 0],
      ['a.m2', 2],
      ['a.m3', 4],
      ['a.m4', 6],
    ]);
  });

  it('retiming a mark past its neighbour moves it in the list and changes no id', () => {
    const doc = ok(
      applyLayoutOps(staged(), [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m2', time: 5 }]),
    );
    expect(idsAndTimes(doc)).toEqual([
      ['a.m1', 0],
      ['a.m3', 4],
      ['a.m2', 5],
      ['a.m4', 6],
    ]);
    // It is the same mark: it is still the one at x = -2.
    expect(marksOf(doc).find((candidate) => candidate.id === 'a.m2')!.position.x).toBe(-2);
  });

  it('a mark added between two others takes the next number, not a place in the count', () => {
    const doc = ok(applyLayoutOps(staged(), [mark(3, -1)]));
    expect(idsAndTimes(doc)).toEqual([
      ['a.m1', 0],
      ['a.m2', 2],
      ['a.m5', 3],
      ['a.m3', 4],
      ['a.m4', 6],
    ]);
  });

  it('a mark added at a time that has one takes its place and its id', () => {
    const doc = ok(applyLayoutOps(staged(), [mark(4, 1, { gait: 'run' })]));
    expect(idsAndTimes(doc)).toEqual(idsAndTimes(staged()));
    expect(marksOf(doc)[2]).toMatchObject({ id: 'a.m3', gait: 'run', position: { x: 1, y: 0, z: 0 } });
  });

  it('removing a mark leaves the others as they were', () => {
    const doc = ok(applyLayoutOps(staged(), [{ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m3' }]));
    expect(idsAndTimes(doc)).toEqual([
      ['a.m1', 0],
      ['a.m2', 2],
      ['a.m4', 6],
    ]);
  });

  it('shifting the timing and moving the entity change no id', () => {
    const shifted = ok(
      applyLayoutOps(staged(), [{ op: 'shift_marks', shotId: 'sh1', entityId: 'a', byS: 1, fromS: 2 }]),
    );
    expect(idsAndTimes(shifted)).toEqual([
      ['a.m1', 0],
      ['a.m2', 3],
      ['a.m3', 5],
      ['a.m4', 7],
    ]);
    const moved = ok(applyLayoutOps(staged(), [{ op: 'move_entity', entityId: 'a', x: 0 }]));
    expect(idsAndTimes(moved)).toEqual(idsAndTimes(staged()));
    expect(marksOf(moved).map((candidate) => candidate.position.x)).toEqual([0, 2, 4, 6]);
  });

  it('replacing the whole track names the new marks after every number the track has used', () => {
    const doc = ok(
      applyLayoutOps(staged(), [
        {
          op: 'set_marks',
          shotId: 'sh1',
          entityId: 'a',
          marks: [
            { time: 5, x: 1, z: 0, gait: 'walk' },
            { time: 0, x: -4, z: 0, gait: 'stand' },
          ],
        },
      ]),
    );
    expect(idsAndTimes(doc)).toEqual([
      ['a.m5', 0],
      ['a.m6', 5],
    ]);
    expect(trackOf(doc)!.markSeq).toBe(6);
  });

  it('a number never comes back: the highest mark was removed, and the next mark takes a new one', () => {
    const doc = ok(
      applyLayoutOps(staged(), [{ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m4' }, mark(7, 3)]),
    );
    expect(idsAndTimes(doc).at(-1)).toEqual(['a.m5', 7]);
    expect(trackOf(doc)!.markSeq).toBe(5);
  });

  it('nor after every mark is removed: the track stays, empty, and keeps its count', () => {
    let doc = staged();
    for (const markId of ['a.m4', 'a.m3', 'a.m2', 'a.m1']) {
      doc = ok(applyLayoutOps(doc, [{ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId }]));
    }
    expect(trackOf(doc)).toEqual({ entityId: 'a', marks: [], markSeq: 4 });
    expect(idsAndTimes(ok(applyLayoutOps(doc, [mark(0, -4), mark(3, 0)])))).toEqual([
      ['a.m5', 0],
      ['a.m6', 3],
    ]);
  });

  it('the count is in the document, so two runs of the same operations give the same bytes', () => {
    const ops = [{ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m3' }, mark(5, 1), key(4, 1)];
    const once = serializeLayoutDoc(ok(applyLayoutOps(staged(), ops)));
    expect(serializeLayoutDoc(ok(applyLayoutOps(staged(), ops)))).toBe(once);
    expect(once).toContain('"markSeq": 5');
  });

  it("the count ends with its owner: an entity made again under a removed one's id starts at 1", () => {
    const doc = ok(
      applyLayoutOps(staged(), [
        { op: 'remove_entity', entityId: 'a' },
        { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0 },
        mark(2, 1),
      ]),
    );
    expect(idsAndTimes(doc)).toEqual([
      ['a.m1', 0],
      ['a.m2', 2],
    ]);
  });

  it('a list that has used every number refuses a new mark, and says so', () => {
    const spent = staged();
    trackOf(spent)!.markSeq = 999_999;
    expect(refusal(spent, [mark(7, 3)])).toMatch(/has named 999999 marks/);
  });
});

describe('update_mark changes one mark', () => {
  const update = (fields: Record<string, unknown>, doc = staged()) =>
    applyLayoutOps(doc, [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m3', ...fields }]);
  const third = (doc: LayoutDoc) => marksOf(doc).find((candidate) => candidate.id === 'a.m3')!;

  it('moves it, and only it', () => {
    const doc = ok(update({ x: 1, z: -2, y: 0.5 }));
    expect(third(doc).position).toEqual({ x: 1, y: 0.5, z: -2 });
    expect(marksOf(doc).filter((candidate) => candidate.id !== 'a.m3')).toEqual(
      marksOf(staged()).filter((candidate) => candidate.id !== 'a.m3'),
    );
  });

  it('sets its gait, hold, easing, facing and path, and clears the facing and the path with null', () => {
    const shaped = ok(
      update({ gait: 'jog', holdS: 0.5, easeIn: 0, easeOut: 1, faceHeadingDeg: 90, via: [{ x: -1, z: -1 }] }),
    );
    expect(third(shaped)).toMatchObject({
      gait: 'jog',
      hold: 0.5,
      easeIn: 0,
      easeOut: 1,
      via: [{ x: -1, y: 0, z: -1 }],
    });
    expect(third(shaped).arriveHeading).toBeCloseTo(Math.PI / 2, 12);
    const cleared = third(ok(update({ faceHeadingDeg: null, via: null }, shaped)));
    expect(cleared.arriveHeading).toBeUndefined();
    expect(cleared.via).toBeUndefined();
    expect(third(ok(update({ via: [] }, shaped))).via).toBeUndefined();
  });

  it('keeps the pose a motion preset gave the mark', () => {
    const posed = ok(
      applyLayoutOps(staged(), [{ op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId: 'wave' }]),
    );
    const target = marksOf(posed).find((candidate) => candidate.joints && candidate.time > 0)!;
    const doc = ok(
      applyLayoutOps(posed, [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: target.id, holdS: 0.2 }]),
    );
    expect(marksOf(doc).find((candidate) => candidate.id === target.id)!.joints).toEqual(target.joints);
  });

  it('refuses a time another mark holds, a time past the shot, a mark that is not there, and no change at all', () => {
    expect(refusal(staged(), [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m3', time: 6 }])).toMatch(
      /0 time "a" already has a mark at 6 s/,
    );
    expect(refusal(staged(), [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m3', time: 9 }])).toMatch(
      /past the end of shot "sh1"/,
    );
    expect(refusal(staged(), [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m9', x: 1 }])).toMatch(
      /0 markId "a" has no mark "a\.m9"/,
    );
    expect(refusal(staged(), [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m3' }])).toMatch(
      /nothing to change/,
    );
    expect(refusal(staged(), [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'sh1.c1', x: 1 }])).toMatch(
      /a mark id is/,
    );
  });

  it('refuses a move that would need more than 1.5 times a sprint, and leaves the document as it was', () => {
    const doc = staged();
    const before = serializeLayoutDoc(doc);
    expect(refusal(doc, [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m3', x: 60 }])).toMatch(
      /^0 scenes\[0\]\.blocking\[0\]\.tracks\[0\]\.marks\[2\] .*13\.5 m\/s this asset can do/,
    );
    expect(serializeLayoutDoc(doc)).toBe(before);
  });

  it('retiming the first mark later leaves the entity waiting where it was placed', () => {
    const doc = ok(
      applyLayoutOps(staged(), [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m1', time: 1 }]),
    );
    expect(
      marksOf(doc).map((candidate) => [candidate.id, candidate.time, candidate.gait, candidate.position.x]),
    ).toEqual([
      ['a.m5', 0, 'stand', -4],
      ['a.m1', 1, 'stand', -4],
      ['a.m2', 2, 'walk', -2],
      ['a.m3', 4, 'walk', 0],
      ['a.m4', 6, 'walk', 2],
    ]);
  });
});

describe('remove_mark removes one mark', () => {
  const remove = (markId: string, doc = staged()) =>
    applyLayoutOps(doc, [{ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId }]);

  it('the entity then travels straight between the marks either side', () => {
    const scene = ok(remove('a.m3')).scenes[0]!;
    // One leg now, from x = -2 at 2 s to x = 2 at 6 s: its ends are where they were, and its
    // half-way point at 4 s is x = 0, where the removed mark used to hold it.
    const at = (t: number) => new ShotEvaluator(scene, scene.shots[0]!).evaluate(t).entities[0]!.position.x;
    expect(at(2)).toBeCloseTo(-2, 6);
    expect(at(6)).toBeCloseTo(2, 6);
    expect(at(4)).toBeCloseTo(0, 6);
  });

  it('removing the last mark leaves an empty track, and the entity stands where it was placed', () => {
    let doc = staged();
    for (const markId of ['a.m4', 'a.m3', 'a.m2']) doc = ok(remove(markId, doc));
    expect(idsAndTimes(doc)).toEqual([['a.m1', 0]]);
    doc = ok(remove('a.m1', doc));
    expect(doc.scenes[0]!.blocking[0]!.tracks).toEqual([{ entityId: 'a', marks: [], markSeq: 4 }]);
    expect(doc.scenes[0]!.entities[0]!.transform.position).toEqual({ x: -4, y: 0, z: 0 });
    // The engine plays an empty track as it plays none: the entity is where it was placed, all shot long.
    const scene = doc.scenes[0]!;
    const played = new ShotEvaluator(scene, scene.shots[0]!).evaluate(4);
    expect(played.entities.find((entity) => entity.entityId === 'a')!.position).toMatchObject({ x: -4, z: 0 });
  });

  it('removing the mark at 0 s puts the start back where the entity was placed', () => {
    // Start the walk somewhere else than the placed position, then remove that start.
    const elsewhere = ok(applyLayoutOps(staged(), [mark(0, -8, { gait: 'stand' })]));
    expect(marksOf(elsewhere)[0]).toMatchObject({ id: 'a.m1', position: { x: -8 } });
    const doc = ok(remove('a.m1', elsewhere));
    // It is still the entity's start mark, so it keeps its id: no number is spent on it.
    expect(marksOf(doc)[0]).toMatchObject({ id: 'a.m1', time: 0, gait: 'stand', position: { x: -4, y: 0, z: 0 } });
    expect(trackOf(doc)!.markSeq).toBe(trackOf(elsewhere)!.markSeq);
  });

  it('refuses a mark that is not there', () => {
    expect(refusal(staged(), [{ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m7' }])).toMatch(
      /0 markId "a" has no mark "a\.m7"/,
    );
  });
});

describe("the camera's keys keep their ids", () => {
  it('names them in the order they were made, and a retime changes no id', () => {
    expect(cameraIdsAndTimes(staged())).toEqual([
      ['sh1.c1', 0],
      ['sh1.c2', 3],
      ['sh1.c3', 6],
    ]);
    const doc = ok(applyLayoutOps(staged(), [{ op: 'update_camera_mark', shotId: 'sh1', markId: 'sh1.c1', time: 4 }]));
    expect(cameraIdsAndTimes(doc)).toEqual([
      ['sh1.c2', 3],
      ['sh1.c1', 4],
      ['sh1.c3', 6],
    ]);
  });

  it("a key added between two others takes the next number, and one at a taken time takes that key's id", () => {
    expect(cameraIdsAndTimes(ok(applyLayoutOps(staged(), [key(1, -2)])))).toEqual([
      ['sh1.c1', 0],
      ['sh1.c4', 1],
      ['sh1.c2', 3],
      ['sh1.c3', 6],
    ]);
    const replaced = ok(applyLayoutOps(staged(), [key(3, 1, { focalLengthMm: 85 })]));
    expect(cameraIdsAndTimes(replaced)).toEqual(cameraIdsAndTimes(staged()));
    expect(cameraOf(replaced)[1]).toMatchObject({ id: 'sh1.c2', focalLength: 85, position: { x: 1, y: 1.6, z: 8 } });
  });

  it('frame_subject in add_mark mode keeps the ids too, and in replace mode names its key anew', () => {
    const framing = { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a'], size: 'MS' };
    const added = ok(applyLayoutOps(staged(), [{ ...framing, mode: 'add_mark', atS: 3 }]));
    expect(cameraIdsAndTimes(added)).toEqual(cameraIdsAndTimes(staged()));
    const replaced = ok(applyLayoutOps(staged(), [framing]));
    expect(cameraIdsAndTimes(replaced)).toEqual([['sh1.c4', 0]]);
    expect(replaced.scenes[0]!.shots[0]!.camera.markSeq).toBe(4);
  });

  it("a removed key's number is not given to the next key, even after the camera is cleared", () => {
    const cleared = ok(applyLayoutOps(staged(), [{ op: 'set_camera_marks', shotId: 'sh1', marks: [] }]));
    expect(cleared.scenes[0]!.shots[0]!.camera).toMatchObject({ marks: [], markSeq: 3 });
    expect(cameraIdsAndTimes(ok(applyLayoutOps(cleared, [key(1, 0)])))).toEqual([['sh1.c4', 1]]);
  });

  it('a shot that copies another camera gets keys of its own, counted from 1', () => {
    const doc = ok(
      applyLayoutOps(staged(), [
        { op: 'remove_camera_mark', shotId: 'sh1', markId: 'sh1.c2' },
        key(2, 0),
        { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS: 8, copyCameraFrom: 'sh1' },
      ]),
    );
    expect(cameraIdsAndTimes(doc)).toEqual([
      ['sh1.c1', 0],
      ['sh1.c4', 2],
      ['sh1.c3', 6],
    ]);
    const copy = doc.scenes[0]!.shots[1]!.camera;
    expect(copy.marks.map((candidate) => [candidate.id, candidate.time])).toEqual([
      ['sh2.c1', 0],
      ['sh2.c2', 2],
      ['sh2.c3', 6],
    ]);
    expect(copy.markSeq).toBe(3);
  });

  it('and leaves out the keys past its own end', () => {
    // Nobody moves here, so a 4 s shot of the scene is allowed; the 6 s key has no place in it.
    const cameraOnly = ok(applyLayoutOps(createLayoutDoc(), [key(0, -3), key(3, 0), key(6, 3)]));
    const doc = ok(
      applyLayoutOps(cameraOnly, [
        { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS: 4, copyCameraFrom: 'sh1' },
      ]),
    );
    expect(doc.scenes[0]!.shots[1]!.camera.marks.map((candidate) => [candidate.id, candidate.time])).toEqual([
      ['sh2.c1', 0],
      ['sh2.c2', 3],
    ]);
  });
});

describe('a shot is never shorter than the blocking it films', () => {
  // Shots of a scene share one blocking. The marks of staged() run to 6 s.
  it('create_shot refuses a shorter shot, as update_shot does, and takes one as long', () => {
    const create = (durationS?: number) => [
      { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', ...(durationS === undefined ? {} : { durationS }) },
    ];
    expect(refusal(staged(), create(4))).toMatch(/0 durationS the scene's marks run to 6 s/);
    expect(refusal(staged(), [{ op: 'update_shot', shotId: 'sh1', durationS: 4 }])).toMatch(
      /0 durationS marks run to 6 s/,
    );
    expect(ok(applyLayoutOps(staged(), create(6))).scenes[0]!.shots[1]!.duration).toBe(6);
    expect(ok(applyLayoutOps(staged(), create())).scenes[0]!.shots[1]!.duration).toBe(8);
  });

  it('the default 8 s is refused too when the marks run past it', () => {
    const long = ok(
      applyLayoutOps(staged(), [{ op: 'update_shot', shotId: 'sh1', durationS: 12 }, mark(11, 4, { gait: 'run' })]),
    );
    expect(refusal(long, [{ op: 'create_shot', sceneId: 'sc1', shotId: 'sh2' }])).toMatch(/run to 11 s/);
  });
});

describe('update_camera_mark changes one key', () => {
  const update = (fields: Record<string, unknown>, doc = staged()) =>
    applyLayoutOps(doc, [{ op: 'update_camera_mark', shotId: 'sh1', markId: 'sh1.c2', ...fields }]);
  const second = (doc: LayoutDoc) => cameraOf(doc).find((candidate) => candidate.id === 'sh1.c2')!;

  it('moves it without turning it, and turns it without moving it', () => {
    const moved = second(ok(update({ x: 2, y: 3, z: 10 })));
    expect(moved).toMatchObject({ position: { x: 2, y: 3, z: 10 }, pan: 0, tilt: 0 });
    const turned = second(ok(update({ panDeg: 30 })));
    expect(turned.position).toEqual({ x: 0, y: 1.6, z: 8 });
    expect(turned.pan).toBeCloseTo(Math.PI / 6, 12);
    expect(turned.tilt).toBe(0);
    expect(second(ok(update({ tiltDeg: -10 }))).tilt).toBeCloseTo(-Math.PI / 18, 12);
  });

  it('sets the roll, the lens, the hold and the easing', () => {
    const changed = second(ok(update({ rollDeg: 15, focalLengthMm: 50, holdS: 1, easeIn: 0, easeOut: 0.5 })));
    expect(changed).toMatchObject({ focalLength: 50, hold: 1, easeIn: 0, easeOut: 0.5 });
    expect(changed.roll).toBeCloseTo(Math.PI / 12, 12);
  });

  it("aims at a subject from where the key now is, at where the subject is at the key's time", () => {
    // Ana is at x = -1 at 3 s (half way from -2 at 2 s to 0 at 4 s). All of her fits in the frame there, so the aim is at
    // the middle of her, from the ground to her crown, which a step of her walk raises by 2 cm.
    const aimed = second(ok(update({ x: -1, z: 5, lookAt: { entityId: 'a' } })));
    expect(aimed.pan).toBeCloseTo(0, 6);
    expect(aimed.tilt).toBeCloseTo(Math.atan2((crownOf('person.woman') + 0.02) / 2 - 1.6, 5), 6);
    // Through a longer lens given with it, it is higher up on her.
    expect(second(ok(update({ x: -1, z: 5, lookAt: { entityId: 'a' }, focalLengthMm: 85 }))).tilt).toBeGreaterThan(aimed.tilt + 0.05);
    const atPoint = second(ok(update({ lookAt: { x: 8, y: 1.6, z: 8 } })));
    expect(atPoint.pan).toBeCloseTo(-Math.PI / 2, 6);
    expect(atPoint.tilt).toBeCloseTo(0, 6);
  });

  it('refuses both ways of aiming at once, a taken time, a time past the shot, a key that is not there', () => {
    const lookAt = { entityId: 'a' };
    expect(
      refusal(staged(), [{ op: 'update_camera_mark', shotId: 'sh1', markId: 'sh1.c2', lookAt, panDeg: 10 }]),
    ).toMatch(/not both/);
    expect(refusal(staged(), [{ op: 'update_camera_mark', shotId: 'sh1', markId: 'sh1.c2', time: 6 }])).toMatch(
      /0 time shot "sh1" already has a camera key at 6 s/,
    );
    expect(refusal(staged(), [{ op: 'update_camera_mark', shotId: 'sh1', markId: 'sh1.c2', time: 8.5 }])).toMatch(
      /past the end/,
    );
    expect(refusal(staged(), [{ op: 'update_camera_mark', shotId: 'sh1', markId: 'sh1.c9', x: 1 }])).toMatch(
      /0 markId shot "sh1" has no camera key "sh1\.c9"/,
    );
    expect(refusal(staged(), [{ op: 'update_camera_mark', shotId: 'sh1', markId: 'sh1.c2' }])).toMatch(
      /nothing to change/,
    );
    expect(refusal(staged(), [{ op: 'update_camera_mark', shotId: 'sh1', markId: 'sh1.c2', y: 0 }])).toMatch(/y/);
  });
});

describe('remove_camera_mark removes one key', () => {
  it('leaves the others, and the last one leaves the shot with no keys', () => {
    let doc = ok(applyLayoutOps(staged(), [{ op: 'remove_camera_mark', shotId: 'sh1', markId: 'sh1.c2' }]));
    expect(cameraIdsAndTimes(doc)).toEqual([
      ['sh1.c1', 0],
      ['sh1.c3', 6],
    ]);
    for (const markId of ['sh1.c1', 'sh1.c3'])
      doc = ok(applyLayoutOps(doc, [{ op: 'remove_camera_mark', shotId: 'sh1', markId }]));
    expect(cameraOf(doc)).toEqual([]);
  });

  it('refuses a key that is not there', () => {
    expect(refusal(staged(), [{ op: 'remove_camera_mark', shotId: 'sh1', markId: 'sh1.c8' }])).toMatch(
      /0 markId shot "sh1" has no camera key "sh1\.c8"/,
    );
  });
});
