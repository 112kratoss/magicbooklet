// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { layoutCameraStops } from '@/lib/layout-camera-stops';
import { cloneLayoutData, createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport, renderLayoutReport } from '@/lib/layout-shot-report';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { CameraState } from '@/vendor/blockout/engine/types';

const apply = (doc: LayoutDoc, ...ops: unknown[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const key = (time: number, x: number, rest: Record<string, unknown> = {}) => ({ time, x, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0, ...rest });
const withKeys = (marks: unknown[], path: 'flow' | 'stops' = 'flow'): LayoutDoc =>
  apply(createLayoutDoc(), { op: 'set_camera_options', shotId: 'sh1', path }, { op: 'set_camera_marks', shotId: 'sh1', marks });
const cameraOf = (doc: LayoutDoc) => {
  const evaluator = new ShotEvaluator(doc.scenes[0]!, doc.scenes[0]!.shots[0]!);
  return (t: number) => evaluator.evaluate(t).camera;
};
/** How fast something of the camera changes at a time, a second. */
const rate = (doc: LayoutDoc, t: number, of: (camera: ReturnType<ReturnType<typeof cameraOf>>) => number): number => {
  const at = cameraOf(doc);
  return (of(at(t + 0.005)) - of(at(t - 0.005))) / 0.01;
};
const THREE = [key(0, 0), key(2, 4, { panDeg: 30 }), key(4, 8, { panDeg: 60 })];

describe('a camera that flows through its keys', () => {
  it('passes a middle key at speed, where the old camera stops', () => {
    const [flow, stops] = [withKeys(THREE), withKeys(THREE, 'stops')];
    expect(Math.abs(rate(stops, 2, (c) => c.position.x))).toBeLessThan(0.1);
    expect(rate(flow, 2, (c) => c.position.x)).toBeCloseTo(2, 1);
    expect(Math.abs(rate(stops, 2, (c) => c.pan))).toBeLessThan(0.02);
    expect(rate(flow, 2, (c) => c.pan)).toBeCloseTo(Math.PI / 12, 2);
  });

  it('is at every key at its time, and never jumps in place or in speed', () => {
    const keys = [
      key(0, 0), key(1.2, 3, { z: 1, y: 0.3, panDeg: 80, focalLengthMm: 24 }), key(2, 3.5, { z: -4, y: 4, panDeg: 170, focalLengthMm: 85 }),
      key(3.1, -2, { z: -4, y: 4, panDeg: -170, tiltDeg: -20, rollDeg: 10 }), key(6, 0, { panDeg: -90 }),
    ];
    const doc = withKeys(keys);
    const at = cameraOf(doc);
    for (const mark of doc.scenes[0]!.shots[0]!.camera.marks) {
      const camera = at(mark.time);
      expect(camera.position.x).toBeCloseTo(mark.position.x, 9);
      expect(camera.position.z).toBeCloseTo(mark.position.z, 9);
      expect(camera.focalLength).toBeCloseTo(mark.focalLength, 9);
      expect(Math.cos(camera.pan - mark.pan)).toBeCloseTo(1, 9);
      for (const of of [(c: typeof camera) => c.position.x, (c: typeof camera) => c.position.z, (c: typeof camera) => c.pan]) {
        if (mark.time === 0 || mark.time === 6) continue;
        expect(Math.abs(rate(doc, mark.time - 0.006, of) - rate(doc, mark.time + 0.006, of))).toBeLessThan(0.7);
      }
    }
  });

  it('goes beyond no key: not under the ground, not past a snap zoom, not round a turn back', () => {
    const doc = withKeys([
      key(0, 0, { y: 8, focalLengthMm: 35 }), key(1, 1, { y: 0.1, focalLengthMm: 35 }), key(1.2, 1.1, { y: 0.1, focalLengthMm: 85 }),
      key(3, 6, { y: 0.1, focalLengthMm: 85 }), key(8, 1, { y: 2, focalLengthMm: 85 }),
    ]);
    const at = cameraOf(doc);
    for (let t = 0; t <= 8; t += 0.01) {
      const camera = at(t);
      expect(camera.position.y).toBeGreaterThanOrEqual(0.1 - 1e-9);
      expect(camera.focalLength).toBeGreaterThanOrEqual(35 - 1e-9);
      expect(camera.focalLength).toBeLessThanOrEqual(85 + 1e-9);
      expect(camera.position.x).toBeLessThanOrEqual(6 + 1e-9);
    }
  });

  it('looks the same whichever way the move faces', () => {
    const turned = (degrees: number) => {
      const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
      return withKeys([[0, 4, 0], [1, 0, 4], [2.5, -4, 0], [4, 0, -4]].map(([time, x, z]) => key(time!, x! * cos + z! * sin, { z: -x! * sin + z! * cos })));
    };
    const [a, b] = [cameraOf(turned(0)), cameraOf(turned(37))];
    for (let t = 0; t <= 4; t += 0.1) expect(Math.hypot(a(t).position.x, a(t).position.z)).toBeCloseTo(Math.hypot(b(t).position.x, b(t).position.z), 6);
  });

  it('rests at the ends, stops where a key is held, and starts at speed where an end has no easing', () => {
    const held = withKeys([key(0, 0), key(2, 4, { holdS: 1 }), key(5, 8)]);
    expect(rate(held, 0.006, (c) => c.position.x)).toBeLessThan(0.1);
    for (const t of [2.1, 2.5, 2.9]) expect(cameraOf(held)(t).position.x).toBe(4);
    const running = withKeys([key(0, 0, { easeOut: 0 }), key(2, 4), key(4, 8, { easeIn: 0 })]);
    expect(rate(running, 0.006, (c) => c.position.x)).toBeCloseTo(2, 1);
    expect(rate(running, 3.99, (c) => c.position.x)).toBeCloseTo(2, 1);
  });

  it('eases a move of two keys as they say, its aim and lens in step with it', () => {
    const doc = withKeys([key(0, 0), key(4, 8, { panDeg: 80, focalLengthMm: 85 })]);
    const [flow, before] = [cameraOf(doc), cameraOf(apply(doc, { op: 'set_camera_options', shotId: 'sh1', path: 'stops' }))];
    for (let t = 0; t <= 4; t += 0.25) {
      expect(flow(t).position.x).toBeCloseTo(before(t).position.x, 3);
      expect(flow(t).pan / ((80 * Math.PI) / 180)).toBeCloseTo(flow(t).position.x / 8, 9);
    }
  });

  it('takes every camera move of the catalogue, finite and through its own keys', () => {
    const cast = apply(createLayoutDoc(), { op: 'add_entity', sceneId: 'sc1', entityId: 'mara', assetId: 'person.woman', x: 0, z: 0 });
    for (const preset of CAMERA_MOVE_PRESETS) {
      const doc = apply(cast, { op: 'apply_camera_move', shotId: 'sh1', presetId: preset.id, subjectId: 'mara' });
      const camera = doc.scenes[0]!.shots[0]!.camera;
      expect(camera.path, preset.id).toBe('flow');
      const at = cameraOf(doc);
      for (let t = 0; t <= 8; t += 0.1) {
        const { position, pan, tilt, focalLength } = at(t);
        expect([position.x, position.y, position.z, pan, tilt, focalLength].every(Number.isFinite), preset.id).toBe(true);
      }
      for (const mark of camera.marks) expect(at(mark.time).position.x, preset.id).toBeCloseTo(mark.position.x, 6);
    }
  });
});

describe('who flows', () => {
  it('is every shot made from now on, and the choice is stored', () => {
    const doc = apply(createLayoutDoc(), { op: 'create_shot', sceneId: 'sc1', shotId: 'b' }, { op: 'create_scene', sceneId: 'sc2', shotId: 'c' });
    expect(doc.scenes.flatMap((scene) => scene.shots.map((shot) => shot.camera.path))).toEqual(['flow', 'flow', 'flow']);
    expect(validateLayoutDoc(doc)).toEqual([]);
  });

  it('can be turned off and on, and a camera that is copied keeps its own way', () => {
    const off = apply(createLayoutDoc(), { op: 'set_camera_options', shotId: 'sh1', path: 'stops' });
    expect(off.scenes[0]!.shots[0]!.camera).not.toHaveProperty('path');
    const copied = apply(off, { op: 'create_shot', sceneId: 'sc1', shotId: 'b', copyCameraFrom: 'sh1' });
    expect(copied.scenes[0]!.shots[1]!.camera).not.toHaveProperty('path');
    expect(apply(off, { op: 'set_camera_options', shotId: 'sh1', path: 'flow' }).scenes[0]!.shots[0]!.camera.path).toBe('flow');
  });

  it('holds a stored path to the one word there is', () => {
    const doc = cloneLayoutData(createLayoutDoc()) as unknown as { scenes: { shots: { camera: { path: string } }[] }[] };
    doc.scenes[0]!.shots[0]!.camera.path = 'stops';
    expect(validateLayoutDoc(doc)).toEqual([{ path: 'scenes[0].shots[0].camera.path', message: 'must be one of: flow' }]);
  });
});

describe('a layout saved before', () => {
  // Every move of the catalogue that locks its aim and a hand-made one, evaluated by the engine as it
  // was before the camera could flow, to nine decimals: the last ones are the processor's own. The lock
  // is the one of then: since 2026-12-25 a move is given one that composes its picture, and the few that
  // lock nothing look where that one would.
  const BEFORE = '7cc3b53a99023937a92ada84ae354ab10fccc774da9f660e60fd6ecc534f654b';

  it('plays exactly as it did', () => {
    const hash = createHash('sha256');
    const exact = (value: unknown): string => JSON.stringify(value, (_, item: unknown) => (typeof item === 'number' ? Number(item.toFixed(9)) : item));
    const cast = apply(
      createLayoutDoc(),
      { op: 'set_camera_options', shotId: 'sh1', rig: 'handheld', path: 'stops' },
      { op: 'add_entity', sceneId: 'sc1', entityId: 'mara', assetId: 'person.woman', x: 0, z: 0 },
      { op: 'set_marks', shotId: 'sh1', entityId: 'mara', marks: [{ time: 0, x: 0, z: 0, gait: 'walk' }, { time: 6, x: 5, z: 3, gait: 'walk' }] },
    );
    const docs = [
      apply(cast, { op: 'set_camera_marks', shotId: 'sh1', marks: THREE }),
      ...CAMERA_MOVE_PRESETS.filter(({ track }) => track).map((preset) => apply(cast, { op: 'apply_camera_move', shotId: 'sh1', presetId: preset.id, subjectId: 'mara' })),
    ];
    for (const doc of docs) {
      delete doc.scenes[0]!.shots[0]!.camera.trackComposes;
      const evaluator = new ShotEvaluator(doc.scenes[0]!, doc.scenes[0]!.shots[0]!);
      for (let frame = 0; frame <= 192; frame += 3) hash.update(exact(evaluator.evaluate(frame / 24)));
      hash.update(exact(evaluator.paths()));
    }
    expect(hash.digest('hex')).toBe(BEFORE);
  });
});

describe('the report of a camera that stops', () => {
  it('says where, and how to take it through', () => {
    const report = buildLayoutShotReport(withKeys(THREE, 'stops'), 'sh1');
    expect(report.problems).toContainEqual({
      kind: 'camera_stops',
      severity: 'warning',
      message: 'the camera comes to a stop at its key at 2s: set_camera_options with path "flow" takes it through without stopping',
      t: 2,
    });
  });

  it('says nothing of one that flows but that it does', () => {
    const report = buildLayoutShotReport(withKeys(THREE), 'sh1');
    expect(report.problems.map((problem) => problem.kind)).not.toContain('camera_stops');
    expect(renderLayoutReport(report)).toMatch(/^SHOT sh1 .* path:flow /u);
  });

  it('tells a turn that stops from a camera that does, and leaves a hold alone', () => {
    const stops = (marks: unknown[]) => layoutCameraStops(withKeys(marks, 'stops').scenes[0]!.shots[0]!);
    const running = { easeIn: 0, easeOut: 0 };
    expect(stops(THREE.map((mark) => ({ ...mark, ...running })))).toEqual({ halts: [], turnHalts: [2] });
    expect(stops([key(0, 0), key(2, 4, { holdS: 0.5 }), key(4, 8)])).toEqual({ halts: [], turnHalts: [] });
    expect(stops([key(0, 0), key(2, 4), key(4, 4)])).toEqual({ halts: [], turnHalts: [] });
  });

  // Review of the film (nit 4): a flowing camera stops there as well, so the advice was not true.
  it('promises no way through a key where the camera turns straight back, or where one movement ends and another begins', () => {
    const stops = (marks: unknown[]) => layoutCameraStops(withKeys(marks, 'stops').scenes[0]!.shots[0]!);
    const back = [key(0, 0), key(2, 4), key(4, 0)];
    expect(Math.abs(rate(withKeys(back), 2, (c) => c.position.x))).toBeLessThan(0.1);
    expect(stops(back)).toEqual({ halts: [], turnHalts: [] });
    expect(stops([key(0, 0), key(2, 0, { panDeg: 40 }), key(4, 0)])).toEqual({ halts: [], turnHalts: [] });
    expect(stops([key(0, 0), key(2, 0, { panDeg: 40 }), key(4, 0, { panDeg: 40, tiltDeg: 20 })])).toEqual({ halts: [], turnHalts: [] });
    // Round a corner it does keep some of its speed.
    expect(stops([key(0, 0), key(2, 4), key(4, 4, { z: 9 })]).halts).toEqual([2]);
  });

  it('says of a camera on a vehicle that it stops on it, and not on the road', () => {
    const car = apply(
      createLayoutDoc(),
      { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 0, z: 0 },
      { op: 'set_marks', shotId: 'sh1', entityId: 'car', marks: [{ time: 0, x: 0, z: 0 }, { time: 6, x: 0, z: -40 }] },
      { op: 'set_camera_options', shotId: 'sh1', path: 'stops', rig: 'carMount', mountEntityId: 'car' },
      { op: 'set_camera_marks', shotId: 'sh1', marks: [[0, -2, 0], [2, 0, -14], [4, 2, -27]].map(([time, x, z]) => ({ time, x, y: 1.4, z, panDeg: 0, tiltDeg: 0 })) },
    );
    expect(buildLayoutShotReport(car, 'sh1').problems.find((problem) => problem.kind === 'camera_stops')?.message).toContain('comes to a stop on Sedan (car), which carries it on, at its key at 2s');
  });
});

describe('a named move in a window of the shot', () => {
  const placed = apply(
    createLayoutDoc(),
    { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, headingDeg: 180, label: 'JUNE' },
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 6, lookAt: { entityId: 'june' }, focalLengthMm: 35 } },
  );
  const move = (more: Record<string, unknown> = {}, doc = placed) => apply(doc, { op: 'apply_camera_move', shotId: 'sh1', presetId: 'slow-push-in', subjectId: 'june', ...more });
  const keysOf = (doc: LayoutDoc) => doc.scenes[0]!.shots[0]!.camera.marks;

  const far = (a: CameraState, b: CameraState) => [
    Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z),
    ...[a.pan - b.pan, a.tilt - b.tilt, a.roll - b.roll].map((turn) => Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))),
    Math.abs(a.focalLength - b.focalLength) / 35,
  ];
  const frame = 1 / 24;
  /** The most the camera goes and turns from one frame of a stretch to the next. */
  const steps = (at: (t: number) => CameraState, from: number, to: number) => {
    const between = Array.from({ length: Math.round((to - from) / frame) }, (_, index) => far(at(from + index * frame), at(from + (index + 1) * frame)));
    return { metres: Math.max(...between.map((by) => by[0]!)), turn: Math.max(...between.map((by) => Math.max(by[1]!, by[2]!, by[3]!))) };
  };
  const moved = (doc: LayoutDoc, op: Record<string, unknown>) => {
    const result = applyLayoutOps(doc, [{ op: 'apply_camera_move', shotId: 'sh1', presetId: 'slow-push-in', subjectId: 'june', ...op }]);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return { doc: result.doc, said: result.progress[0]! };
  };
  const jumpIn = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1').problems.find((problem) => problem.kind === 'camera_jumps');

  it('leaves the camera still up to its start, moves in it, and rests after', () => {
    const doc = move({ fromS: 3, toS: 5 });
    const at = cameraOf(doc);
    const z = (t: number) => at(t).position.z;
    for (const t of [0, 1.5, 2.95]) expect(z(t)).toBeCloseTo(z(0), 2);
    expect(z(5)).toBeLessThan(z(3) - 1);
    expect(z(8)).toBeCloseTo(z(5), 9);
    expect(keysOf(doc).every((mark) => mark.time === 0 || (mark.time >= 3 && mark.time <= 5))).toBe(true);
    // Without a window it is the move it always was.
    expect(keysOf(move({ fromS: 0, toS: 8 })).map((mark) => [mark.time, mark.position])).toEqual(keysOf(move()).map((mark) => [mark.time, mark.position]));
  });

  // Second review of the film (D1): the camera waited where the move ended and jumped to its next key.
  it.each(['flow', 'stops'] as const)('changes nothing outside its window: a push at 1 to 2 s between keys at 0, 4 and 8 s (%s)', (path) => {
    const keys = [key(0, -6), key(4, 1, { z: 6, panDeg: 10 }), key(8, 6, { panDeg: -20 })];
    const before = apply(placed, { op: 'set_camera_options', shotId: 'sh1', path }, { op: 'set_camera_marks', shotId: 'sh1', marks: keys });
    const { doc, said } = moved(before, { fromS: 1, toS: 2 });
    const [was, at] = [cameraOf(before), cameraOf(doc)];
    for (let t = 0; t <= 1; t += frame) for (const by of far(at(t), was(t))) expect(by, `at ${t}`).toBeLessThan(0.07);
    // It goes on to its key at 4 s and does not wait for it, and it is at its own keys as before.
    expect(far(at(3), at(2))[0]).toBeGreaterThan(1);
    for (const t of [0, 4, 8]) for (const by of far(at(t), was(t))) expect(by, `at ${t}`).toBeLessThan(1e-6);
    for (let t = 4; t <= 8; t += frame) for (const by of far(at(t), was(t))) expect(by, `at ${t}`).toBeLessThan(0.07);
    expect(steps(at, 0, 8).metres).toBeLessThan(0.35);
    expect(said).toMatch(/before it the camera plays as it did, and after it goes on to its key at 4s$/);
    expect(jumpIn(doc)).toBeUndefined();
    for (const mark of keysOf(before).filter((one) => one.time > 2)) expect(keysOf(doc)).toContainEqual(expect.objectContaining({ time: mark.time, position: mark.position }));
    expect(keysOf(doc).length).toBeLessThan(20);
    // No hold is written for anybody to wonder at.
    expect(keysOf(doc).every((mark) => mark.hold === 0)).toBe(true);
    expect(validateLayoutDoc(doc)).toEqual([]);
  });

  it('keeps the keys outside it, starts from where the camera then is, and leaves the aim lock alone', () => {
    const before = apply(placed, { op: 'set_camera_marks', shotId: 'sh1', marks: [key(0, -6), key(2, 0, { z: 6 }), key(4, 1), key(8, 6)] }, { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' });
    const doc = move({ fromS: 2, toS: 5 }, before);
    expect(keysOf(doc)[0]).toEqual(keysOf(before)[0]);
    // The key at the shot's end is one of them: the camera is on its way there.
    expect(keysOf(doc).at(-1)).toMatchObject({ time: 8, position: { x: 6 } });
    expect(keysOf(doc).some((mark) => mark.position.x === 1)).toBe(false);
    expect(doc.scenes[0]!.shots[0]!.camera.trackEntityId).toBe('june');
    expect(cameraOf(doc)(2).position.x).toBeCloseTo(0, 6);
  });

  // Review of the film (S11, D1): most of the moves that start somewhere else pulled the camera away
  // seconds before their window. Now they start from the camera, or jump and say so.
  it('starts from where the camera is with every named move that can, and names the jump of every other', () => {
    const wide = apply(placed, { op: 'set_camera', shotId: 'sh1', mark: { x: 3, y: 1.6, z: 5, lookAt: { entityId: 'june' }, focalLengthMm: 50 } });
    const jumping: string[] = [];
    for (const path of ['flow', 'stops'] as const) {
      const start = apply(wide, { op: 'set_camera_options', shotId: 'sh1', path });
      const was = cameraOf(start)(0);
      for (const { id: presetId } of CAMERA_MOVE_PRESETS) {
        const { doc, said } = moved(start, { presetId, fromS: 3, toS: 6 });
        const at = cameraOf(doc);
        for (const t of [0, 1, 2, 2.5, 3 - frame]) for (const by of far(at(t), was)) expect(by, `${presetId} ${path} at ${t}`).toBeLessThan(1e-6);
        for (const t of [6 + frame, 7, 8]) for (const by of far(at(t), at(6))) expect(by, `${presetId} ${path} at ${t}`).toBeLessThan(1e-6);
        // Its second half is the move the whole shot would be given, in its own seconds.
        const whole = cameraOf(move({ presetId, fromS: 0, toS: 3 }, start));
        for (const t of [2.2, 3]) expect(far(at(3 + t), whole(t))[0], `${presetId} ${path} ${t} in`).toBeLessThan(0.05);
        const by = far(at(3), was)[0]!;
        const report = jumpIn(doc);
        if (report) {
          if (path === 'flow') jumping.push(presetId);
          expect(by, presetId).toBeGreaterThan(1.5);
          const words = `the camera jumps ${by < 10 ? Number(by.toFixed(1)) : Math.round(by)} m at 3s, as a cut does`;
          expect(said).toContain(`. But ${words}: a shot of its own for what follows avoids that`);
          expect(report).toMatchObject({ severity: 'warning', t: 3, message: expect.stringContaining(words) });
        } else {
          expect(by, presetId).toBeLessThan(1e-6);
          expect(said, presetId).not.toContain('jumps');
          expect(steps(at, 2.5, 3.5).metres, presetId).toBeLessThan(0.8);
        }
        expect(validateLayoutDoc(doc)).toEqual([]);
      }
    }
    expect(jumping).toContain('flyover');
    expect(jumping).toContain('crane-down-intro');
    for (const near of ['slow-push-in', 'creep-in-low', 'orbit-180', 'static-pan-across', 'slow-tilt-reveal', 'snap-zoom-punch', 'whip-pan']) expect(jumping).not.toContain(near);
  });

  it('jumps on its first frame where it cannot start from the camera, and plays as it did to the frame before', () => {
    const { doc, said } = moved(apply(placed, { op: 'set_camera_marks', shotId: 'sh1', marks: [key(0, -6), key(6, 1), key(7, 3)] }), { presetId: 'flyover', fromS: 3, toS: 5 });
    const was = cameraOf(apply(placed, { op: 'set_camera_marks', shotId: 'sh1', marks: [key(0, -6), key(6, 1), key(7, 3)] }));
    const at = cameraOf(doc);
    for (let t = 0; t < 3 - 1e-6; t += frame) expect(far(at(t), was(t))[0], `at ${t}`).toBeLessThan(0.07);
    expect(at(3).position.y).toBeCloseTo(12, 6);
    expect(said).toMatch(/goes on to its key at 6s\. But the camera jumps \d+ m at 3s, as a cut does: a shot of its own for what follows avoids that$/);
    expect(at(6).position.x).toBeCloseTo(1, 9);
    expect(at(8).position.x).toBeCloseTo(3, 9);
    // A second window leaves the first one alone.
    const both = cameraOf(move({ presetId: 'orbit-180', fromS: 6.5, toS: 7.5 }, doc));
    for (const t of [1, 2.9, 3, 4, 5, 6]) expect(far(both(t), at(t))[0], `at ${t}`).toBeLessThan(0.07);
    // One in the place of the first starts from where the camera was before that jumped.
    const again = moved(doc, { presetId: 'orbit-180', fromS: 3, toS: 5 });
    for (let t = 0; t < 3 - 1e-6; t += frame) expect(far(cameraOf(again.doc)(t), was(t))[0], `at ${t}`).toBeLessThan(0.07);
    expect(far(cameraOf(again.doc)(3), was(3))[0]).toBeLessThan(0.1);
    expect(again.said).not.toContain('jumps');
    expect(jumpIn(again.doc)).toBeUndefined();
    // A jump is no stop of the camera to advise on.
    expect(layoutCameraStops(apply(doc, { op: 'set_camera_options', shotId: 'sh1', path: 'stops' }).scenes[0]!.shots[0]!).halts.filter((t) => t > 2.9 && t < 3.1)).toEqual([]);
  });

  it('rides its vehicle in the window as before it, wherever the vehicle is', () => {
    const car = apply(
      placed,
      { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 0, z: 30, headingDeg: 0 },
      { op: 'set_marks', shotId: 'sh1', entityId: 'car', marks: [{ time: 0, x: 0, z: 30 }, { time: 8, x: 20, z: -30 }] },
      { op: 'set_camera_options', shotId: 'sh1', path: 'flow', rig: 'carMount', mountEntityId: 'car' },
      { op: 'set_camera_marks', shotId: 'sh1', marks: [key(0, 3, { y: 1.4, z: 0 }), key(8, 3, { y: 1.4, z: -2 })] },
    );
    const { doc } = moved(car, { subjectId: 'car', fromS: 3, toS: 5 });
    const [was, at] = [cameraOf(car), cameraOf(doc)];
    for (let t = 0; t <= 3; t += frame) expect(far(at(t), was(t))[0], `at ${t}`).toBeLessThan(0.07);
    expect(far(at(8), was(8))[0]).toBeLessThan(1e-6);
    expect(jumpIn(doc)).toBeUndefined();
  });

  it('is refused past the shot or in no time at all', () => {
    const path = (op: Record<string, unknown>) => {
      const result = applyLayoutOps(placed, [{ op: 'apply_camera_move', shotId: 'sh1', presetId: 'slow-push-in', subjectId: 'june', ...op }]);
      return result.ok ? null : result.errors[0]!.path;
    };
    expect([path({ toS: 9 }), path({ fromS: 3, toS: 3.1 }), path({ fromS: 7.9 })]).toEqual(['toS', 'toS', 'toS']);
  });
});
