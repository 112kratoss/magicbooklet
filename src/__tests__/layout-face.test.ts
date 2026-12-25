// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { searchLayoutCatalogue, layoutCatalogueOverview, describeLayoutOperations } from '@/lib/layout-agent-catalogue';
import { viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_ID_PATTERN, LAYOUT_JOINT_KEYS, LAYOUT_LIMITS, layoutFaceBeats, type LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import {
  FACE_ASSET_IDS,
  FACE_CHANNELS,
  FACE_CHANNEL_DOCS,
  FACE_EXPRESSIONS,
  FACE_EXPRESSION_IDS,
  faceBeatInputs,
  faceBeats,
  faceExpression,
  facePoseAt,
  faceReadout,
  hasFace,
  isFaceChannel,
} from '@/lib/layout-face';
import { drawnPerson } from '@/lib/layout-drawn-head';
import { crownOf } from '@/lib/layout-mannequin';
import { applyLayoutOps, type LayoutApplyResult } from '@/lib/layout-ops';
import { buildLayoutShotReport, projectPoint, renderLayoutShot } from '@/lib/layout-shot-report';
import { overlayKey } from '@/lib/layout-view-diff';
import { ASSET_CATALOG, assetSpec } from '@/vendor/blockout/engine/assets';
import { verticalFov } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// A stand-in with a face (owner, 2026-12-24: "just build the 3d stuff only", after the check of a
// reel whose top panel is a grey 3D head acting). A face lies over what the body does, on a layer
// beside the marks, so these tests hold that neither ever costs a person the other.

const ok = (result: LayoutApplyResult): LayoutDoc => {
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const refusal = (doc: LayoutDoc, ops: unknown[]): string => {
  const result = applyLayoutOps(doc, ops);
  expect(result.ok, JSON.stringify(ops).slice(0, 200)).toBe(false);
  return result.ok ? '' : result.errors.map((error) => `${error.path ?? ''} ${error.message}`).join(' | ');
};
const actor = (entityId = 'ana', assetId = 'person.actor') => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x: 0, z: 0 });
const staged = (): LayoutDoc => ok(applyLayoutOps(createLayoutDoc(), [actor()]));
const trackOf = (doc: LayoutDoc, entityId = 'ana') => doc.scenes[0].blocking[0].tracks.find((track) => track.entityId === entityId);
const marksOf = (doc: LayoutDoc, entityId = 'ana') => trackOf(doc, entityId)?.marks ?? [];
const faceOf = (doc: LayoutDoc, entityId = 'ana') => trackOf(doc, entityId)?.layers?.face ?? [];
const jointsAt = (doc: LayoutDoc, t: number, entityId = 'ana'): Record<string, number> => {
  const scene = doc.scenes[0];
  return new ShotEvaluator(scene, scene.shots[0]).evaluate(t).entities.find((entity) => entity.entityId === entityId)!.joints ?? {};
};

