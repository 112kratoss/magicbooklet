// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { cameraWords } from '@/lib/layout-handoff-camera';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { viewLayoutShot } from '@/lib/layout-handoff-view';
import { applyLayoutOps } from '@/lib/layout-ops';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';

// A video model drifts and pushes in where nobody tells it to hold, whether it is shown the clip or not.
const { models } = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const build = (ops: unknown[]): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const handed = (ops: unknown[], modelId: string) => buildLayoutHandoff(build(ops), 'sh1', layoutHandoffModel(models.find((model) => model.id === modelId)!)!);
/** What is said of the camera to a model that is shown the clip, and to one that is not. */
const toldOf = (doc: LayoutDoc) => {
  const view = viewLayoutShot(doc, 'sh1');
  return { clip: cameraWords(view, false), words: cameraWords(view) };
};
const told = (ops: unknown[]) => toldOf(build(ops));
const put = (entityId: string, assetId: string, x: number, z: number, headingDeg: number, extra = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, headingDeg, label: entityId.toUpperCase(), ...extra });
/** Heading 180 faces the camera, which stands on +Z and looks along -Z. */
const JUNE = put('june', 'person.woman', 0, 0, 180);
const still = (mark: Record<string, number> = {}) => ({ op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 6, panDeg: 0, tiltDeg: 0, focalLengthMm: 35, ...mark } });
const keys = (...marks: Array<Record<string, number>>) => ({ op: 'set_camera_marks', shotId: 'sh1', marks: marks.map((mark) => ({ x: 0, y: 1.5, z: 6, panDeg: 0, tiltDeg: 0, focalLengthMm: 35, ...mark })) });

describe('a camera on one locked key', () => {
  // A fight on a roof: 28 mm, 0.8 m up, 5.6 m away, both of them whole in the picture.
  const ROOF = [
    { op: 'update_shot', shotId: 'sh1', durationS: 8, notes: 'They settle it on the roof.' },
    put('kai', 'person.man', -0.9, 0, -90),
    put('ren', 'person.man', 0.9, 0, 90),
    { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1.5, by: 'kai', on: 'ren', move: 'jab', at: 'head', outcome: 'blocked' }, { atS: 4, by: 'ren', on: 'kai', move: 'hook', at: 'head', outcome: 'knocks_down' }] },
    still({ y: 0.8, z: 5.6, tiltDeg: 1, focalLengthMm: 28 }),
  ];

  it.each(['seedance-2-5', 'wan-2.7'])('is told to hold still, with the size, the side and the height, to %s, which is shown the clip', (modelId) => {
    const { parts, prompt } = handed(ROOF, modelId);
    expect(parts.camera).toBe('Wide shot from the side, at hip height. The camera holds still throughout.');
    expect(prompt).toContain(`\nCAMERA: ${parts.camera}\n`);
  });

  it('is told the same with its lens and its metres to a model that is not', () => {
    const { parts } = handed(ROOF, 'muse-video-2.0');
    expect(parts.camera).toBe('Wide shot from the side, 28 mm lens, at hip height (0.8 m). The camera holds still throughout.');
    expect(parts.shot).not.toMatch(/lens|above the ground/u);
  });
});

