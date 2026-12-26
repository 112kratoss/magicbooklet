// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps, type LayoutApplyResult } from '@/lib/layout-ops';
import {
  LAYOUT_REPORT_RENDER_LIMIT,
  SIZE_FILL,
  buildLayoutReport,
  buildLayoutShotReport,
  layoutProblemSubject,
  projectPoint,
  renderLayoutShot,
  renderLayoutReport,
  sizeFromFill,
  type LayoutProblemKind,
} from '@/lib/layout-shot-report';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';
import { verticalFov } from '@/vendor/blockout/engine/camera';

// The shot report says what the camera sees without drawing anything (plan decision 4): who is in
// frame, where and how large, how fast things move, and what is wrong. The engine has no
// projection, so the report's own is checked against arithmetic done by hand, and its shot sizes
// against the engine's framing: a subject framed at a size has to read back as that size.

const ok = (result: LayoutApplyResult): LayoutDoc => {
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const build = (ops: unknown[], doc = createLayoutDoc()): LayoutDoc => ok(applyLayoutOps(doc, ops));
const deg = Math.PI / 180;
const person = (entityId: string, x: number, z: number, extra: Record<string, unknown> = {}) => ({
  op: 'add_entity',
  sceneId: 'sc1',
  entityId,
  assetId: 'person.man',
  x,
  z,
  label: entityId,
  ...extra,
});
const walkTo = (entityId: string, time: number, x: number, gait = 'walk') => ({
  op: 'add_mark',
  shotId: 'sh1',
  entityId,
  mark: { time, x, z: 0, gait },
});
const cameraAt = (x: number, y: number, z: number, lookAt: Record<string, unknown>) => ({
  op: 'set_camera',
  shotId: 'sh1',
  mark: { x, y, z, lookAt },
});
const kinds = (doc: LayoutDoc, options = {}): LayoutProblemKind[] =>
  buildLayoutShotReport(doc, 'sh1', options).problems.map((problem) => problem.kind);

describe('projection, against cases computed by hand (Super 35, 35 mm)', () => {
  // 16:9 crops the 24.89 x 18.66 mm gate to 24.89 x 14.0006 mm:
  // tan(vfov / 2) = 14.0006 / 70 and tan(hfov / 2) = 24.89 / 70.
  const vfov169 = verticalFov('super35', 35, '16:9');
  const tanV = 24.89 / (16 / 9) / 70;
  const tanH = 24.89 / 70;
  const camera = (x: number, y: number, z: number, panDeg: number, tiltDeg: number, rollDeg = 0, vfov = vfov169) => ({
    position: { x, y, z },
    pan: panDeg * deg,
    tilt: tiltDeg * deg,
    roll: rollDeg * deg,
    vfov,
  });

  it("starts from the engine's field of view, which is the gate arithmetic", () => {
    expect(Math.tan(vfov169 / 2)).toBeCloseTo(tanV, 12);
  });

  it('puts a point straight ahead in the centre, at its depth', () => {
    const p = projectPoint(camera(0, 1.6, 5, 0, 0), 16 / 9, { x: 0, y: 1.6, z: 0 });
    expect(p.x).toBeCloseTo(0.5, 4);
    expect(p.y).toBeCloseTo(0.5, 4);
    expect(p.depth).toBeCloseTo(5, 4);
  });

  it('puts the frame edges at depth times the tangent of the half angle', () => {
    expect(projectPoint(camera(0, 1.6, 5, 0, 0), 16 / 9, { x: 5 * tanH, y: 1.6, z: 0 }).x).toBeCloseTo(1, 4);
    expect(projectPoint(camera(0, 1.6, 5, 0, 0), 16 / 9, { x: 0, y: 1.6 + 5 * tanV, z: 0 }).y).toBeCloseTo(0, 4);
    // 1 m right at 5 m: ndc = 1 / (5 x 0.355571) = 0.562437, so x = 0.781219.
    expect(projectPoint(camera(0, 1.6, 5, 0, 0), 16 / 9, { x: 1, y: 1.6, z: 0 }).x).toBeCloseTo(0.781219, 4);
  });

  it('pan +90 looks toward -X, with -Z on the right of frame', () => {
    const p = projectPoint(camera(5, 1.6, 0, 90, 0), 16 / 9, { x: 0, y: 1.6, z: -1 });
    expect(p.depth).toBeCloseTo(5, 4);
    expect(p.x).toBeCloseTo(0.781219, 4);
    expect(p.y).toBeCloseTo(0.5, 4);
  });

  it('tilt -45 from (0, 5, 5) centres the origin, and a point a metre further sits higher', () => {
    const tilted = camera(0, 5, 5, 0, -45);
    const origin = projectPoint(tilted, 16 / 9, { x: 0, y: 0, z: 0 });
    expect(origin.x).toBeCloseTo(0.5, 4);
    expect(origin.y).toBeCloseTo(0.5, 4);
    expect(origin.depth).toBeCloseTo(Math.SQRT2 * 5, 4);
    // d = (0, -5, -6): along up (0, .7071, -.7071) it is 0.70711, along forward (0, -.7071, -.7071) 7.77817.
    const further = projectPoint(tilted, 16 / 9, { x: 0, y: 0, z: -1 });
    expect(further.y).toBeCloseTo((1 - 0.707107 / (7.778175 * tanV)) / 2, 4);
    expect(further.y).toBeLessThan(0.5);
  });

  it('roll +90 turns screen-right toward world up', () => {
    const p = projectPoint(camera(0, 1.6, 5, 0, 0, 90), 16 / 9, { x: 0, y: 2.1, z: 0 });
    expect(p.x).toBeCloseTo((0.5 / (5 * tanH) + 1) / 2, 4);
    expect(p.y).toBeCloseTo(0.5, 4);
  });

  it('9:16 keeps the whole gate height and narrows the width', () => {
    const vfov = verticalFov('super35', 35, '9:16');
    expect(Math.tan(vfov / 2)).toBeCloseTo(18.66 / 70, 12);
    const edge = { x: 5 * (18.66 / 70) * (9 / 16), y: 1.6, z: 0 };
    expect(projectPoint(camera(0, 1.6, 5, 0, 0, 0, vfov), 9 / 16, edge).x).toBeCloseTo(1, 4);
  });

  it('gives a point behind the camera a negative depth', () => {
    expect(projectPoint(camera(0, 1.6, 5, 0, 0), 16 / 9, { x: 0, y: 1.6, z: 10 }).depth).toBeLessThan(0);
  });
});

describe('shot sizes', () => {
  it("takes its thresholds from the engine's table", () => {
    expect(SIZE_FILL.FS).toBeCloseTo(0.92, 9);
    expect(SIZE_FILL.MS).toBeCloseTo(0.92 / 0.45, 9);
    expect(sizeFromFill(0.1)).toBe('EWS');
    expect(sizeFromFill(0.9)).toBe('FS');
    expect(sizeFromFill(2)).toBe('MS');
    expect(sizeFromFill(20)).toBe('ECU');
  });

  const cases = ['EWS', 'WS', 'FS', 'MS', 'MCU', 'CU', 'ECU'].flatMap((size) =>
    [24, 35, 85].map((focal) => [size, focal] as const),
  );
  it.each(cases)('a subject framed at %s on a %i mm lens reads back as that size, facing the camera', (size, focal) => {
    const doc = build([
      person('ana', 0, 0),
      { op: 'frame_subject', shotId: 'sh1', subjectIds: ['ana'], size, focalLengthMm: focal },
    ]);
    const sample = buildLayoutShotReport(doc, 'sh1').subjects[0]!.samples[0]!;
    expect(sample).toMatchObject({ inFrame: true, size, facing: 'front' });
  });
});

describe('problems', () => {
  it('overlap: two people on one spot, but not a metre apart', () => {
    const lookAtA = cameraAt(0, 1.6, 6, { entityId: 'a' });
    expect(kinds(build([person('a', 0, 0), person('b', 0.2, 0), lookAtA]))).toContain('overlap');
    expect(kinds(build([person('a', 0, 0), person('b', 1, 0), lookAtA]))).not.toContain('overlap');
  });

  it('overlap: a car driving through a person, at the moment it does', () => {
    const doc = build([
      person('a', 0, 0),
      { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: -30, z: 0, headingDeg: -90 },
      walkTo('car', 6, 30, 'run'),
      cameraAt(0, 1.6, 12, { entityId: 'a' }),
    ]);
    const overlap = buildLayoutShotReport(doc, 'sh1').problems.find((problem) => problem.kind === 'overlap')!;
    expect(overlap.t).toBeGreaterThan(2.5);
    expect(overlap.t).toBeLessThan(3.5);
    expect(overlap.entityIds).toEqual(['a', 'car']);
    // The car has no label: it is said by what it is, with the id an edit names it by.
    expect(overlap.message).toMatch(/^a and Sedan \(car\) overlap at \d+(\.\d)?s$/);
  });

  // A problem's line is the only place an agent, or the assistant's own model, learns which entity
  // is meant: the report it is sent keeps the kind, the severity and this line, and the view gives
  // ids, assets and labels, never a name. So a line says a label, or what the thing is and its id.
  describe('how a problem says which entity it means', () => {
    const lines = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1').problems.map((problem) => problem.message);

    it('tells two of a kind apart by their ids', () => {
      const man = (entityId: string, x: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x, z: 0 });
      const said = lines(build([person('a', 0, 0), man('m1', 0.1), man('m2', -0.1), cameraAt(0, 1.6, 6, { entityId: 'a' })]));
      expect(said).toContain('a and Man (m1) overlap at 0s');
      expect(said).toContain('a and Man (m2) overlap at 0s');
      expect(said).toContain('Man (m1) and Man (m2) overlap at 0s');
    });

    it('says a labelled entity by its label alone, as it always did', () => {
      const said = lines(build([person('a', 0, 0, { label: 'AMARA' }), person('b', 0.1, 0, { label: 'KENJI' }), cameraAt(0, 1.6, 6, { entityId: 'a' })]));
      expect(said).toContain('AMARA and KENJI overlap at 0s');
    });

    it('says one whose label was cleared by its asset and id, not by the name it was placed under', () => {
      const doc = build([
        person('a', 0, 0),
        person('june', 0.1, 0, { label: 'JUNE', assetId: 'person.woman' }),
        { op: 'set_label', entityId: 'june', label: null },
        cameraAt(0, 1.6, 6, { entityId: 'a' }),
      ]);
      // The name stays "JUNE". The studio's outline still draws it for the creator; an agent and the model are shown no such word.
      expect(doc.scenes[0]!.entities[1]).toMatchObject({ id: 'june', name: 'JUNE' });
      expect(doc.scenes[0]!.entities[1]!.label).toBeUndefined();
      expect(lines(doc)).toContain('a and Woman (june) overlap at 0s');
    });

    // The engine words this warning itself, by `label || name`: two unlabelled men both read
    // "Man: leg 1 …" with no id, and a cleared label read "JUNE".
    it('says the gait warning by the same rule as every other line', () => {
      const man = (entityId: string, z: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x: -10, z });
      const hurry = (entityId: string, z: number) => ({ op: 'add_mark', shotId: 'sh1', entityId, mark: { time: 3, x: 10, z, gait: 'walk' } });
      const said = lines(
        build([
          man('m1', 0),
          man('m2', 3),
          person('june', -10, 6, { label: 'JUNE', assetId: 'person.woman' }),
          { op: 'set_label', entityId: 'june', label: null },
          person('k', -10, 9, { label: 'KENJI' }),
          hurry('m1', 0),
          hurry('m2', 3),
          hurry('june', 6),
          hurry('k', 9),
          cameraAt(0, 1.6, 25, { x: 0, y: 1, z: 0 }),
        ]),
      ).filter((line) => line.includes(': leg 1 at '));
      expect(said.map((line) => line.slice(0, line.indexOf(':')))).toEqual(['Man (m1)', 'Man (m2)', 'Woman (june)', 'KENJI']);
    });

    it('says the id alone where there is no such entity', () => {
      expect(layoutProblemSubject(undefined, 'gone')).toBe('gone');
      const [labelled, plain] = build([person('a', 0, 0, { label: 'AMARA' }), { op: 'add_entity', sceneId: 'sc1', entityId: 'table', assetId: 'furniture.diningTable', x: 4, z: 0 }]).scenes[0]!.entities;
      expect(layoutProblemSubject(labelled, 'a')).toBe('AMARA');
      expect(layoutProblemSubject(plain, 'table')).toBe('Dining table (table)');
    });
  });

  it('below the floor: a mark and a camera key under y = 0', () => {
    const doc = build([person('a', 0, 0), walkTo('a', 4, 1), cameraAt(0, 1.6, 6, { entityId: 'a' })]);
    // The operations and the validator refuse both, so the bad values are written straight in:
    // the report has to stand on its own when it is handed a document that was not checked.
    doc.scenes[0]!.blocking[0]!.tracks[0]!.marks[1]!.position.y = -1;
    doc.scenes[0]!.shots[0]!.camera.marks[0]!.position.y = -0.5;
    expect(kinds(doc).filter((kind) => kind === 'below_floor')).toHaveLength(2);
  });

  it('the camera inside an object', () => {
    const doc = build([
      person('a', 0, -6),
      { op: 'add_entity', sceneId: 'sc1', entityId: 'van', assetId: 'vehicle.van', x: 0, z: 0 },
      cameraAt(0, 1.2, 0.5, { entityId: 'a' }),
    ]);
    expect(kinds(doc)).toContain('camera_inside_object');
  });

  it('impossible speed: the operations take a hard sprint (under 1.5 times a run), the report flags it (over 1.2)', () => {
    const wide = cameraAt(0, 1.6, 25, { x: 0, y: 1, z: 0 });
    // 30 m in 3 s is 10 m/s on average and more at the peak of the easing: between 10.8 and 13.5.
    expect(kinds(build([person('a', -15, 0), walkTo('a', 3, 15, 'run'), wide]))).toContain('impossible_speed');
    expect(kinds(build([person('a', -15, 0), walkTo('a', 7, 15, 'run'), wide]))).not.toContain('impossible_speed');
  });

  it('gait warning: a walk at running pace', () => {
    const doc = build([person('a', -10, 0), walkTo('a', 3, 10), cameraAt(0, 1.6, 20, { x: 0, y: 1, z: 0 })]);
    const warning = buildLayoutShotReport(doc, 'sh1').problems.find((problem) => problem.kind === 'gait_speed');
    expect(warning).toMatchObject({ severity: 'warning', entityIds: ['a'] });
  });

  it('never in frame: a labelled subject behind the camera', () => {
    const doc = build([person('a', 0, 10), person('b', 0, -3), cameraAt(0, 1.6, 4, { entityId: 'b' })]);
    const never = buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'never_in_frame');
    expect(never.map((problem) => problem.entityIds)).toEqual([['a']]);
  });

  it('a still camera, only when a move was asked for', () => {
    const still = build([person('a', 0, 0), cameraAt(0, 1.6, 5, { entityId: 'a' })]);
    expect(kinds(still, { cameraMoveRequested: true })).toContain('static_camera');
    expect(kinds(still)).not.toContain('static_camera');
    const moving = build([{ op: 'apply_camera_move', shotId: 'sh1', presetId: 'slow-push-in', subjectId: 'a' }], still);
    expect(kinds(moving, { cameraMoveRequested: true })).not.toContain('static_camera');
  });

  it('none, for two people facing each other in a clean two-shot', () => {
    const doc = build([
      person('a', -1, 0, { headingDeg: -90 }),
      person('b', 1, 0, { headingDeg: 90 }),
      { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a', 'b'], size: 'MS' },
    ]);
    expect(buildLayoutShotReport(doc, 'sh1').problems).toEqual([]);
  });
});