describe('the face channels and expressions', () => {
  it('names every channel once, each with what it moves', () => {
    expect(new Set(FACE_CHANNELS).size).toBe(FACE_CHANNELS.length);
    expect(Object.keys(FACE_CHANNEL_DOCS).sort()).toEqual([...FACE_CHANNELS].sort());
    for (const channel of FACE_CHANNELS) {
      expect(channel.startsWith('face')).toBe(true);
      expect(isFaceChannel(channel)).toBe(true);
    }
    expect(isFaceChannel('headX')).toBe(false);
  });

  it('builds every expression from known channels at 0 to 1, under an id of the plain shape', () => {
    const ids = FACE_EXPRESSIONS.map((expression) => expression.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const expression of FACE_EXPRESSIONS) {
      expect(expression.id).toMatch(LAYOUT_ID_PATTERN);
      expect(expression.description.length).toBeGreaterThan(3);
      for (const [channel, value] of Object.entries(expression.pose)) {
        expect(isFaceChannel(channel), `${expression.id}.${channel}`).toBe(true);
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
    expect(faceExpression('neutral')?.pose).toEqual({});
    expect(faceExpression('no-such-face')).toBeUndefined();
  });

  it('writes a pose as the channels that are on, scaled and held to 0 to 1', () => {
    const grin = faceExpression('grin')!.pose;
    expect(facePoseAt(grin)).toEqual(grin);
    expect(facePoseAt(grin, 0.5).faceSmile).toBe(0.5);
    expect(facePoseAt(grin, 7).faceSmile).toBe(1);
    expect(facePoseAt(grin, -1)).toEqual({});
  });

  it('reads a face back without the channels at rest', () => {
    expect(faceReadout(undefined)).toBeUndefined();
    expect(faceReadout({ headX: 0.3 })).toBeUndefined();
    expect(faceReadout(facePoseAt({ faceSmile: 1, faceTeeth: 0.5 }))).toEqual({ smile: 1, teeth: 0.5 });
  });

  it('has its stand-in in the catalogue, as a person', () => {
    expect([...FACE_ASSET_IDS]).toEqual(['person.actor']);
    expect(hasFace('person.actor')).toBe(true);
    expect(hasFace('person.woman')).toBe(false);
    const spec = ASSET_CATALOG.find((asset) => asset.id === 'person.actor');
    expect(spec).toMatchObject({ category: 'people', motion: 'biped' });
  });

  it('is no part of what a mark may pose', () => {
    for (const channel of FACE_CHANNELS) expect(LAYOUT_JOINT_KEYS.has(channel), channel).toBe(false);
  });

  it('says its beats back in the words they were given in, exactly', () => {
    const given = [
      { atS: 0.4, expression: 'frown' },
      { atS: 0.5, expression: 'shock', strength: 0.4, headTurnDeg: 20, headNodDeg: -12.5, headTiltDeg: 7 },
      { atS: 3.123, expression: 'neutral', overS: 1.2 },
    ];
    const stored = faceBeats(given);
    expect(stored.map((beat) => beat.over)).toEqual([0.3, 0.5 - 0.4, 1.2]);
    expect(faceBeatInputs(stored)).toEqual(given);
    expect(faceBeats(faceBeatInputs(stored))).toEqual(stored);
  });
});

describe('perform_face', () => {
  const beats = [
    { atS: 1.5, expression: 'frown' },
    { atS: 4, expression: 'grin', headTiltDeg: 10 },
    { atS: 7, expression: 'tongue-out', strength: 0.5, overS: 1, headTurnDeg: 20, headNodDeg: 10 },
  ];
  const perform = (list: unknown[] = beats, entityId = 'ana') => ({ op: 'perform_face', shotId: 'sh1', entityId, beats: list });

  it('writes its beats beside the marks and no mark at all', () => {
    const doc = ok(applyLayoutOps(staged(), [perform()]));
    expect(marksOf(doc)).toEqual([]);
    expect(faceOf(doc).map((beat) => [beat.time, beat.over, beat.expression, beat.strength])).toEqual([
      [1.5, 0.3, 'frown', undefined],
      [4, 0.3, 'grin', undefined],
      [7, 1, 'tongue-out', 0.5],
    ]);
    // The renderer's signs: a head turned to its left and tilted to its right are positive, a chin lowered is negative.
    expect(faceOf(doc)[1].joints.headZ).toBeCloseTo((10 * Math.PI) / 180, 9);
    expect(faceOf(doc)[2].joints).toMatchObject({ faceTongue: 0.5, faceJaw: 0.3 });
    expect(faceOf(doc)[2].joints.headY).toBeCloseTo((20 * Math.PI) / 180, 9);
    expect(faceOf(doc)[2].joints.headX).toBeCloseTo((-10 * Math.PI) / 180, 9);
    expect(validateLayoutDoc(doc)).toEqual([]);
  });

  it('gives the same bytes for the same beats, replaces the beats before, and [] leaves nothing behind', () => {
    const once = ok(applyLayoutOps(staged(), [perform()]));
    expect(JSON.stringify(ok(applyLayoutOps(staged(), [perform()])))).toBe(JSON.stringify(once));
    const replaced = ok(applyLayoutOps(once, [perform([{ atS: 0, expression: 'smile' }])]));
    expect(faceOf(replaced).map((beat) => beat.expression)).toEqual(['smile']);
    expect(ok(applyLayoutOps(replaced, [perform([])]))).toEqual(staged());
  });

  it('plays: at rest, then each expression from when it was asked for until the next', () => {
    const doc = ok(applyLayoutOps(staged(), [perform()]));
    expect(jointsAt(doc, 1.1)).toEqual({});
    expect(jointsAt(doc, 1.35).faceFrown).toBeCloseTo(0.5, 6);
    expect(jointsAt(doc, 1.5).faceFrown).toBe(1);
    // It lasts: it does not begin to fade toward a beat that is two seconds away.
    expect(jointsAt(doc, 3.6)).toEqual(jointsAt(doc, 1.5));
    expect(jointsAt(doc, 4)).toMatchObject({ faceSmile: 1, faceTeeth: 1 });
    expect(jointsAt(doc, 4).faceFrown ?? 0).toBe(0);
    expect(jointsAt(doc, 8).faceTongue).toBe(0.5);
  });

  it('refuses a subject with no face, an unknown expression, beats out of order and a beat past the shot', () => {
    const doc = ok(applyLayoutOps(staged(), [actor('bo', 'person.woman')]));
    expect(refusal(doc, [perform([{ atS: 0, expression: 'smile' }], 'bo')])).toMatch(/entityId "bo" is person\.woman, which has no face that moves; give_face turns them into one that has/);
    // Whoever sends a wrong one is told all sixteen, and need not look them up.
    const wrong = refusal(doc, [perform([{ atS: 0, expression: 'surprised' }])]);
    for (const id of FACE_EXPRESSION_IDS) expect(wrong, id).toContain(`"${id}"`);
    expect(refusal(doc, [perform([{ atS: 2, expression: 'smile' }, { atS: 2, expression: 'frown' }])])).toMatch(/beats\.1\.atS .*time order/);
    expect(refusal(doc, [perform([{ atS: 9, expression: 'smile' }])])).toMatch(/beats\.0\.atS the expression at 9 s lies past the end of every shot of the scene, of which the longest is 8 s; make a shot longer/);
    expect(refusal(doc, [perform([{ atS: 0, expression: 'smile', strength: 2 }])])).toMatch(/strength/);
    expect(refusal(doc, [perform(Array.from({ length: LAYOUT_LIMITS.faceBeats + 1 }, (_, i) => ({ atS: i / 10, expression: 'smile' })))])).toMatch(/one person is given at most 60 expressions/);
  });

  it('holds six hundred expressions a layout, counted over everybody in it, and a stored one no more', () => {
    const people = Array.from({ length: 11 }, (_, index) => `p${index}`);
    const sixty = Array.from({ length: 60 }, (_, index) => ({ atS: index / 10, expression: 'smile' }));
    let doc = ok(applyLayoutOps(staged(), people.map((id) => actor(id))));
    for (const id of people.slice(0, 10)) doc = ok(applyLayoutOps(doc, [perform(sixty, id)]));
    expect(layoutFaceBeats(doc)).toBe(LAYOUT_LIMITS.faceBeatsPerDoc);
    expect(refusal(doc, [perform([{ atS: 1, expression: 'smile' }], 'p10')])).toMatch(/beats a layout holds at most 600 expressions between everybody in it, and this would make 601/);
    // Another list for somebody who has one is instead of it.
    expect(layoutFaceBeats(ok(applyLayoutOps(doc, [perform(sixty.slice(1), 'p3'), perform([{ atS: 1, expression: 'smile' }], 'p10')])))).toBe(600);
    doc.scenes[0].blocking[0].tracks.push({ entityId: 'p10', marks: [], markSeq: 0, layers: { face: faceBeats([{ atS: 1, expression: 'smile' }]) } });
    expect(validateLayoutDoc(doc)).toEqual([{ path: 'scenes', message: 'hold 601 expressions; a layout holds at most 600' }]);
  });

  it('is kept from a shot that is cut short or deleted under it, and says which expression it is', () => {
    const doc = ok(applyLayoutOps(staged(), [perform([{ atS: 1, expression: 'smile' }, { atS: 7, expression: 'shock' }])]));
    const cut = { op: 'update_shot', shotId: 'sh1', durationS: 4 };
    expect(refusal(doc, [cut])).toMatch(/durationS "ana" has an expression at 7 s, and no shot of the scene would last that long/);
    ok(applyLayoutOps(doc, [{ op: 'update_shot', shotId: 'sh1', durationS: 7 }]));
    // Another shot of the scene films it to its end: this one may be short, and that one may not go.
    const two = ok(applyLayoutOps(doc, [{ op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS: 8 }, cut]));
    expect(refusal(two, [{ op: 'delete_shot', shotId: 'sh2' }])).toMatch(/shotId "ana" has an expression at 7 s/);
    expect(refusal(two, [{ op: 'update_shot', shotId: 'sh2', durationS: 5 }])).toMatch(/expression at 7 s/);
    ok(applyLayoutOps(two, [{ op: 'delete_shot', shotId: 'sh1' }]));
    // With the late one taken out, as the refusal says, the shot can be cut.
    ok(applyLayoutOps(doc, [perform([{ atS: 1, expression: 'smile' }]), cut]));
  });

  it('is held to its rules in a stored document too', () => {
    const doc = ok(applyLayoutOps(staged(), [perform(), actor('bo', 'person.woman')]));
    const issues = (change: (beat: Record<string, unknown>, copy: LayoutDoc) => void) => {
      const copy = JSON.parse(JSON.stringify(doc)) as LayoutDoc;
      change(faceOf(copy)[1] as unknown as Record<string, unknown>, copy);
      return validateLayoutDoc(copy).map((issue) => `${issue.path} ${issue.message}`).join(' | ');
    };
    expect(issues((beat) => ((beat.joints as Record<string, number>).faceSmile = 1.5))).toMatch(/layers\.face\[1\]\.joints\.faceSmile must be between 0 and 1/);
    expect(issues((beat) => ((beat.joints as Record<string, number>).headY = 3))).toMatch(/joints\.headY must be between/);
    expect(issues((beat) => ((beat.joints as Record<string, number>).elbowL = 1))).toMatch(/elbowL is not something a face moves/);
    expect(issues((beat) => (beat.expression = 'wink'))).toMatch(/expression/);
    expect(issues((beat) => (beat.time = 1.5))).toMatch(/time order/);
    expect(issues((beat) => (beat.over = 3))).toMatch(/over must be between 0 and 2\.5/);
    expect(issues((_, copy) => ((trackOf(copy)!.layers as Record<string, unknown>).hands = []))).toMatch(/hands/);
    expect(
      issues((_, copy) => {
        copy.scenes[0].blocking[0].tracks.push({ entityId: 'bo', marks: [], markSeq: 0, layers: { face: faceOf(copy) } });
      }),
    ).toMatch(/"bo", which has no face/);
  });
});

// Rule: no operation silently wipes another's work.
describe('a face and what the body does', () => {
  const face = { op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats: [{ atS: 1, expression: 'smile' }, { atS: 5, expression: 'shock', headTurnDeg: 15 }] };
  const walk = {
    op: 'set_marks', shotId: 'sh1', entityId: 'ana',
    marks: [{ time: 0, x: 0, z: 0, gait: 'walk' }, { time: 6, x: 0, z: -7, gait: 'walk' }],
  };
  const bodies: Record<string, unknown> = {
    'a walk': walk,
    'one mark': { op: 'add_mark', shotId: 'sh1', entityId: 'ana', mark: { time: 4, x: 2, z: 0, gait: 'walk' } },
    'a motion preset': { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['ana'], presetId: 'jab-cross' },
    'an action': { op: 'apply_action_preset', shotId: 'sh1', entityId: 'ana', presetId: 'walk-forward' },
    'a dance': { op: 'choreograph_entities', shotId: 'sh1', entityIds: ['ana'], kind: 'dance' },
    'marks taken away': { ...walk, marks: [] },
  };

  it.each(Object.entries(bodies))('%s and a face each keep the other, whichever comes first', (_, body) => {
    const alone = ok(applyLayoutOps(staged(), [body]));
    const bodyFirst = ok(applyLayoutOps(staged(), [body, face]));
    const faceFirst = ok(applyLayoutOps(staged(), [face, body]));
    for (const doc of [bodyFirst, faceFirst]) {
      expect(marksOf(doc)).toEqual(marksOf(alone));
      expect(faceOf(doc)).toHaveLength(2);
    }
    expect(faceFirst).toEqual(bodyFirst);
    // Over the whole shot the body does exactly what it did, but for the head, which has both.
    for (let t = 0; t <= 8; t += 0.37) {
      const was = jointsAt(alone, t);
      const now = jointsAt(bodyFirst, t);
      for (const joint of Object.keys(was)) if (joint !== 'headY') expect(now[joint], `${joint} at ${t}`).toBe(was[joint]);
    }
    expect(jointsAt(bodyFirst, 3).faceSmile).toBe(0.8);
    expect(jointsAt(bodyFirst, 6).headY).toBeCloseTo((jointsAt(alone, 6).headY ?? 0) + (15 * Math.PI) / 180, 9);
  });

  it('walks on under the face: the same places, the same steps', () => {
    const state = (doc: LayoutDoc, t: number) => {
      const scene = doc.scenes[0];
      const { position, heading, gait, distanceTravelled } = new ShotEvaluator(scene, scene.shots[0]).evaluate(t).entities.find((one) => one.entityId === 'ana')!;
      return { position, heading, gait, distanceTravelled };
    };
    const alone = ok(applyLayoutOps(staged(), [walk]));
    const both = ok(applyLayoutOps(staged(), [walk, face]));
    for (let t = 0; t <= 8; t += 0.25) expect(state(both, t)).toEqual(state(alone, t));
  });

  it('is worn by someone who rides, and goes when they go', () => {
    const riding = ok(
      applyLayoutOps(staged(), [
        { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 0, z: 0 },
        { op: 'attach_entity', entityId: 'ana', parentId: 'car' },
        face,
      ]),
    );
    expect(jointsAt(riding, 3).faceSmile).toBe(0.8);
    const gone = ok(applyLayoutOps(riding, [{ op: 'remove_entity', entityId: 'ana' }]));
    expect(trackOf(gone)).toBeUndefined();
  });

  it('draws no mark and no path of its own, so a new face rebuilds none', () => {
    const plain = ok(applyLayoutOps(staged(), [walk])).scenes[0];
    const faced = ok(applyLayoutOps(staged(), [walk, face])).scenes[0];
    expect(overlayKey(faced, faced.shots[0])).toBe(overlayKey(plain, plain.shots[0]));
  });
});

describe('what the shot report says of a face', () => {
  const face = (list: unknown[]) => ({ op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats: list });
  const frame = (size: string, angle = 'front', shotId = 'sh1') => ({ op: 'frame_subject', shotId, subjectIds: ['ana'], size, angle, height: 'eye' });
  const report = (doc: LayoutDoc, shotId = 'sh1') => buildLayoutShotReport(doc, shotId);

  it('gives each beat its time and how the camera has it', () => {
    const doc = ok(applyLayoutOps(staged(), [face([{ atS: 1, expression: 'smile' }, { atS: 4, expression: 'shock', strength: 0.5, headTurnDeg: 75 }]), frame('CU')]));
    expect(report(doc).lines).toEqual([
      { name: 'FACES', says: '(second, expression, its best view) ana 1 smile (CU front), 4 shock 50% (CU profile)', group: 'face' },
    ]);
    expect(renderLayoutShot(report(doc)).text).toContain('FACES: (second, expression, its best view) ana 1 smile (CU front), 4 shock 50% (CU profile)');
  });

  it('has the head where the body is: of somebody knocked down it looks up from the ground', () => {
    const doc = ok(applyLayoutOps(staged(), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'bo', assetId: 'person.man', x: 0, z: -1.2, headingDeg: 180 },
      { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1.5, by: 'bo', on: 'ana', move: 'uppercut', at: 'head', outcome: 'knocks_down' }] },
      face([{ atS: 3, expression: 'shock' }]),
    ]));
    const { position: at } = new ShotEvaluator(doc.scenes[0], doc.scenes[0].shots[0]).evaluate(3).entities.find(({ entityId }) => entityId === 'ana')!;
    const from = (x: number, y: number, z: number) => {
      const seen = ok(applyLayoutOps(doc, [{ op: 'set_camera', shotId: 'sh1', mark: { x: at.x + x, y, z: at.z + z, lookAt: { x: at.x, y: 0.2, z: at.z + 1.5 }, focalLengthMm: 50 } }]));
      return report(seen).lines.find(({ name }) => name === 'FACES')!.says;
    };
    // From above them, from where their feet point, and from beyond the top of their head.
    expect(from(0.05, 2.2, 1.2)).toMatch(/shock \((?:M?CU|MS) (?:front|three-quarter)\)/);
    expect(from(0, 0.3, 4)).toMatch(/behind\)/);
  });

  it('warns when no shot of the scene can show the face, and not when another one does', () => {
    const unseen = (doc: LayoutDoc, shotId = 'sh1') => report(doc, shotId).problems.filter((problem) => problem.kind === 'face_unseen');
    const beat = face([{ atS: 1, expression: 'smile' }]);
    const behind = ok(applyLayoutOps(staged(), [beat, frame('CU', 'back')]));
    expect(unseen(behind)).toMatchObject([{ severity: 'warning', entityIds: ['ana'], message: expect.stringMatching(/turned away at 1s; frame .* alone with frame_subject at MS or closer/) }]);
    const wide = ok(applyLayoutOps(staged(), [beat, frame('WS')]));
    expect(unseen(wide)[0].message).toMatch(/too small \(WS\)/);
    const covered = ok(applyLayoutOps(wide, [{ op: 'create_shot', sceneId: 'sc1', shotId: 'sh2' }, frame('CU', 'front', 'sh2')]));
    expect(unseen(covered)).toEqual([]);
    expect(unseen(covered, 'sh2')).toEqual([]);
  });

  it('judges an expression by the best view of it until the next one, so a push-in to a face is no fault', () => {
    const unseen = (doc: LayoutDoc) => report(doc).problems.filter((problem) => problem.kind === 'face_unseen');
    const faces = (doc: LayoutDoc) => report(doc).lines.find(({ name }) => name === 'FACES')!.says;
    const smile = face([{ atS: 0, expression: 'smile' }]);
    // The ready-made moves begin ahead of the subject and to one side.
    const toward = { op: 'move_entity', entityId: 'ana', headingDeg: 225 };
    const pushIn = [frame('WS'), { ...frame('CU'), atS: 5, mode: 'add_mark' }];
    const pushed = ok(applyLayoutOps(staged(), [smile, ...pushIn]));
    expect(faces(pushed)).toMatch(/ana 0 smile \(CU front from [45](?:\.5)?\)$/);
    expect(unseen(pushed)).toEqual([]);
    // One that is over before the camera is there is still too small.
    const gone = ok(applyLayoutOps(staged(), [face([{ atS: 0, expression: 'smile' }, { atS: 1, expression: 'neutral' }]), ...pushIn]));
    expect(faces(gone)).toMatch(/0 smile \((?:WS|FS) front/);
    for (const presetId of ['slow-push-in', 'crash-in', 'creep-in-low', 'snap-zoom-punch', 'push-in-dutch-roll']) {
      expect(unseen(ok(applyLayoutOps(staged(), [toward, smile, { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 'ana' }]))), presetId).toEqual([]);
    }
  });

  // An extreme close-up of a man, who is given a face afterwards: his eyes are below the picture then.
  it('sees no face where only a forehead is in the picture, and says so', () => {
    for (const gait of ['sit', 'crouch']) {
      const framed = ok(applyLayoutOps(createLayoutDoc(), [
        { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.man', x: 0, z: 0, headingDeg: 180 },
        { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 0, z: 0, gait, faceHeadingDeg: 180 }] },
        frame('ECU'),
      ]));
      const given = ok(applyLayoutOps(framed, [{ op: 'give_face', entityId: 'ana' }, face([{ atS: 1, expression: 'sad' }])]));
      const scene = given.scenes[0]!;
      const state = new ShotEvaluator(scene, scene.shots[0]!).evaluate(1);
      const head = drawnPerson(scene.entities.find(({ id }) => id === 'ana')!, state.entities.find(({ entityId }) => entityId === 'ana')!)!;
      const at = projectPoint(state.camera, 16 / 9, head.face ?? head.head);
      expect(at.y < 0 || at.y > 1, gait).toBe(true);
      const unseen = (doc: LayoutDoc) => report(doc).problems.filter(({ kind }) => kind === 'face_unseen');
      expect(unseen(given), gait).toMatchObject([{ severity: 'warning', entityIds: ['ana'], message: expect.stringMatching(/out of frame at 1s; frame .* alone with frame_subject/) }]);
      // Framed again, as it says, it is seen.
      expect(unseen(ok(applyLayoutOps(given, [frame('ECU')]))), gait).toEqual([]);
    }
  });

  it('frames the head of somebody who sits, crouches or lies where it is, so that its advice can be followed', () => {
    for (const gait of ['sit', 'crouch', 'fall']) {
      for (const size of ['MS', 'MCU', 'CU', 'ECU']) {
        const doc = ok(applyLayoutOps(staged(), [{ op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 1, z: 2, gait }] }, face([{ atS: 1, expression: 'smile' }]), frame(size)]));
        expect(report(doc).lines.find(({ name }) => name === 'FACES')!.says, `${gait} ${size}`).toMatch(/1 smile \((?:MS|M?CU|ECU) (?:front|three-quarter)\)$/);
        expect(report(doc).problems.filter(({ kind }) => kind === 'face_unseen'), `${gait} ${size}`).toEqual([]);
      }
    }
    // On their front there is no face to be had, from anywhere, and that is what it says.
    const prone = ok(applyLayoutOps(staged(), [{ op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 1, z: 2, gait: 'lie' }] }, face([{ atS: 1, expression: 'smile' }]), frame('CU')]));
    expect(report(prone).problems.find(({ kind }) => kind === 'face_unseen')?.message).toMatch(/lies face down at 1s, so no camera can show the face: the gait fall lies on the back/);
    // Somebody on their feet is framed as before, to the last digit, and so is a man.
    const stands = (assetId: string) => ok(applyLayoutOps(ok(applyLayoutOps(createLayoutDoc(), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId, x: 1, z: 2 }])), [frame('CU')])).scenes[0].shots[0].camera.marks[0];
    expect(stands('person.actor').position.y).toBeCloseTo(assetSpec('person.actor').height * 0.9, 1);
    expect(stands('person.man').position.x).toBe(1);
  });

  it('tells two who stay too small together to be framed one alone', () => {
    const two = ok(applyLayoutOps(staged(), [actor('bo'), { op: 'move_entity', entityId: 'bo', x: 2.4, z: 2 }, face([{ atS: 1, expression: 'smile' }]), { ...frame('CU'), subjectIds: ['ana', 'bo'] }]));
    const [warning] = report(two).problems.filter(({ kind }) => kind === 'face_unseen');
    expect(warning.message).toMatch(/too small \([EW]*[WF]S\) at 1s; frame .* alone with frame_subject/);
    expect(report(ok(applyLayoutOps(two, [frame('CU')]))).problems.filter(({ kind }) => kind === 'face_unseen')).toEqual([]);
  });

  it('poses a scene no more often for many faces and many shots than there are moments to look at', () => {
    // Forty actors who walk, twelve expressions each, twelve shots, of which none shows a face: what took a minute.
    const people = Array.from({ length: 40 }, (_, index) => `p${index}`);
    let doc = ok(applyLayoutOps(createLayoutDoc(), people.slice(0, 20).map((id, index) => ({ op: 'add_entity', sceneId: 'sc1', entityId: id, assetId: 'person.actor', x: index % 8, z: index / 8 }))));
    doc = ok(applyLayoutOps(doc, people.slice(20).map((id, index) => ({ op: 'add_entity', sceneId: 'sc1', entityId: id, assetId: 'person.actor', x: index % 8, z: 3 + index / 8 }))));
    const beats = (person: number) => Array.from({ length: 12 }, (_, index) => ({ atS: 0.1 + index * 0.6 + person * 0.001, expression: index % 2 ? 'smile' : 'shock' }));
    for (const half of [people.slice(0, 20), people.slice(20)]) doc = ok(applyLayoutOps(doc, half.map((id) => ({ op: 'perform_face', shotId: 'sh1', entityId: id, beats: beats(Number(id.slice(1))) }))));
    doc = ok(applyLayoutOps(doc, Array.from({ length: 11 }, (_, index) => ({ op: 'create_shot', sceneId: 'sc1', shotId: `more-${index}` }))));
    const away = doc.scenes[0].shots.map(({ id }) => ({ op: 'set_camera', shotId: id, mark: { x: 0, y: 40, z: 60, panDeg: 180, tiltDeg: 0 } }));
    doc = ok(applyLayoutOps(doc, away));

    const evaluate = vi.spyOn(ShotEvaluator.prototype, 'evaluate');
    const posed = (of: LayoutDoc) => {
      evaluate.mockClear();
      buildLayoutShotReport(of, 'sh1');
      // A moment of the scene costs what is given to it: everybody's track, or one person's.
      return evaluate.mock.contexts.reduce<number>((sum, evaluator) => sum + 1 + (evaluator as ShotEvaluator).scene.blocking[0].tracks.length, 0);
    };
    try {
      const still = structuredClone(doc);
      for (const track of still.scenes[0].blocking[0].tracks) delete track.layers;
      const without = posed(still);
      const withFaces = posed(doc);
      expect(report(doc).problems.filter(({ kind }) => kind === 'face_unseen').length).toBe(40);
      // Each person's own looks once, and each shot's camera once a look: 480 beats of forty in twelve shots were 230,000.
      const looks = 40 * (12 * 2 + 16);
      expect(withFaces - without).toBeLessThan(looks * 2 + 12 * looks);
    } finally {
      evaluate.mockRestore();
    }
  });

  it('says the first beats of a long performance, and all of them when asked', () => {
    const doc = ok(applyLayoutOps(staged(), [face(Array.from({ length: 11 }, (_, index) => ({ atS: 0.4 * index, expression: index % 2 ? 'smile' : 'frown' }))), frame('CU')]));
    const [line] = report(doc).lines;
    expect(line.says).toMatch(/2\.8 smile \(CU front\); and 3 more$/);
    expect(line.whole).toMatch(/4 frown \(CU front\)$/);
  });

  it('says nothing of faces where there is none', () => {
    const doc = ok(applyLayoutOps(staged(), [frame('CU')]));
    expect(report(doc).lines).toEqual([]);
    expect(renderLayoutShot(report(doc)).text).not.toContain('FACES');
  });
});