describe('when a camera is told to hold still', () => {
  it('is until its first move and after its last', () => {
    const { clip, words } = told([JUNE, keys({ time: 0, holdS: 3 }, { time: 5, z: 4 }, { time: 8, z: 4 })]);
    expect(clip).toBe('Opens on a wide shot from the front, at eye level. The camera holds still until 3 s, then moves as in the reference video until 5 s, then holds still.');
    expect(words).toBe('Opens on a wide shot from the front, 35 mm lens, at eye level (1.5 m). The camera holds still until 3 s. Then it pushes forward, 2 m, from 3 to 5 s. Then it holds still.');
  });

  it('is never while it moves, however slowly it sets off or wherever it ends', () => {
    // Out and back by six keys, which end where they began.
    const back = told([JUNE, keys({ time: 0 }, { time: 1, z: 5.5 }, { time: 2, z: 5 }, { time: 4, z: 4 }, { time: 6, z: 5 }, { time: 8 })]);
    expect(back.words).toContain('The camera moves, and comes back to where it began, over the whole shot.');
    expect(back.clip).toBe('Opens on a wide shot from the front, at eye level.');
    // A first second in which it has hardly left is not a second of holding still.
    expect(told([JUNE, keys({ time: 0 }, { time: 1, z: 5.95 }, { time: 8, z: 4 })]).clip).not.toContain('still');
  });

  it('is read off the shot alone, whatever its keys do once it is over', () => {
    const doc = build([JUNE, { op: 'update_shot', shotId: 'sh1', durationS: 14 }, keys({ time: 0 }, { time: 4, z: 4 }, { time: 9, z: 4 }, { time: 12, z: 8 })]);
    // A document may hold a camera key past its shot's end; no edit through the ops leaves one there.
    doc.scenes[0]!.shots[0]!.duration = 7;
    expect(toldOf(doc).clip).toMatch(/The camera moves as in the reference video until 4 s, then holds still\.$/u);
    doc.scenes[0]!.shots[0]!.duration = 11;
    expect(toldOf(doc).clip).toBe('Opens on a wide shot from the front, at eye level.');
  });

  it('is only where it does, for every camera move on offer', () => {
    const wrong = CAMERA_MOVE_PRESETS.flatMap(({ id }) => {
      const view = viewLayoutShot(build([JUNE, still({ z: 5 }), { op: 'apply_camera_move', shotId: 'sh1', presetId: id, subjectId: 'june' }]), 'sh1');
      const played = Array.from({ length: 81 }, (_, step) => view.at((view.shot.duration * step) / 80).camera);
      const [first] = played as [(typeof played)[number]];
      const off = (angle: number, from: number) => Math.abs(Math.atan2(Math.sin(angle - from), Math.cos(angle - from)));
      const moves = played.some(
        ({ position, pan, tilt, focalLength }) =>
          Math.hypot(position.x - first.position.x, position.y - first.position.y, position.z - first.position.z) > 0.2 || off(pan, first.pan) > 0.1 || off(tilt, first.tilt) > 0.1 || Math.abs(focalLength - first.focalLength) > 2,
      );
      return [cameraWords(view), cameraWords(view, false)].filter((words) => /holds still throughout|stays in its place/u.test(words) === moves).map((words) => `${id}: ${words}`);
    });
    expect(wrong).toEqual([]);
  });

  it('is of a camera in its place: not one that turns after somebody, shakes in a hand or rides on a car', () => {
    const walks = [put('june', 'person.woman', -3, 0, -90), { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: -3, z: 0, gait: 'walk' }, { time: 7, x: 3, z: 0, gait: 'walk' }] }];
    const aim = { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' };
    expect(told([...walks, still(), aim]).clip).toMatch(/The camera stays in its place throughout\. It keeps JUNE in its aim\.$/u);
    expect(told([...walks, keys({ time: 0, holdS: 4 }, { time: 6, z: 4 }), aim]).clip).toMatch(/The camera stays in its place until 4 s, then moves as in the reference video until 6 s, then stays in its place\.$/u);
    // Its aim is on somebody who goes nowhere, so it never turns.
    expect(told([JUNE, still(), aim]).clip).toMatch(/The camera holds still throughout\.$/u);
    expect(told([JUNE, still(), { op: 'set_camera_options', shotId: 'sh1', rig: 'handheld', rigIntensity: 1 }]).clip).toMatch(/The camera stays in its place throughout\. Handheld, with a natural shake\.$/u);
    const cab = put('cab', 'vehicle.sedan', 0, 0, 90);
    const mounted = told([cab, { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'cab' }]);
    expect(mounted.clip).toMatch(/The camera is fixed to CAB and rides with it\.$/u);
  });
});

