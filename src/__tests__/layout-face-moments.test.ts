// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { FACE_EXPRESSIONS } from '@/lib/layout-face';
import { faceMoments } from '@/lib/layout-face-moments';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { movementMoments } from '@/lib/layout-handoff-movement';
import { viewLayoutShot } from '@/lib/layout-handoff-view';
import { applyLayoutOps } from '@/lib/layout-ops';

// What faces put into a prompt's ACTION.
const MODELS = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;
const MUSE = layoutHandoffModel(MODELS.find(({ id }) => id === 'muse-video-2.0')!)!;
function staged(...ops: Record<string, unknown>[]): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc(), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.actor', x: 0, z: 0, headingDeg: 180, label: 'ANA' }, ...ops]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}
const face = (...beats: Record<string, unknown>[]) => ({ op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats });
const frame = (size: string, angle = 'front') => ({ op: 'frame_subject', shotId: 'sh1', subjectIds: ['ana'], size, angle });
const asked = (doc: LayoutDoc) => ({ view: viewLayoutShot(doc, 'sh1'), withNumbers: true, footwork: [] });
const told = (doc: LayoutDoc) => faceMoments.momentsOf(asked(doc));

describe('the moments of a face', () => {
  const grin = face({ atS: 1, expression: 'grin' }, { atS: 3, expression: 'sad', strength: 0.4 });

  it('are what the shot is about where it can be read, a detail where it is small, and not told from behind', () => {
    expect(told(staged(grin, frame('CU')))).toEqual({
      moments: [
        { atS: 1, lengthS: 0, who: 'ana', words: 'ANA breaks into a wide grin, teeth showing', weight: 100 },
        { atS: 3, lengthS: 0, who: 'ana', words: 'ANA looks sad, brows lifted and mouth down, only slightly', weight: 100 },
      ],
    });
    expect(told(staged(grin, frame('EWS'))).moments.map(({ weight }) => weight)).toEqual([20, 20]);
    expect(told(staged(grin, frame('CU', 'back')))).toEqual({ moments: [], unseen: true });
  });

  it('have words of its own for every expression, each the right one', () => {
    const words = Object.fromEntries(FACE_EXPRESSIONS.map(({ id }) => [id, told(staged(face({ atS: 1, expression: id === 'neutral' ? 'smile' : 'neutral' }, { atS: 2, expression: id }), frame('CU'))).moments.at(-1)!.words]));
    expect(words).toEqual({
      neutral: 'ANA lets the face go still',
      smirk: 'ANA smirks',
      smile: 'ANA smiles warmly, lips closed',
      grin: 'ANA breaks into a wide grin, teeth showing',
      laugh: 'ANA laughs, mouth open',
      frown: 'ANA frowns hard, the mouth turned down',
      sad: 'ANA looks sad, brows lifted and mouth down',
      pout: 'ANA pouts',
      surprise: 'ANA looks surprised, eyes wide and mouth open',
      shock: 'ANA freezes in shock, eyes wide and teeth bared',
      scream: 'ANA screams, mouth wide open',
      shout: 'ANA shouts in anger',
      snarl: 'ANA snarls, teeth bared',
      angry: 'ANA glares, brows down and mouth tight',
      'tongue-out': 'ANA sticks the tongue out',
      'eyes-closed': 'ANA closes both eyes',
    });
  });

  const says = (doc: LayoutDoc) => told(doc).moments.map(({ atS, words }) => `${atS} ${words.replace('ANA ', '')}`);

  it('tell what the head does, and an expression that stays only once', () => {
    const turns = (expression: string, key: string, ...angles: number[]) => staged(face(...angles.map((angle, index) => ({ atS: 1 + index * 0.5, expression, [key]: angle }))), frame('CU'));
    expect(says(turns('neutral', 'headTurnDeg', 40, -40, 40, 0))).toEqual(['1 shakes the head']);
    expect(says(turns('smile', 'headNodDeg', 15, 0, 15, 0))).toEqual(['1 smiles warmly, lips closed, and nods']);
    expect(says(turns('neutral', 'headTurnDeg', 35, 0))).toEqual(['1 turns the head to their left', '1.5 turns the head back to the front']);
    expect(says(turns('angry', 'headTiltDeg', -12))).toEqual(['1 glares, brows down and mouth tight, and tilts the head to their left']);
    expect(says(turns('neutral', 'headNodDeg', 25))).toEqual(['1 lowers the chin']);
    expect(says(turns('neutral', 'headNodDeg', -25))).toEqual(['1 lifts the chin']);
    expect(says(turns('smile', 'headTurnDeg', 3, -3, 3))).toEqual(['1 smiles warmly, lips closed']);
    // Seconds apart it is a look one way and then the other, and not a shake.
    expect(says(staged(face({ atS: 1, expression: 'neutral', headTurnDeg: 40 }, { atS: 4, expression: 'neutral', headTurnDeg: -40 }, { atS: 7, expression: 'neutral' }), frame('CU')))).toEqual([
      '1 turns the head to their left', '4 turns the head to their right', '7 turns the head back to the front',
    ]);
  });

  it('tell a head that turns away though its face cannot be seen, and a return only from a turn that was told', () => {
    const looksAway = face({ atS: 0, expression: 'smile' }, { atS: 2, expression: 'smile', headTurnDeg: -60 }, { atS: 4, expression: 'smile' });
    // From her left, a look to her right is of the back of the head.
    expect(told(staged(looksAway, frame('CU', 'left')))).toMatchObject({ unseen: true, moments: [
      { atS: 0, words: 'ANA smiles warmly, lips closed' }, { atS: 2, words: 'ANA turns the head to their right', weight: 100 }, { atS: 4, words: 'ANA turns the head back to the front' },
    ] });
    // Turned while she is out of the picture: she comes in with the head away, and that is no turn. She turns it back in it.
    const comesIn = staged(looksAway, { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 9, z: 0, gait: 'stand', faceHeadingDeg: 180, holdS: 2.5 }, { time: 3.5, x: 0, z: 0, gait: 'run', faceHeadingDeg: 180 }] }, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 1.5, lookAt: { x: 0, y: 1.6, z: 0 }, focalLengthMm: 50 } });
    expect(says(comesIn).filter((said) => said.includes('head'))).toEqual(['4 turns the head back to the front']);
  });

  it('tell no turn of a head that was turned all the time, when the camera comes to it', () => {
    const turned = face({ atS: 0, expression: 'neutral', headTurnDeg: 40 }, { atS: 4, expression: 'smile', headTurnDeg: 40 });
    const camera = (time: number, x: number) => ({ time, x: 0, y: 1.6, z: 1.5, lookAt: { x, y: 1.6, z: 0 }, focalLengthMm: 50 });
    const comesTo = staged(turned, { op: 'set_camera_marks', shotId: 'sh1', marks: [camera(0, 9), camera(2, 0)] });
    expect(says(comesTo)).toEqual(['4 smiles warmly, lips closed']);
    const pushed = staged(turned, frame('CU'), { op: 'apply_camera_move', shotId: 'sh1', presetId: 'slow-push-in', subjectId: 'ana' });
    // A lock from before looks under her head at first, and comes to it.
    const before = structuredClone(pushed);
    delete before.scenes[0]!.shots[0]!.camera.trackComposes;
    expect(says(before).join(' ')).not.toContain('head');
    // One that composes has it from the start, as a still picture has.
    expect(says(pushed)).toEqual(says(staged(turned, frame('CU'))));
  });

  it('join what the head does into one plain sentence', () => {
    const both = staged(face({ atS: 1, expression: 'smirk', headTurnDeg: 30, headNodDeg: -20, headTiltDeg: 12 }, { atS: 4, expression: 'smirk' }), frame('CU'));
    expect(says(both)).toEqual(['1 smirks, turns the head to their left, lifts the chin and tilts it to their right', '4 turns the head back to the front, lowers the chin again and straightens it']);
  });

  it('leave a tongue out of the picture that a line is spoken with, and say so', () => {
    const doc = staged(face({ atS: 1, expression: 'tongue-out' }, { atS: 5, expression: 'smile' }), { op: 'set_cues', shotId: 'sh1', cues: [{ cueId: 'l1', kind: 'line', atS: 1, by: 'ana', text: 'Hello, it is so good to see you' }] }, frame('CU'));
    expect(says(doc)).toEqual(['5 smiles warmly, lips closed']);
    expect(told(doc).missing).toEqual([expect.stringMatching(/^ANA has the tongue out at 1 s and speaks then, which nobody can/)]);
    expect(says(staged(face({ atS: 1, expression: 'tongue-out' }), frame('CU')))).toEqual(['1 sticks the tongue out']);
  });

  it('ask how an actor without a label should look, since nothing else says who is filmed', () => {
    const looks = (assetId: string) => {
      const made = applyLayoutOps(createLayoutDoc(), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'x', assetId, x: 0, z: 0 }]);
      if (!made.ok) throw new Error(JSON.stringify(made.errors));
      return buildLayoutHandoff(made.doc, 'sh1', MUSE).missing.find((line) => line.startsWith('Looks:'));
    };
    expect(looks('person.actor')).toMatch(/^Looks: how the person and the place should look/);
    expect(looks('person.woman')).toMatch(/^Looks: how the place should look/);
  });

  it('call no expression one where there is none, and say when one that stays grows', () => {
    expect(says(staged(face({ atS: 0, expression: 'neutral' }, { atS: 2, expression: 'smile', strength: 0 }), frame('CU')))).toEqual([]);
    expect(says(staged(face({ atS: 1, expression: 'smile', strength: 0.4 }, { atS: 3, expression: 'smile' }, { atS: 5, expression: 'smile', strength: 0.95 }), frame('CU')))).toEqual([
      '1 smiles warmly, lips closed, only slightly', '3 smiles warmly, lips closed, more than before',
    ]);
  });

  it('leave the mouth to the words where the person says a line of their own', () => {
    const says1 = (expression: string, by = 'ana', atS = 1) => says(staged(face({ atS: 1, expression }), { op: 'set_cues', shotId: 'sh1', cues: [{ cueId: 'l1', kind: 'line', atS, by, text: 'Hello, it is so good to see you' }] }, frame('CU')));
    expect(says1('smile')).toEqual(['1 smiles warmly while speaking']);
    expect(says1('angry')).toEqual(['1 glares, brows down while speaking']);
    expect(says1('scream')).toEqual(['1 screams the words']);
    // Said later under the same face: the mouth is not told, and nor is speaking.
    expect(says1('grin', 'ana', 5)).toEqual(['1 breaks into a wide grin']);
    // Somebody else's line, and a face that has gone before the line begins, change nothing.
    const other = staged({ op: 'add_entity', sceneId: 'sc1', entityId: 'bo', assetId: 'person.man', x: 3, z: 0 }, face({ atS: 1, expression: 'smile' }, { atS: 3, expression: 'neutral' }), { op: 'set_cues', shotId: 'sh1', cues: [{ cueId: 'l1', kind: 'line', atS: 1, by: 'bo', text: 'Hello' }, { cueId: 'l2', kind: 'line', atS: 5, by: 'ana', text: 'Hello' }] }, frame('CU'));
    expect(says(other)[0]).toBe('1 smiles warmly, lips closed');
  });

  it('are told by the best view while they last, from when they are in it', () => {
    const pushIn = [frame('WS'), { ...frame('CU'), atS: 5, mode: 'add_mark' }];
    expect(told(staged(face({ atS: 0, expression: 'smile' }), ...pushIn)).moments).toEqual([expect.objectContaining({ atS: 0, weight: 100 })]);
    // Angry since 1 s with her back to the camera, and turned round by 4 s.
    const turned = staged(face({ atS: 1, expression: 'angry' }), { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 0, z: 0, gait: 'stand', faceHeadingDeg: 0, holdS: 3 }, { time: 4, x: 0, z: 0, gait: 'stand', faceHeadingDeg: 180 }] }, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 1.5, lookAt: { x: 0, y: 1.6, z: 0 }, focalLengthMm: 50 } });
    const { moments } = told(turned);
    expect(moments).toEqual([expect.objectContaining({ words: 'ANA glares, brows down and mouth tight', weight: 100 })]);
    expect(moments[0]!.atS).toBeGreaterThan(1);
  });

  it('take nothing of what the body does out of the prompt with a turn of the head', () => {
    const shakes = { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['ana'], presetId: 'shake-no', startS: 0 };
    const moves = (...ops: Record<string, unknown>[]) => movementMoments.momentsOf(asked(staged(shakes, ...ops, frame('MS')))).moments;
    expect(moves()).toHaveLength(1);
    expect(moves(face({ atS: 7, expression: 'smile', headTurnDeg: 20 }))).toEqual(moves());
    // Nor add to it where the neck stops a head that both of them turn: a pause stays one.
    for (const presetId of ['facepalm', 'thinking-chin', 'bow-formal', 'kiss-lean', 'ko-collapse']) {
      const does = (...ops: Record<string, unknown>[]) => movementMoments.momentsOf(asked(staged({ op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['ana'], presetId, startS: 0 }, ...ops, frame('MS')))).moments;
      expect(does(face({ atS: 0, expression: 'smile', headTurnDeg: 80, headNodDeg: 45 })), presetId).toEqual(does());
    }
  });

  it('are in the prompt, and a face that changes is not called a body that moves on the spot', () => {
    const doc = staged(face(...Array.from({ length: 12 }, (_, index) => ({ atS: 0.4 * index, expression: index % 2 ? 'laugh' : 'angry', headTurnDeg: index % 2 ? 40 : -40 }))), frame('CU'));
    expect(movementMoments.momentsOf(asked(doc)).moments).toEqual([]);
    expect(movementMoments.momentsOf(asked(staged({ op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['ana'], presetId: 'wave', startS: 0 }, grin, frame('MS')))).moments).toEqual([expect.objectContaining({ words: 'ANA moves on the spot' })]);
    expect(buildLayoutHandoff(staged(grin, frame('CU')), 'sh1', MUSE).parts.action).toBe('1 s, ANA breaks into a wide grin, teeth showing. 3 s, ANA looks sad, brows lifted and mouth down, only slightly.');
  });
});