describe('what an agent is told about faces', () => {
  it('lists the expressions as a kind of their own, with what each does to the face', () => {
    const { items, total } = searchLayoutCatalogue({ kind: 'expressions', limit: 100, offset: 0 });
    expect(total).toBe(FACE_EXPRESSIONS.length);
    expect(items.find((item) => item.id === 'grin')).toMatchObject({
      kind: 'expressions',
      name: 'Grin',
      face: { smile: 1, teeth: 1 },
    });
    expect(searchLayoutCatalogue({ search: 'tongue', limit: 10, offset: 0 }).items.map((item) => item.id)).toContain('tongue-out');
    expect(searchLayoutCatalogue({ kind: 'people', search: 'face', limit: 10, offset: 0 }).items.map((item) => item.id)).toEqual([
      'person.actor',
    ]);
  });

  it('finds an expression by what people call it', () => {
    const found = (search: string) => searchLayoutCatalogue({ kind: 'expressions', search, limit: 20, offset: 0 }).items.map(({ id }) => id);
    expect(Object.fromEntries(['happy', 'crying', 'surprised', 'shocked', 'scared', 'wink', 'furious', 'disgusted'].map((word) => [word, found(word)]))).toEqual({
      happy: ['smile'], crying: ['sad'], surprised: ['surprise'], shocked: ['shock'], scared: ['shock'], wink: ['eyes-closed'], furious: ['angry'], disgusted: ['snarl'],
    });
  });

  it('says in the overview who has a face and which expressions there are', () => {
    const overview = layoutCatalogueOverview();
    expect(overview.counts.expressions).toBe(FACE_EXPRESSIONS.length);
    expect(overview.face.subjects).toEqual(['person.actor']);
    expect(overview.face.expressions).toEqual([...FACE_EXPRESSION_IDS]);
  });

  it('describes perform_face with the fields the server parses', () => {
    const [described] = describeLayoutOperations(['perform_face']);
    expect(described.required.sort()).toEqual(['beats', 'entityId', 'shotId']);
    expect(JSON.stringify(described.fields)).toContain('headTurnDeg');
    expect(described.notes?.join(' ')).toMatch(/entityId is a person\.actor; give_face makes one/);
  });

  it('gives a face back in the fields it is sent in, so one beat can be changed', () => {
    const beats = [{ atS: 1, expression: 'grin' }, { atS: 2.5, expression: 'shock', strength: 0.4, headTurnDeg: 20 }];
    const doc = ok(applyLayoutOps(staged(), [{ op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats }]));
    const [ana] = (viewLayout(doc).scenes[0] as { entities: { face?: unknown }[] }).entities;
    expect(ana.face).toEqual(beats);
    expect(ok(applyLayoutOps(doc, [{ op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats: ana.face }]))).toEqual(doc);
  });
});

