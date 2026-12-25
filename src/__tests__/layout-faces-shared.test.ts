// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { drawnPerson } from '@/lib/layout-drawn-head';
import { faceBeats } from '@/lib/layout-face';
import { SceneFaces } from '@/lib/layout-face-report';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport, LAYOUT_VIEW_MEASURES, projectPoint } from '@/lib/layout-shot-report';
import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// A report looks at a face in every shot of its scene, and where somebody is can hang on everybody they
// ride. Each moment is worked out once for all who ask, or one valid layout holds the server for seconds.
afterEach(() => vi.restoreAllMocks());

interface Heavy { actors: number; marks: number; shots: number; expressions: number; lengthS: number; rides: boolean; locked: boolean }

/** Actors who go about, each riding the one before, and shots that are locked on the last of them. */
function heavy({ actors, marks, shots, expressions, lengthS, rides, locked }: Heavy): LayoutDoc {
  const doc = createLayoutDoc({ docId: 'heavy', name: 'Heavy' });
  const scene = doc.scenes[0]!;
  const ids = Array.from({ length: actors }, (_, index) => `p${index}`);
  const place = (who: number, k: number) => ({ x: who * 2 - actors + Math.round(Math.sin(k) * 20) / 100, y: 0, z: Math.round(Math.cos(k) * 20) / 100 });
  scene.entities = ids.map((id, index) => ({
    id, assetId: 'person.actor', name: id, label: { text: id.toUpperCase(), color: '#3b82f6' }, transform: { position: place(index, 0), rotationY: 0, scale: 1 },
    ...(rides && index > 0 ? { attachedTo: ids[index - 1], attachedLocal: { x: 0.5, y: 0, z: 0.5, rotY: 0.1 } } : {}),
  }));
  const [base] = scene.shots;
  scene.shots = Array.from({ length: shots }, (_, index) => ({
    ...base!, id: `sh${index + 1}`, name: `Shot ${index + 1}`, duration: lengthS,
    camera: { ...base!.camera, markSeq: 1, marks: [{ id: `sh${index + 1}.c1`, position: { x: index, y: 1.6, z: 30 }, pan: 0, tilt: 0, roll: 0, focalLength: 24, time: 0, hold: 0, easeIn: 0, easeOut: 0 }], ...(locked ? { trackEntityId: ids[actors - 1]! } : {}) },
  }));
  scene.blocking[0]!.tracks = ids.map((entityId, who) => ({
    entityId, markSeq: marks,
    marks: Array.from({ length: marks }, (_, k) => ({ id: `${entityId}.m${k + 1}`, position: place(who, k), time: Math.round(k * (lengthS / marks) * 100) / 100, hold: 0, gait: 'walk' as const, easeIn: 0.5, easeOut: 0.5 })),
    layers: { face: faceBeats(Array.from({ length: expressions }, (_, k) => ({ atS: Math.round(((k + 0.5) * (lengthS / expressions) + who * 0.01) * 100) / 100, expression: k % 2 ? 'smile' : 'frown' }))) },
  }));
  return doc;
}

describe('a report on faces that ride one another', () => {
  it('works each moment out once for everybody in the chain and every shot, and never a path twice', () => {
    const doc = heavy({ actors: 40, marks: 20, shots: 12, expressions: 15, lengthS: 60, rides: true, locked: true });
    expect(validateLayoutDoc(doc)).toEqual([]);
    const evaluate = vi.spyOn(ShotEvaluator.prototype, 'evaluate');
    const report = buildLayoutShotReport(doc, 'sh1');
    const looked = evaluate.mock.calls.length;
    evaluate.mockClear();
    const plain = structuredClone(doc);
    for (const track of plain.scenes[0]!.blocking[0]!.tracks) delete track.layers;
    buildLayoutShotReport(plain, 'sh1');
    // 120 half seconds, and where each of 600 expressions begins and ends: for forty who ride, not for each of them.
    expect(looked - evaluate.mock.calls.length).toBeLessThanOrEqual(120 + 2 * 600 + 1);
    expect(report.lines.find(({ name }) => name === 'FACES')!.whole).not.toContain('not looked at');
  });

  it('has each of them where the shot plays them, whoever they ride or board', () => {
    const made = applyLayoutOps(createLayoutDoc(), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'cart', assetId: 'vehicle.pickup', x: 0, z: 0 },
      { op: 'set_marks', shotId: 'sh1', entityId: 'cart', marks: [{ time: 0, x: 0, z: 0, gait: 'walk' }, { time: 8, x: 6, z: -3, gait: 'walk' }] },
      { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.actor', x: 0.5, z: 0.4, y: 1 },
      { op: 'attach_entity', entityId: 'ana', parentId: 'cart' },
      { op: 'add_entity', sceneId: 'sc1', entityId: 'bo', assetId: 'person.actor', x: 4, z: 3 },
      { op: 'set_marks', shotId: 'sh1', entityId: 'bo', marks: [{ time: 0, x: 4, z: 3, gait: 'walk' }, { time: 3, x: 3, z: -1, gait: 'walk' }] },
      ...['ana', 'bo'].map((entityId) => ({ op: 'perform_face', shotId: 'sh1', entityId, beats: [{ atS: 8, expression: 'smile' }] })),
      { op: 'set_camera', shotId: 'sh1', mark: { x: 6, y: 1.8, z: 3, lookAt: { x: 6, y: 1.8, z: -3 }, focalLengthMm: 35 } },
      { op: 'aim_lock', shotId: 'sh1', subjectId: 'ana' },
    ]);
    if (!made.ok) throw new Error(JSON.stringify(made.errors));
    const [scene] = made.doc.scenes;
    const [shot] = scene!.shots;
    // Boards at the mark: no operation does it, and a layout may hold it.
    scene!.blocking[0]!.tracks.find(({ entityId }) => entityId === 'bo')!.marks[1]!.attachTo = 'cart';
    const whole = new ShotEvaluator(scene!, shot!).evaluate(8);
    const faces = new SceneFaces(scene!, LAYOUT_VIEW_MEASURES).in(shot!);
    expect(faces.map(({ who }) => who).sort()).toEqual(['ana', 'bo']);
    expect(new SceneFaces(scene!, LAYOUT_VIEW_MEASURES, new ShotEvaluator(scene!, shot!)).in(shot!)).toEqual(faces);
    for (const { who, seen } of faces) {
      const { face } = drawnPerson(scene!.entities.find(({ id }) => id === who)!, whole.entities.find(({ entityId }) => entityId === who)!)!;
      const at = projectPoint(whole.camera, ASPECT_RATIOS[shot!.aspect], face!);
      expect(seen !== 'out', who).toBe(at.depth > 0 && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1);
    }
    expect(faces.some(({ seen }) => seen !== 'out')).toBe(true);
  });

  it('stops where there is too much to look at, says which were not looked at, and warns of none of them', () => {
    // No valid layout has this much: the ceiling is for the day a limit is raised.
    const doc = heavy({ actors: 40, marks: 2, shots: 1, expressions: 60, lengthS: 2000, rides: true, locked: false });
    const { lines, problems } = buildLayoutShotReport(doc, 'sh1');
    const { says, whole } = lines.find(({ name }) => name === 'FACES')!;
    const [, rest, from] = /; the (\d+) from ([\d.]+) on: not looked at, too many$/u.exec(says)!;
    expect(whole).toContain(`; the ${rest} from ${from} on: not looked at, too many`);
    expect(Number(rest)).toBeGreaterThan(100);
    expect(Number(rest)).toBeLessThan(2400);
    expect(Number(from)).toBeGreaterThan(100);
    expect(problems.filter(({ kind }) => kind === 'face_unseen')).toEqual([]);
  });

  it('says nothing against a face that another shot may show and was not looked at in', () => {
    const doc = heavy({ actors: 40, marks: 2, shots: 12, expressions: 60, lengthS: 200, rides: false, locked: false });
    const { lines, problems } = buildLayoutShotReport(doc, 'sh1');
    expect(lines.find(({ name }) => name === 'FACES')!.whole).not.toContain('not looked at');
    expect(problems.filter(({ kind }) => kind === 'face_unseen').length).toBeLessThan(40);
  });
});