const car = (entityId: string, x: number, z: number, extra: Record<string, unknown> = {}) =>
  person(entityId, x, z, { assetId: 'vehicle.sedan', ...extra });
const set = (kit: string) => ({ op: 'set_environment', sceneId: 'sc1', kit });
/** The same as it was saved before a street went on past its 30 m. */
const older = (doc: LayoutDoc): LayoutDoc => {
  const saved = structuredClone(doc);
  for (const { entities } of saved.scenes) for (const entity of entities) if (entity.assetId === 'env.cityStreet') delete entity.params;
  return saved;
};
const messages = (doc: LayoutDoc, severity: string): string[] =>
  buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.severity === severity).map((problem) => problem.message);

describe('a subject off the floor of its set', () => {
  const wide = cameraAt(0.5, 0.74, 7.1, { x: 1.15, y: 1.08, z: 0 });

  it('is named, with the floor and how far off it goes: the first real street', () => {
    // Cars 21 to 62 m ahead on a street 30 m long read "PROBLEMS: none" (2026-12-23).
    const doc = older(build([
      set('env.cityStreet'),
      car('hero', 1.9, 0),
      car('taxi', 1.9, -21, { label: undefined }),
      car('near', -1.9, -14),
      { op: 'add_mark', shotId: 'sh1', entityId: 'near', mark: { time: 8, x: -1.9, z: 20, gait: 'walk' } },
      car('far', -3.8, -41),
      wide,
    ]));
    const off = buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'off_floor');
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ severity: 'warning', entityIds: ['taxi', 'far', 'near'] });
    // With no label a subject is named by what it is and its id, as in every other line.
    expect(off[0]!.message).toMatch(
      /^off the floor of City street, which is x -15 to 15 and z -15 to 15: Sedan \(taxi\) from 0s, as far as \(1\.9, -21\), far from 0s, as far as \(-3\.8, -41\), near from \d\.\ds, as far as \(-1\.9, 20\)$/,
    );
  });

  it('is not said of what stands on it, of what flies, of a rider beside its car, or without a set', () => {
    const none = (ops: unknown[]) => expect(kinds(older(build(ops)))).not.toContain('off_floor');
    none([set('env.cityStreet'), car('a', 1.9, -15), wide]);
    none([set('env.cityStreet'), person('jet', 0, -80, { assetId: 'vehicle.plane', y: 20 }), wide]);
    none([car('a', 1.9, -60), wide]);
    // Nor on a street that goes on, up to where it is closed.
    expect([-60, -149, -160].map((z) => kinds(build([set('env.cityStreet'), car('a', 1.9, z), wide])).includes('off_floor'))).toEqual([false, false, true]);
    none([set('env.sky'), car('a', 1.9, -60), wide]);
    const ridden = older(build([set('env.cityStreet'), car('a', 1.9, -21), person('driver', 1.9, -21), { op: 'attach_entity', entityId: 'driver', parentId: 'a' }, wide]));
    expect(buildLayoutShotReport(ridden, 'sh1').problems.find((problem) => problem.kind === 'off_floor')!.entityIds).toEqual(['a']);
  });

  it('is not said of a thing with some of itself still over the edge, such as a car that drives in', () => {
    // The studio's own sample has a sedan that starts a metre past the edge of the street.
    const sample = buildSampleLayout();
    for (const { shots } of sample.scenes) for (const shot of shots) expect(buildLayoutShotReport(sample, shot.id).problems, shot.id).toEqual([]);

    const off = (ops: unknown[]) => kinds(older(build([set('env.cityStreet'), ...ops, wide]))).includes('off_floor');
    // Its own half length is what a sedan may be past the edge (2.4 m), and a person (0.3 m).
    expect([off([car('a', 1.9, -17.3)]), off([car('a', 1.9, -17.5)])]).toEqual([false, true]);
    expect([off([car('a', 1.9, -19, { scale: 2 })]), off([car('a', 1.9, -20, { scale: 2 })])]).toEqual([false, true]);
    expect([off([person('a', 15.2, 0)]), off([person('a', 15.5, 0)])]).toEqual([false, true]);
  });

  it('is not said where the set does not stand where its measures are true', () => {
    // No operation moves a set. A document that has one moved is not judged by a floor it has not got.
    const doc = older(build([set('env.cityStreet'), car('a', 1.9, -40), wide]));
    expect(kinds(doc)).toContain('off_floor');
    doc.scenes[0]!.entities.find((entity) => entity.assetId === 'env.cityStreet')!.transform.position.z = -40;
    expect(kinds(doc)).not.toContain('off_floor');
  });

  it('stays one line of a size, however many stand off it', () => {
    const doc = build([set('env.alley'), ...Array.from({ length: 40 }, (_, i) => person(`p${i}`, 30 + i, 0, { label: `Someone with a long name, number ${i}` })), wide]);
    const [line] = messages(doc, 'warning').filter((message) => message.startsWith('off the floor'));
    expect(line).toMatch(/ and 34 more$/);
    expect(line!.length).toBeLessThan(600);
  });
});