describe('give_face', () => {
  it('turns any other person into the stand-in with a face, as tall as they were, with all they do', () => {
    for (const assetId of ['person.man', 'person.woman', 'person.child', 'person.elderly']) {
      const before = ok(applyLayoutOps(createLayoutDoc(), [
        { op: 'add_entity', sceneId: 'sc1', entityId: 'bo', assetId, x: 1, z: 2, headingDeg: 30, scale: 1.1, label: 'BO' },
        { op: 'set_marks', shotId: 'sh1', entityId: 'bo', marks: [{ time: 0, x: 1, z: 2, gait: 'walk' }, { time: 6, x: 1, z: -1, gait: 'walk' }] },
        { op: 'set_cues', shotId: 'sh1', cues: [{ cueId: 'l1', kind: 'line', atS: 1, by: 'bo', text: 'Here I am' }] },
      ]));
      const after = ok(applyLayoutOps(before, [{ op: 'give_face', entityId: 'bo' }, { op: 'perform_face', shotId: 'sh1', entityId: 'bo', beats: [{ atS: 1, expression: 'sad' }] }]));
      const [was, is] = [before, after].map((doc) => doc.scenes[0].entities.find(({ id }) => id === 'bo')!);
      expect(is).toEqual({ ...was, assetId: 'person.actor', transform: { ...was.transform, scale: expect.any(Number) } });
      // As they are drawn: the plain people are drawn over their catalogue height.
      expect(is.transform.scale * crownOf('person.actor'), assetId).toBeCloseTo(was.transform.scale * crownOf(assetId), 2);
      const track = (doc: LayoutDoc) => doc.scenes[0].blocking[0].tracks.find(({ entityId }) => entityId === 'bo')!;
      expect(track(after).marks).toEqual(track(before).marks);
      expect(after.scenes[0].shots).toEqual(before.scenes[0].shots);
      expect(validateLayoutDoc(after)).toEqual([]);
    }
  });

  it('leaves a face where a framing had it, for everybody', () => {
    for (const assetId of ['person.man', 'person.woman', 'person.child', 'person.elderly']) {
      for (const size of ['CU', 'ECU']) {
        const framed = ok(applyLayoutOps(createLayoutDoc(), [
          { op: 'add_entity', sceneId: 'sc1', entityId: 'bo', assetId, x: 0, z: 0, headingDeg: 180, label: 'BO' },
          { op: 'frame_subject', shotId: 'sh1', subjectIds: ['bo'], size },
        ]));
        const given = ok(applyLayoutOps(framed, [{ op: 'give_face', entityId: 'bo' }]));
        const crown = (doc: LayoutDoc) => {
          const [bo] = doc.scenes[0].entities;
          const { x, y, z } = drawnPerson(bo!, new ShotEvaluator(doc.scenes[0], doc.scenes[0].shots[0]).evaluate(0).entities[0]!)!.crown;
          return projectPoint(new ShotEvaluator(doc.scenes[0], doc.scenes[0].shots[0]).evaluate(0).camera, 16 / 9, { x, y, z }).y;
        };
        // An older person has straightened up with it, and is a little higher.
        expect(Math.abs(crown(given) - crown(framed)), `${assetId} in ${size}`).toBeLessThan(assetId === 'person.elderly' ? 0.4 : 0.03);
      }
    }
  });

  it('says how many blows of a fight of theirs do not reach any more, and only where one does not', () => {
    const fight = (by: string, on: string) =>
      ok(applyLayoutOps(createLayoutDoc(), [
        { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: by, x: 0, z: 0 },
        { op: 'add_entity', sceneId: 'sc1', entityId: 'b', assetId: on, x: 1.2, z: 0 },
        { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1, by: 'a', on: 'b', move: 'jab', at: 'head', outcome: 'lands' }, { atS: 2, by: 'a', on: 'b', move: 'cross', at: 'head', outcome: 'lands' }] },
      ]));
    const give = (doc: LayoutDoc, ...ids: string[]) => {
      const made = applyLayoutOps(doc, ids.map((entityId) => ({ op: 'give_face', entityId })));
      if (!made.ok) throw new Error(JSON.stringify(made.errors));
      return { said: made.progress, misses: buildLayoutShotReport(made.doc, 'sh1').problems.filter(({ kind }) => kind === 'blow_misses') };
    };
    expect(give(fight('person.man', 'person.woman'), 'a', 'b')).toEqual({ said: ['Gave a a face that moves', 'Gave b a face that moves'], misses: [] });
    const older = give(fight('person.man', 'person.elderly'), 'a', 'b');
    expect(older.misses).toHaveLength(1);
    expect(older.said.join(' ')).toMatch(/2 blows of their fight do not reach any more: send all the beats of that fight again, in one perform_fight/);
    // It is of the body and not of anybody's marks, and the report does not blame them.
    expect(older.misses[0]!.message).toMatch(/one of them was changed after the fight was set/);
  });

  it('changes nothing of one who has a face, and is refused for a thing', () => {
    const doc = ok(applyLayoutOps(staged(), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.pickup', x: 5, z: 0 }]));
    expect(ok(applyLayoutOps(doc, [{ op: 'give_face', entityId: 'ana' }]))).toEqual(doc);
    expect(refusal(doc, [{ op: 'give_face', entityId: 'car' }])).toMatch(/entityId only a person has a face, and "car" is vehicle\.pickup/);
  });
});