describe('how the picture is told', () => {
  it('goes round somebody as far as the camera does', () => {
    const round = (presetId: string) => told([JUNE, still({ z: 5 }), { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 'june' }]).words;
    expect(round('orbit-180')).toMatch(/The camera circles to the right, 1\d m round, over the whole shot/u);
    expect(round('orbit-360')).toMatch(/circles to the right, all the way round, over the whole shot/u);
  });

  it('calls the sizes what a film set does', () => {
    const at = (z: number) => told([JUNE, still({ z })]).clip.split(',')[0];
    expect([14, 5.5, 3.4, 1.7, 1.1, 0.7].map(at)).toEqual([
      'Extreme wide shot from the front',
      'Wide shot from the front',
      'Full shot from the front',
      'Medium shot from the front',
      'Medium close-up from the front',
      'Close-up from the front',
    ]);
    // A car is measured by somebody who would stand there, and not by how low it is.
    expect(told([put('cab', 'vehicle.sedan', 0, 0, 90), still({ y: 0.5, z: 7 })]).clip).toBe('Wide shot from the side, at knee height. The camera holds still throughout.');
  });

  it('measures the height by whom it shows, and says where it looks up, down, or straight down', () => {
    const at = (who: unknown, mark: Record<string, number>) => told([who, still(mark)]).clip.replace(/^[^,]*, |\. The camera.*$/gu, '');
    expect([0.1, 0.5, 0.9, 1.3, 1.6, 2.2].map((y) => at(JUNE, { y }))).toEqual(['at ground level', 'at knee height', 'at hip height', 'at chest height', 'at eye level', 'from above head height']);
    expect(at(JUNE, { y: 6, tiltDeg: -40 })).toBe('from high above, looking down');
    expect(at(JUNE, { y: 0.4, z: 3, tiltDeg: 18 })).toBe('at knee height, looking up');
    // The same metre is the hip of a man and the eyes of a child.
    expect(at(put('leo', 'person.man', 0, 0, 180), { y: 1 })).toBe('at hip height');
    expect(at(put('mia', 'person.child', 0, 0, 180), { y: 1 })).toBe('at eye level');
    expect(told([JUNE, still({ y: 8, z: 0, tiltDeg: -90 })])).toEqual({
      clip: 'Extreme wide shot from directly above. The camera holds still throughout.',
      words: 'Extreme wide shot from directly above, 35 mm lens, 8 m up. The camera holds still throughout.',
    });
  });

  it('gives one side for all of them, and names whom it is of where they are turned different ways', () => {
    const pair = (kai: number, ren: number) => told([put('kai', 'person.man', -0.6, 0.6, kai), put('ren', 'person.man', 0.9, 0, ren), still({ z: 7 })]).clip.split(',')[0];
    expect(pair(-90, 90)).toBe('Wide shot from the side');
    expect(pair(0, 0)).toBe('Wide shot from behind');
    expect(pair(0, 180)).toBe('Wide shot from behind KAI');
    expect(pair(180, 0)).toBe('Wide shot facing KAI');
    expect(pair(90, 180)).toBe('Wide shot from the side of KAI');
  });

  it('says how it opens where somebody then comes nearer, and only the height where nobody is in view', () => {
    const walks = [put('june', 'person.woman', 0, -8, 180), { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: 0, z: -8, gait: 'walk' }, { time: 7, x: 0, z: 3.6, gait: 'walk' }] }];
    expect(told([...walks, still()]).clip).toBe('Opens on an extreme wide shot from the front, at eye level. The camera holds still throughout.');
    expect(told([still()])).toEqual({ clip: 'At eye level. The camera holds still throughout.', words: '35 mm lens, at eye level (1.5 m). The camera holds still throughout.' });
  });
});