describe('an evaluator', () => {
  const scene = heavy({ actors: 3, marks: 12, shots: 2, expressions: 2, lengthS: 12, rides: true, locked: true }).scenes[0]!;
  const [first, second] = scene.shots;

  it('gives the same with the paths of another, and its camera over entities worked out elsewhere', () => {
    const built = new ShotEvaluator(scene, first!);
    for (const shot of [first!, second!]) {
      const [own, shared] = [new ShotEvaluator(scene, shot), new ShotEvaluator(scene, shot, built)];
      for (let t = 0; t <= 12; t += 0.7) {
        expect(shared.evaluate(t)).toEqual(own.evaluate(t));
        expect(shared.cameraOver(built.evaluate(t).entities, t)).toEqual(own.evaluate(t).camera);
      }
    }
  });

  it.each([['who ride one another', true], ['on their own feet', false]])('gives the same with the bodies another shot was aimed at, a longer one too, of people %s', (_who, rides) => {
    const composing = heavy({ actors: 3, marks: 12, shots: 2, expressions: 2, lengthS: 12, rides, locked: true }).scenes[0]!;
    for (const shot of composing.shots) shot.camera.trackComposes = true;
    // It ends in the middle of a walk, and between two of the moments a body is read at.
    composing.shots[1]!.duration = 7.31;
    const built = new ShotEvaluator(composing, composing.shots[0]!);
    for (let t = 0; t <= 12; t += 0.35) built.evaluate(t);
    const [own, shared] = [new ShotEvaluator(composing, composing.shots[1]!), new ShotEvaluator(composing, composing.shots[1]!, built)];
    for (let t = 0; t <= 8; t += 0.35) {
      expect(shared.evaluate(t)).toEqual(own.evaluate(t));
      expect(shared.cameraOver(built.evaluate(Math.min(t, 7.31)).entities, t)).toEqual(own.evaluate(t).camera);
    }
    // Of a scene in which they go elsewhere it takes none.
    const moved = structuredClone(composing);
    for (const { marks } of moved.blocking[0]!.tracks) for (const mark of marks) mark.position.x += 5;
    expect(new ShotEvaluator(moved, moved.shots[1]!, built).evaluate(3)).toEqual(new ShotEvaluator(moved, moved.shots[1]!).evaluate(3));
  });

  it('takes no path over from a list of marks that is not the very same one', () => {
    const moved = structuredClone(scene);
    for (const mark of moved.blocking[0]!.tracks[0]!.marks) mark.position.x += 5;
    const built = new ShotEvaluator(scene, first!);
    expect(new ShotEvaluator(moved, first!, built).evaluate(3)).toEqual(new ShotEvaluator(moved, first!).evaluate(3));
    expect(new ShotEvaluator(moved, first!, built).evaluate(3)).not.toEqual(built.evaluate(3));
  });

  it('plays marks that are stored out of order as it plays them in order', () => {
    const shuffled = structuredClone(scene);
    for (const track of shuffled.blocking[0]!.tracks) track.marks.reverse();
    for (const t of [-1, 0, 0.4, 5.5, 11, 12]) expect(new ShotEvaluator(shuffled, first!).evaluate(t)).toEqual(new ShotEvaluator(scene, first!).evaluate(t));
  });
});