describe('the speed of a vehicle', () => {
  const drive = (assetId: string, metres: number, seconds: number, gait?: string) =>
    build([
      person('a', 0, 0, { assetId, label: undefined }),
      { op: 'add_mark', shotId: 'sh1', entityId: 'a', mark: { time: seconds, x: 0, z: -metres, ...(gait ? { gait } : {}) } },
      cameraAt(0, 30, 30, { x: 0, y: 0, z: 0 }),
    ]);

  it('is judged as the vehicle’s, whatever word its marks carry: no human gait is ever suggested', () => {
    // The three edits of the first real use: a car at 3 to 8 m/s as "run", as "jog", and slower still.
    for (const gait of [undefined, 'walk', 'jog', 'run', 'stand', 'crouch']) {
      for (const metres of [4, 24, 64]) {
        expect(buildLayoutShotReport(drive('vehicle.sedan', metres, 8, gait), 'sh1').problems, `${gait} ${metres} m`).toEqual([]);
      }
    }
  });

  it('is still said where no vehicle of the kind does it', () => {
    const [line, ...rest] = messages(drive('vehicle.sedan', 200, 3), 'warning');
    expect(rest).toEqual([]);
    expect(line).toMatch(/^Sedan \(a\) moves at \d+(\.\d)? m\/s at \d(\.\d)?s, faster than its kind goes \(about 33 m\/s at most\): give it more time or less distance$/);
    expect(messages(drive('vehicle.bicycle', 120, 6), 'warning')).toHaveLength(1);
    expect(messages(drive('vehicle.motorcycle', 120, 6), 'warning')).toEqual([]);
    expect(messages(drive('vehicle.plane', 400, 5), 'warning')).toEqual([]);
  });

  it('leaves the engine’s own car chase and a person’s gait as they were', () => {
    const chase = build([{ op: 'stage_routine', shotId: 'sh1', kind: 'car_chase', performers: 6, idPrefix: 'c', x: 0, z: 0, style: 'weaving' }]);
    expect(kinds(chase)).not.toContain('impossible_speed');
    expect(kinds(chase)).not.toContain('gait_speed');
    expect(kinds(build([person('a', -10, 0), walkTo('a', 3, 10), cameraAt(0, 1.6, 20, { x: 0, y: 1, z: 0 })]))).toContain('gait_speed');
  });
});

