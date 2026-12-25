// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { searchLayoutCatalogue, layoutCatalogueOverview, describeLayoutOperations } from '@/lib/layout-agent-catalogue';
import { viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_ID_PATTERN, LAYOUT_JOINT_KEYS, LAYOUT_LIMITS, type LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import {
  FACE_ASSET_IDS,
  FACE_CHANNELS,
  FACE_CHANNEL_DOCS,
  FACE_EXPRESSIONS,
  faceBeatInputs,
  faceBeats,
  faceExpression,
  facePoseAt,
  faceReadout,
  hasFace,
  isFaceChannel,
} from '@/lib/layout-face';
import { applyLayoutOps, type LayoutApplyResult } from '@/lib/layout-ops';
import { buildLayoutShotReport, renderLayoutShot } from '@/lib/layout-shot-report';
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
    expect(refusal(doc, [perform([{ atS: 0, expression: 'smile' }], 'bo')])).toMatch(/entityId .*stand-in that has one \(person\.actor\)/);
    expect(refusal(doc, [perform([{ atS: 0, expression: 'wink' }])])).toMatch(/unknown expression id/);
    expect(refusal(doc, [perform([{ atS: 2, expression: 'smile' }, { atS: 2, expression: 'frown' }])])).toMatch(/beats\.1\.atS .*time order/);
    expect(refusal(doc, [perform([{ atS: 9, expression: 'smile' }])])).toMatch(/beats\.0\.atS .*past the end of shot "sh1" \(8 s\).*lengthen/);
    expect(refusal(doc, [perform([{ atS: 0, expression: 'smile', strength: 2 }])])).toMatch(/strength/);
    expect(refusal(doc, [perform(Array.from({ length: LAYOUT_LIMITS.faceBeats + 1 }, (_, i) => ({ atS: i / 10, expression: 'smile' })))])).toMatch(/beats/);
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
      { name: 'FACES', says: '(second, expression, how the camera has it) ana 1 smile (CU front), 4 shock 50% (CU profile)', group: 'face' },
    ]);
    expect(renderLayoutShot(report(doc)).text).toContain('FACES: (second, expression, how the camera has it) ana 1 smile (CU front), 4 shock 50% (CU profile)');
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
    expect(unseen(behind)).toMatchObject([{ severity: 'warning', entityIds: ['ana'], message: expect.stringMatching(/turned away at 1s; frame it with frame_subject/) }]);
    const wide = ok(applyLayoutOps(staged(), [beat, frame('WS')]));
    expect(unseen(wide)[0].message).toMatch(/too small \(WS\)/);
    const covered = ok(applyLayoutOps(wide, [{ op: 'create_shot', sceneId: 'sc1', shotId: 'sh2' }, frame('CU', 'front', 'sh2')]));
    expect(unseen(covered)).toEqual([]);
    expect(unseen(covered, 'sh2')).toEqual([]);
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

  it('says in the overview who has a face and what its channels are', () => {
    const overview = layoutCatalogueOverview();
    expect(overview.counts.expressions).toBe(FACE_EXPRESSIONS.length);
    expect(overview.face.subjects).toEqual(['person.actor']);
    expect(Object.keys(overview.face.channels)).toContain('jaw');
  });

  it('describes perform_face with the fields the server parses', () => {
    const [described] = describeLayoutOperations(['perform_face']);
    expect(described.required.sort()).toEqual(['beats', 'entityId', 'shotId']);
    expect(JSON.stringify(described.fields)).toContain('headTurnDeg');
    expect(described.notes?.join(' ')).toMatch(/kind expressions/);
  });

  it('gives a face back in the fields it is sent in, so one beat can be changed', () => {
    const beats = [{ atS: 1, expression: 'grin' }, { atS: 2.5, expression: 'shock', strength: 0.4, headTurnDeg: 20 }];
    const doc = ok(applyLayoutOps(staged(), [{ op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats }]));
    const [ana] = (viewLayout(doc).scenes[0] as { entities: { face?: unknown }[] }).entities;
    expect(ana.face).toEqual(beats);
    expect(ok(applyLayoutOps(doc, [{ op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats: ana.face }]))).toEqual(doc);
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