describe('an extreme close-up', () => {
  const framed = (assetId: string) => {
    const made = applyLayoutOps(createLayoutDoc(), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'one', assetId, x: 0, z: 0, headingDeg: 180 },
      { op: 'frame_subject', shotId: 'sh1', subjectIds: ['one'], size: 'ECU' },
    ]);
    if (!made.ok) throw new Error(JSON.stringify(made.errors));
    const { camera, aspect } = made.doc.scenes[0]!.shots[0]!;
    const [mark] = camera.marks;
    const half = Math.hypot(mark!.position.x, mark!.position.z) * Math.tan(verticalFov(camera.sensorId, mark!.focalLength, aspect) / 2);
    return { top: mark!.position.y + half, bottom: mark!.position.y - half };
  };

  it('is of the eyes and the mouth of a face, and of anyone else what it was', () => {
    const { height } = assetSpec('person.actor');
    const { top, bottom } = framed('person.actor');
    // On a head an eighth of the body tall, the eyes are half way up and the mouth a fifth.
    expect(top).toBeGreaterThan(height * (1 - 0.13 * 0.38));
    expect(bottom).toBeLessThan(height * (1 - 0.13 * 0.86));
    const man = assetSpec('person.man').height;
    expect(framed('person.man').top).toBeGreaterThan(man);
  });
});