describe('the report as a whole', () => {
  it('reports every shot of a scene, each from its own camera over the same blocking', () => {
    const doc = build([
      person('a', -3, 0),
      walkTo('a', 6, 3),
      cameraAt(0, 1.6, 9, { x: 0, y: 1, z: 0 }),
      { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2' },
      { op: 'set_camera', shotId: 'sh2', mark: { x: 0, y: 1.6, z: -9, lookAt: { x: 0, y: 1, z: 0 } } },
    ]);
    const [front, back] = buildLayoutReport(doc);
    expect([front!.shotId, back!.shotId]).toEqual(['sh1', 'sh2']);
    expect(front!.subjects[0]!.travelledM).toBeCloseTo(back!.subjects[0]!.travelledM, 6);
    // The same walk crosses frame left to right from the front and right to left from behind.
    const across = (report: typeof front) =>
      report!.subjects[0]!.samples.at(-1)!.screen!.x - report!.subjects[0]!.samples[0]!.screen!.x;
    expect(across(front)).toBeGreaterThan(0);
    expect(across(back)).toBeLessThan(0);
  });

  it('holds only finite numbers, whatever the shot', () => {
    const doc = build([
      person('a', 0, 0),
      {
        op: 'stage_routine',
        shotId: 'sh1',
        kind: 'chase',
        performers: 3,
        idPrefix: 'r',
        x: 0,
        z: -6,
        labels: ['One', 'Two', 'Three'],
      },
      { op: 'apply_camera_move', shotId: 'sh1', presetId: 'orbit-360', subjectId: 'a' },
    ]);
    const report = buildLayoutShotReport(doc, 'sh1');
    const bad: string[] = [];
    JSON.stringify(report, (key, value) => {
      if (typeof value === 'number' && !Number.isFinite(value)) bad.push(key);
      return value;
    });
    expect(bad).toEqual([]);
    expect(report.subjects).toHaveLength(4);
  });

  it('throws for a shot the document does not have', () => {
    expect(() => buildLayoutShotReport(createLayoutDoc(), 'nope')).toThrow('no shot "nope"');
  });

  it('as text stays under the limit even for a crowd, and says what it left out', () => {
    const doc = build([
      {
        op: 'stage_routine',
        shotId: 'sh1',
        kind: 'dance',
        performers: 30,
        idPrefix: 'd',
        x: 0,
        z: 0,
        labels: Array.from({ length: 30 }, (_, i) => `Dancer number ${i + 1}`),
      },
      cameraAt(0, 3, 18, { x: 0, y: 1, z: 0 }),
    ]);
    const text = renderLayoutReport(buildLayoutShotReport(doc, 'sh1'));
    expect(text.length).toBeLessThanOrEqual(LAYOUT_REPORT_RENDER_LIMIT);
    expect(text).toMatch(/\(\+\d+ more labelled subjects: d-\d+, d-\d+, /);
    expect(text.split('\n')[0]).toBe('SHOT sh1 "1A" 8s 24fps 16:9 super35 rig:sticks path:flow entities:30');
  });

  it('leaves out the lines of features whole, the last first, names them, and keeps longest those just changed', () => {
    const crowd = build([...Array.from({ length: 12 }, (_, i) => person(`p${i}`, i, 0, { label: `PERSON NUMBER ${i}` })), cameraAt(0, 1.6, 12, { x: 5, y: 1, z: 0 })]);
    const long = (word: string) => () => [{ name: word.toUpperCase(), says: `${word} `.repeat(60).trim(), whole: `${word} in full` }];
    const linesOf = { effects: long('smoke'), light: long('lamp'), audio: long('rain') };
    const report = buildLayoutShotReport(crowd, 'sh1', { linesOf });
    expect(report.lines.map(({ name, group }) => [name, group])).toEqual([['SMOKE', 'effects'], ['LAMP', 'light'], ['RAIN', 'audio']]);
    const read = (options: Parameters<typeof renderLayoutShot>[1] = {}) => renderLayoutShot(report, options);

    const usual = read({ askWords: 'ask' });
    expect(usual.text.length).toBeLessThanOrEqual(LAYOUT_REPORT_RENDER_LIMIT);
    expect(usual.linesNotShown.length).toBeGreaterThan(0);
    expect(usual.linesNotShown).toEqual(['SMOKE', 'LAMP', 'RAIN'].slice(3 - usual.linesNotShown.length));
    expect(usual.text).toContain(`\n(left out: ${usual.linesNotShown.join(', ')}. ask)\nPROBLEMS: `);
    // Whole or not at all.
    for (const { name, says } of report.lines) expect(usual.text.includes(`\n${name}: ${says}\n`)).toBe(!usual.linesNotShown.includes(name));

    const changed = read({ first: ['audio'] });
    expect(changed.linesNotShown).not.toContain('RAIN');
    expect(changed.text).toContain('\nRAIN: rain rain');

    const asked = read({ only: ['LAMP'] });
    expect(asked.text).toContain('\nLAMP: lamp in full\n');
    expect(asked.text).not.toMatch(/SMOKE|RAIN|left out|PERSON NUMBER 1 /u);
    // A person who was asked about comes without the lines, and none is said to be left out.
    expect(read({ only: ['p1'] })).toMatchObject({ linesNotShown: [] });
    // A shot with room for them has them all.
    const calm = renderLayoutShot(buildLayoutShotReport(build([cameraAt(0, 1.6, 12, { x: 5, y: 1, z: 0 })]), 'sh1', { linesOf }));
    expect(calm.linesNotShown).toEqual([]);
  });

  it('keeps the warnings whatever the features say, and gives a line that is asked for before the moves of a fight', () => {
    const many = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`f${i}`, () => [{ name: `FEATURE${String.fromCharCode(65 + i)}`, says: 'word '.repeat(12).trim() }]]));
    const fought = build([
      { op: 'update_shot', shotId: 'sh1', durationS: 60 },
      ...[0, 10, 20].map((x, i) => ({ op: 'stage_routine', shotId: 'sh1', kind: 'fight', performers: 2, idPrefix: `f${i}`, x, z: 0, seed: i })),
      cameraAt(0, 1.6, 12, { x: 5, y: 1, z: 0 }),
    ]);
    const report = buildLayoutShotReport(fought, 'sh1', { linesOf: { ...many, effects: () => [{ name: 'EFFECTS', says: 'smoke '.repeat(300).trim() }] } });
    expect(report.hits.length).toBeGreaterThan(100);
    report.problems.push({ kind: 'overlap', severity: 'warning', message: 'a word of advice' });
    const usual = renderLayoutShot(report);
    expect(usual.text.length).toBeLessThanOrEqual(LAYOUT_REPORT_RENDER_LIMIT);
    expect(usual.text.split('\n').at(-1)).toBe('WARNINGS (advice): a word of advice');
    expect(usual.text).toMatch(/\n\(left out: \d+ lines\)\n|\n\(left out: FEATURE/u);

    const asked = renderLayoutShot(report, { only: ['EFFECTS'], askWords: 'ask' });
    expect(asked.linesNotShown).toEqual([]);
    expect(asked.text).toContain('\nEFFECTS: smoke smoke');
    expect(asked.text).toMatch(/\nFIGHT \d+ moves.*; and \d+ more /u);
    const both = renderLayoutShot(report, { only: ['EFFECTS', 'FIGHT'] });
    expect(both.linesNotShown).toEqual([]);
    expect(both.text.length).toBeGreaterThan(asked.text.length);
    // One no report has room for is not advised to be asked for again.
    const huge = buildLayoutShotReport(fought, 'sh1', { linesOf: { effects: () => [{ name: 'EFFECTS', says: 'x'.repeat(7_000) }] } });
    expect(renderLayoutShot(huge, { only: ['EFFECTS'], askWords: 'ask' }).text).toContain('(left out: 1 lines. Too long for one report)');
  });

  it('is given where the lines of a feature fail, and says which', () => {
    const report = buildLayoutShotReport(createLayoutDoc(), 'sh1', {
      linesOf: {
        bad: () => {
          throw new Error('no');
        },
        good: () => [{ name: 'GOOD', says: 'here' }],
      },
    });
    expect(report.lines).toEqual([
      { name: 'BAD', says: 'could not be worked out', group: 'bad', error: new Error('no') },
      { name: 'GOOD', says: 'here', group: 'good' },
    ]);
  });

  it('never cuts a line in two, with the longest words a layout takes and every kind of fault in it', () => {
    const long = (word: string, i: number, length: number) => `${word}-${i}-`.padEnd(length, 'x');
    const crowd = build([
      set('env.houseInterior'),
      // In one heap off the floor, behind the camera, each with a mark at a run it could walk.
      ...Array.from({ length: 38 }, (_, i) => person(long('p', i, 32), 30, 60 + (i % 3) * 0.2, { label: long('L', i, 40) })),
      ...Array.from({ length: 14 }, (_, i) => ({ op: 'add_mark', shotId: 'sh1', entityId: long('p', i, 32), mark: { time: 8, x: 32, z: 60, gait: 'run' } })),
      { op: 'update_shot', shotId: 'sh1', name: 'N'.repeat(60) },
      cameraAt(0, 1.6, 8, { x: 0, y: 1, z: 0 }),
    ]);
    const report = buildLayoutShotReport(crowd, 'sh1');
    const { text, notShown } = renderLayoutShot(report, { askWords: 'get_layout with shot_id sh1 and report_on (up to 20 ids) gives theirs' });
    expect(text.length).toBeLessThanOrEqual(LAYOUT_REPORT_RENDER_LIMIT);
    expect(text).not.toContain('…');
    const lines = text.split('\n');
    expect(lines.at(-2)).toMatch(/^PROBLEMS: L-.* and \d+ more \(the problems list has the first 12\)$/);
    expect(lines.at(-1)).toMatch(/^WARNINGS \(advice\): nobody who has a name is in the picture of this shot at any time: .* unless it is meant to be empty; and \d+ more \(the warnings list has the first 12\)$/i);
    // Whoever the text has no line for is among those it says it left out.
    expect(notShown).toHaveLength(38 - lines.filter((line) => line.startsWith('L-')).length);
    expect(text).toContain(`(+${notShown.length} more labelled subjects`);
  });
});
