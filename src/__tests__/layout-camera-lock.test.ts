// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { LayoutClipPainter, scriptOfShot } from '@/lib/layout-clip-render';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { drawnPerson } from '@/lib/layout-drawn-head';
import { SceneFaces } from '@/lib/layout-face-report';
import { cameraTold } from '@/lib/layout-handoff-camera';
import { viewLayoutShot } from '@/lib/layout-handoff-view';
import { findLayoutHidden } from '@/lib/layout-hidden';
import { leanScene } from '@/lib/layout-lean-scene';
import { add as plus, crownOf, headOf, lengthOf, mannequinRig, stagedBody, sub, times } from '@/lib/layout-mannequin';
import { applyLayoutOps } from '@/lib/layout-ops';
import { PictureStage } from '@/lib/layout-picture-stage';
import { buildLayoutShotReport, cameraBasis, LAYOUT_VIEW_MEASURES, projectPoint } from '@/lib/layout-shot-report';
import { entityHeight } from '@/vendor/blockout/engine/assets';
import { ASPECT_RATIOS, frameSubject } from '@/vendor/blockout/engine/camera';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { ShotEvaluator, drawnEnds } from '@/vendor/blockout/engine/evaluate';
import { GAITS } from '@/vendor/blockout/engine/gaits';
import type { CameraState, GaitId, ShotSizeId, V3 } from '@/vendor/blockout/engine/types';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

const made = (ops: object[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc => {
  const result = applyLayoutOps(doc, ops as never);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const add = (assetId: string, more: object = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId, x: 0, z: 0, ...more });
const marks = (...of: object[]) => ({ op: 'set_marks', shotId: 'sh1', entityId: 'a', marks: of });
const move = (presetId: string) => ({ op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 'a' });
const lock = (subjectId: string | null = 'a') => ({ op: 'aim_lock', shotId: 'sh1', subjectId });
const camera = (x: number, y: number, z: number, more: object = {}) => ({ op: 'set_camera', shotId: 'sh1', mark: { x, y, z, panDeg: 90, tiltDeg: 0, ...more } });
const evaluatorOf = (doc: LayoutDoc) => new ShotEvaluator(doc.scenes[0]!, doc.scenes[0]!.shots[0]!);
/** The same layout as it was stored before a lock composed its picture. */
const before = (doc: LayoutDoc): LayoutDoc => {
  const old = structuredClone(doc);
  delete old.scenes[0]!.shots[0]!.camera.trackComposes;
  return old;
};

/** Where "a" is in the picture: 1 is its top edge or its right one, -1 the other. */
function picture(doc: LayoutDoc, t: number, evaluator = evaluatorOf(doc)) {
  const entity = doc.scenes[0]!.entities.find(({ id }) => id === 'a')!;
  const state = evaluator.evaluate(t);
  const own = state.entities.find(({ entityId }) => entityId === 'a')!;
  const seen = (point: V3) => {
    const { ndcX, ndcY } = projectPoint(state.camera, ASPECT_RATIOS[doc.scenes[0]!.shots[0]!.aspect], point);
    return { up: ndcY, right: ndcX };
  };
  const head = headOf(stagedBody(entity, own));
  const radius = mannequinRig(entity.assetId).headR * entity.transform.scale;
  return { camera: state.camera, head, seen, middle: seen(head), crown: seen({ ...head, y: head.y + radius }), chin: seen({ ...head, y: head.y - radius }), feet: seen(own.position) };
}

/** Whether the picture that is drawn has nothing but background along its top edge. */
function clearAbove(doc: LayoutDoc, t: number): boolean {
  const { rgb } = new PictureStage(doc.scenes[0]!, doc.scenes[0]!.shots[0]!).frameAt(t, { width: 160, height: 90 });
  return new Set(Array.from({ length: 160 }, (_, x) => rgb.subarray(x * 3, x * 3 + 3).join())).size === 1;
}

const looks = ({ pan, tilt }: Pick<CameraState, 'pan' | 'tilt'>): V3 => cameraBasis(pan, tilt, 0).forward;
/** The largest turn from one direction of a row to the next, degrees. */
const largestTurn = (row: V3[]): number => Math.max(...row.slice(1).map((next, i) => (2 * Math.asin(Math.min(1, lengthOf(sub(next, row[i]!)) / 2)) * 180) / Math.PI));

describe('a locked camera composes its picture', () => {
  it.each(['crash-in', 'slow-push-in', 'push-in-dutch-roll'])('%s ends on a whole head, close under the top edge, also when the lock is then taken off', (presetId) => {
    const held = made([add('person.man'), move(presetId)]);
    for (const doc of [held, made([lock(null)], held)]) {
      const { crown, chin, middle } = picture(doc, doc.scenes[0]!.shots[0]!.duration);
      expect(crown.up).toBeLessThan(1);
      expect(crown.up).toBeGreaterThan(0.75);
      expect(chin.up).toBeGreaterThan(-0.6);
      // A camera that is rolled carries the head a little to one side.
      expect(Math.abs(middle.right)).toBeLessThan(0.15);
    }
  });

  it.each(CAMERA_MOVE_PRESETS.filter((preset) => preset.category === 'orbit & arc').map((preset) => preset.id))('%s starts on a whole body in the middle of the frame', (presetId) => {
    const { crown, feet } = picture(made([add('person.man'), move(presetId)]), 0);
    expect(crown.up).toBeLessThan(0.93);
    expect(feet.up).toBeGreaterThan(-0.93);
    expect(Math.abs(crown.up + feet.up)).toBeLessThan(0.1);
  });

  it.each([['the front', 0, -0.45, 180], ['a side', 0.45, 0, 90]])('has the eyes and the mouth in the middle where not even the head fits, from %s', (_from, x, z, panDeg) => {
    const doc = made([add('person.actor'), camera(x, 1.6, z, { panDeg, focalLengthMm: 85 }), lock()]);
    const { crown, chin, head, seen } = picture(doc, 0);
    expect(crown.up).toBeGreaterThan(1);
    expect(chin.up).toBeLessThan(-1);
    // As far under the crown as a framing of a face looks for it, and as far in front of the middle of the head.
    const { face } = drawnPerson(doc.scenes[0]!.entities[0]!, evaluatorOf(doc).evaluate(0).entities[0]!)!;
    const { up, right } = seen({ ...face!, y: head.y + mannequinRig('person.actor').headR - crownOf('person.actor') * 0.083 });
    expect(Math.max(Math.abs(up), Math.abs(right))).toBeLessThan(0.05);
  });

  it.each(['vehicle.sedan', 'prop.crate'])('has a %s in the middle', (assetId) => {
    const doc = made([add(assetId), camera(12, 1, 0), lock()]);
    const { crown, feet } = drawnEnds(doc.scenes[0]!.entities[0]!, { gait: 'stand', heading: 0 });
    const [top, foot] = [crown, feet].map((end) => projectPoint(evaluatorOf(doc).evaluate(0).camera, ASPECT_RATIOS['16:9'], end).ndcY) as [number, number];
    expect(top).toBeLessThan(0.93);
    expect(Math.abs(top + foot)).toBeLessThan(0.1);
  });

  it.each(['side-track-left', 'follow-behind'])('keeps the roof of a car in the picture, and the car in its middle, all along a %s', (presetId) => {
    const drives = { op: 'set_marks', shotId: 'sh1', entityId: 'a', marks: [{ time: 0, x: 0, z: 0 }, { time: 2, x: 0, z: 0 }, { time: 6, x: 0, z: -40, easeIn: 0.1 }] };
    const doc = made([add('vehicle.sedan'), drives, move(presetId)]);
    const evaluator = evaluatorOf(doc);
    for (let i = 0; i <= 80; i++) {
      const { camera: filmed, entities } = evaluator.evaluate(i / 10);
      expect(Math.abs(projectPoint(filmed, ASPECT_RATIOS['16:9'], entities[0]!.position).ndcX)).toBeLessThan(1e-9);
    }
    for (const time of [0, 4, 8]) expect(clearAbove(doc, time), `${time}`).toBe(true);
  });

  // The top of a plane is its fin: over the rest of it is the sky.
  it.each(['vehicle.plane', 'vehicle.truck', 'vehicle.bus', 'vehicle.train'])('looks no higher at a %s than a lock from before, and has a good part of it in every picture', (assetId) => {
    const flies = { op: 'set_marks', shotId: 'sh1', entityId: 'a', marks: [{ time: 0, x: 0, y: 12, z: 0 }, { time: 8, x: 0, y: 12, z: -300 }] };
    for (const presetId of ['side-dolly-past', 'lead-the-subject', 'follow-behind', 'crane-up-reveal']) {
      const doc = made([add(assetId, { y: 12 }), flies, move(presetId)]);
      const [evaluator, old, stage] = [evaluatorOf(doc), evaluatorOf(before(doc)), new PictureStage(doc.scenes[0]!, doc.scenes[0]!.shots[0]!)];
      for (let time = 0; time <= 8; time += 0.25) expect(evaluator.evaluate(time).camera.tilt, `${presetId} ${time}`).toBeLessThanOrEqual(old.evaluate(time).camera.tilt + 1e-9);
      for (const time of [0, 2, 4, 6, 8]) expect(stage.frameAt(time, { width: 64, height: 36 }).subjects.get('a')!.covers, `${presetId} ${time}`).toBeGreaterThan(0.1);
    }
  });
});

describe('a lock and a framing of the same subject', () => {
  /** How far locking the aim moves the picture a framing made, in shares of the frame's height. */
  const moved = (subject: object[], framing: object, aspect: '16:9' | '9:16' = '16:9'): number => {
    const framed = made([{ op: 'update_shot', shotId: 'sh1', aspect }, ...subject, { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a'], ...framing }]);
    const [was, is] = [picture(framed, 0).middle, picture(made([lock()], framed), 0).middle];
    return Math.hypot(((is.right - was.right) * ASPECT_RATIOS[aspect]) / 2, (is.up - was.up) / 2);
  };

  it('agree to a hair on who stands, in every size, from every height, in a wide frame and a tall one', () => {
    const off: string[] = [];
    for (const assetId of ['person.man', 'person.child', 'person.actor'])
      for (const aspect of ['16:9', '9:16'] as const)
        for (const size of ['EWS', 'WS', 'FS', 'MS', 'MCU', 'CU', 'ECU'])
          for (const height of ['eye', 'low', 'high']) {
            const by = moved([add(assetId)], { size, height, angle: 'three_quarter_left' }, aspect);
            if (by > 0.03) off.push(`${assetId} ${aspect} ${size} ${height}: ${by.toFixed(3)}`);
          }
    expect(off).toEqual([]);
  });

  it('agree on a giant, who is no nearer for reaching as far as a car does', () => {
    for (const size of ['FS', 'MS', 'MCU']) expect(moved([add('person.man', { scale: 4 })], { size, angle: 'left' }), size).toBeLessThan(0.03);
  });

  it.each(['sit', 'crouch', 'lie', 'fall'])('agree on somebody whose gait is "%s", in every size, also where they lie across a tall frame', (gait) => {
    for (const aspect of ['16:9', '9:16'] as const)
      for (const size of ['EWS', 'WS', 'FS', 'MS', 'MCU', 'CU', 'ECU'])
        expect(moved([add('person.man'), marks({ time: 0, x: 0, z: 0, gait })], { size, angle: 'left' }, aspect), `${size} ${aspect}`).toBeLessThan(0.05);
  });
});

describe('a lock on somebody who moves', () => {
  /** Hit on the chin, they block, duck, hit back and go down. */
  const FIGHT = [
    add('person.man'),
    add('person.man', { entityId: 'b', z: -1.4 }),
    {
      op: 'perform_fight',
      shotId: 'sh1',
      beats: [
        { atS: 0.8, by: 'b', on: 'a', move: 'jab', at: 'head', outcome: 'lands' },
        { atS: 1.4, by: 'b', on: 'a', move: 'cross', at: 'head', outcome: 'blocked' },
        { atS: 2.0, by: 'b', on: 'a', move: 'hook', at: 'head', outcome: 'ducked' },
        { atS: 2.7, by: 'a', on: 'b', move: 'uppercut', at: 'head', outcome: 'lands' },
        { atS: 3.4, by: 'b', on: 'a', move: 'uppercut', at: 'head', outcome: 'knocks_down' },
      ],
    },
  ];
  const RUN_AT = [0, 1, 5, 7];
  const MOVES: Record<string, object[]> = {
    fight: FIGHT,
    fall: [add('person.man'), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId: 'fall-backwards' }],
    run: [add('person.man'), marks(...RUN_AT.map((time) => ({ time, x: 0, z: time < 5 ? 0 : -20, gait: time === 5 ? 'run' : 'stand', easeIn: 0.25, easeOut: 0.25 })))],
  };

  /** A camera beside them, as far off as a named size is taken from, that goes along with a run: 30 pictures a second, and how fast its aim and their head go across its view, m/s. */
  const beside = (ops: object[], size: ShotSizeId) => {
    const doc = made(ops);
    const places = evaluatorOf(doc);
    const { distance } = frameSubject(size, crownOf('person.man'), 'super35', 35, '16:9');
    const keys = (ops === MOVES.run ? RUN_AT : [0]).map((time) => ({ time, x: distance, y: 1.6, z: places.evaluate(time).entities[0]!.position.z, panDeg: 90, tiltDeg: 0, easeIn: 0.25, easeOut: 0.25 }));
    const locked = made([{ op: 'set_camera_marks', shotId: 'sh1', marks: keys }, lock()], doc);
    const evaluator = evaluatorOf(locked);
    const frames = Array.from({ length: 241 }, (_, i) => picture(locked, i / 30, evaluator));
    const across = (row: V3[]) => {
      const speeds = row.slice(1).map((next, i) => lengthOf(sub(next, row[i]!)) * distance * 30);
      return { fastest: Math.max(...speeds), jolt: Math.max(...speeds.slice(1).map((speed, i) => Math.abs(speed - speeds[i]!))) };
    };
    const toHead = frames.map((frame) => sub(frame.head, frame.camera.position));
    return { frames, aim: across(frames.map((frame) => looks(frame.camera))), head: across(toHead.map((to) => times(to, 1 / lengthOf(to)))) };
  };

  it.each(Object.keys(MOVES))('has their head in a medium shot all through a %s', (name) => {
    for (const { middle } of beside(MOVES[name]!, 'MS').frames) expect(Math.max(Math.abs(middle.up), Math.abs(middle.right))).toBeLessThan(1);
  });

  it.each(Object.keys(MOVES))('has all of them in a full shot all through a %s, and is not shaken by it', (name) => {
    const { frames, aim, head } = beside(MOVES[name]!, 'FS');
    for (const { middle, feet } of frames) expect(Math.max(Math.abs(middle.up), Math.abs(feet.up))).toBeLessThan(1);
    // Their head is thrown about, and the picture glides after it.
    expect(head.jolt).toBeGreaterThan(1.5);
    expect(aim.jolt).toBeLessThan(0.7);
    expect(aim.fastest).toBeLessThan(head.fastest * 0.4);
  });

  it.each([['walk', 1.4], ['jog', 2.8], ['run', 5]] as const)('leaves a head whole all through the steps of a %s, close up', (gait, speed) => {
    const { distance } = frameSubject('CU', crownOf('person.man'), 'super35', 35, '16:9');
    const along = [0, 8].map((time) => ({ time, z: -speed * time, easeIn: 0, easeOut: 0 }));
    const keys = along.map((key) => ({ ...key, x: distance, y: 1.7, panDeg: 90, tiltDeg: 0 }));
    const doc = made([add('person.man'), marks(...along.map((mark) => ({ ...mark, x: 0, gait }))), { op: 'set_camera_marks', shotId: 'sh1', marks: keys }, lock()]);
    const evaluator = evaluatorOf(doc);
    for (let i = 0; i < 12; i++) {
      const time = 3 + i / 20;
      expect(clearAbove(doc, time), `${time}`).toBe(true);
      expect(picture(doc, time, evaluator).chin.up, `${time}`).toBeGreaterThan(-0.9);
    }
  });

  it('is the calmer, the more room the frame has around them', () => {
    const [medium, wide] = [beside(FIGHT, 'MS').aim, beside(FIGHT, 'WS').aim];
    expect(wide.jolt).toBeLessThan(medium.jolt * 0.2);
    expect(wide.fastest).toBeLessThan(medium.fastest);
  });

  it.each(['run-forward', 'walk-forward', 'door-burst-run'])('has them in the middle up to a cut that they go through at full speed (%s)', (presetId) => {
    const doc = made([{ op: 'update_shot', shotId: 'sh1', aspect: '9:16' }, add('person.man'), { op: 'apply_action_preset', shotId: 'sh1', entityId: 'a', presetId }, move('side-track-left')]);
    const { duration, fps } = doc.scenes[0]!.shots[0]!;
    // As far to a side as a head that leans into a run is from one that stands.
    for (const time of [0, 1 / fps, 0.3, duration / 2, duration - 0.3, duration - 1 / fps, duration]) expect(Math.abs(picture(doc, time).middle.right), `${time}`).toBeLessThan(0.17);
  });

  it('is no farther from whoever dashes at a cut than they went', () => {
    const [first, last] = [marks({ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 0.2, x: 0, z: -2, gait: 'run' }), marks({ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 7.8, x: 0, z: 0, gait: 'stand' }, { time: 8, x: 0, z: -2, gait: 'run' })];
    expect(Math.abs(picture(made([add('person.man'), first, move('side-track-left')]), 0).middle.right)).toBeLessThan(0.05);
    expect(Math.abs(picture(made([add('person.man'), last, move('side-track-left')]), 8).middle.right)).toBeLessThan(0.2);
  });

  it('gives a frame the same aim whatever was asked for before it', () => {
    const doc = made([...FIGHT, move('orbit-180')]);
    const kept = evaluatorOf(doc);
    // Every one of 97 frames, out of their order.
    for (let i = 0; i < 97; i++) {
      const time = ((i * 7) % 97) / 12.5;
      expect(kept.evaluate(time).camera).toEqual(evaluatorOf(doc).evaluate(time).camera);
    }
  });

  it('is aimed the same where only what the camera depends on is worked out, and rides along without a tremble', () => {
    const riding = [
      add('person.man'),
      add('vehicle.pickup', { entityId: 'truck', x: 0.5, z: 0.5 }),
      add('person.woman', { entityId: 'b', x: 6 }),
      { op: 'set_marks', shotId: 'sh1', entityId: 'truck', marks: [{ time: 0, x: 0.5, z: 0.5 }, { time: 4, x: 20, z: -6 }, { time: 8, x: 40, z: 10 }] },
      { op: 'set_marks', shotId: 'sh1', entityId: 'b', marks: [{ time: 0, x: 6, z: 0, gait: 'stand' }, { time: 8, x: 0, z: 9, gait: 'walk' }] },
      { op: 'attach_entity', entityId: 'a', parentId: 'truck' },
    ];
    const doc = made([...riding, lock()]);
    const [scene, shot] = [doc.scenes[0]!, doc.scenes[0]!.shots[0]!];
    const [whole, lean] = [evaluatorOf(doc), new ShotEvaluator(leanScene(scene, scene.blocking[0]!, ['a']), shot)];
    for (let i = 0; i <= 40; i++) expect(lean.evaluate(i / 5).camera).toEqual(whole.evaluate(i / 5).camera);

    // On the truck with them, as it sets off and turns.
    const mounted = evaluatorOf(made([...riding, { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'truck', rigIntensity: 0 }, camera(2, 1.8, 0), lock()]));
    const aims = Array.from({ length: 241 }, (_, i) => {
      const state = mounted.evaluate(i / 30);
      return looks({ tilt: state.camera.tilt, pan: state.camera.pan - state.entities.find(({ entityId }) => entityId === 'truck')!.heading });
    });
    for (const aim of aims) expect(lengthOf(sub(aim, aims[0]!))).toBeLessThan(1e-4);
  });
});

describe('a lock wherever the camera is', () => {
  /** The camera a lock on "a" gives from a place, its keys turned to a pan of 0.3. */
  const from = (doc: LayoutDoc, x: number, y: number, z: number, focalLength = 35): CameraState => {
    const [scene, shot] = [doc.scenes[0]!, doc.scenes[0]!.shots[0]!];
    const key = { id: 'sh1.c1', time: 0, hold: 0, easeIn: 0, easeOut: 0, position: { x, y, z }, pan: 0.3, tilt: 0, roll: 0, focalLength };
    return new ShotEvaluator(scene, { ...shot, camera: { ...shot.camera, marks: [key], trackEntityId: 'a', trackComposes: true } }).evaluate(0).camera;
  };

  it.each([['person.man', 'stand'], ['person.man', 'sit'], ['person.man', 'lie'], ['person.actor', 'stand']])('never jumps as it comes nearer, rises or changes its lens (a %s whose gait is "%s")', (assetId, gait) => {
    const doc = made([add(assetId), marks({ time: 0, x: 0, z: 0, gait })]);
    const ways: Record<string, (share: number) => CameraState> = {
      nearer: (share) => from(doc, 12 * (1 - share) ** 2 + 0.3, 1.6, 1),
      higher: (share) => from(doc, 1.5, 0.1 + 6 * share, 0),
      'a longer lens': (share) => from(doc, 3, 1.6, 0, 8 * (300 / 8) ** share),
    };
    for (const [name, way] of Object.entries(ways)) expect(largestTurn(Array.from({ length: 1001 }, (_, i) => looks(way(i / 1000)))), name).toBeLessThan(0.4);
  });

  it('is sane right over them, under them, at their ear and inside their head', () => {
    const subjects = [add('prim.cube'), ...['stand', 'lie'].flatMap((gait) => ['person.man', 'person.actor'].map((assetId) => [add(assetId), marks({ time: 0, x: 0, z: 0, gait })]))];
    for (const subject of subjects) {
      const doc = made([subject].flat());
      for (const y of [0, 0.18, 0.5, 1.6, 1.7, 1.76, 1.92, 2.1, 9, 60])
        for (const x of [0, 1e-9, 0.001, 0.1, 0.4]) {
          const { pan, tilt } = from(doc, x, y, 0);
          expect(Number.isFinite(pan) && Math.abs(tilt) <= Math.PI / 2, `${JSON.stringify(subject)} from ${x}, ${y}`).toBe(true);
        }
    }
  });

  it("holds the keys' own pan straight above who stands there, and does not flip as somebody walks by under it", () => {
    const above = (panDeg: number) => [camera(0, 8, 0, { panDeg, tiltDeg: -90 }), lock()];
    const still = picture(made([add('person.man'), ...above(40)]), 3).camera;
    expect(still.pan).toBeCloseTo((40 * Math.PI) / 180, 6);
    expect(still.tilt).toBeCloseTo(-Math.PI / 2, 6);
    // Down the picture, across it and up it.
    for (const panDeg of [0, 90, 180]) {
      const evaluator = evaluatorOf(made([add('person.man'), marks({ time: 0, x: 0, z: -4, gait: 'stand' }, { time: 6, x: 0, z: 4, gait: 'walk' }), ...above(panDeg)]));
      const ups = Array.from({ length: 241 }, (_, i) => {
        const { pan, tilt } = evaluator.evaluate(i / 30).camera;
        return cameraBasis(pan, tilt, 0).up;
      });
      expect(largestTurn(ups), `${panDeg}`).toBeLessThan(30);
    }
  });
});

describe('the body a lock goes by', () => {
  /** The middle of a head as it is drawn, with a step at its highest, or a point so many of its radii ahead of that. */
  const drawnHead = (assetId: string, scale: number, { gait, heading, joints }: { gait: GaitId; heading: number; joints?: Record<string, number> }, ahead = 0): V3 => {
    const { group, animate } = buildAsset(assetId);
    group.scale.setScalar(scale);
    group.rotation.y = heading;
    animate!({ gait, phase: 0.25, speed: 0, distance: 0, time: 0, overrides: joints });
    group.updateMatrixWorld(true);
    const inside = (node: THREE.Object3D) => node.children.filter((child) => (child as THREE.Group).isGroup);
    const torso = inside(inside(inside(group)[0]!)[0]!)[0]!;
    const { headR, s } = mannequinRig(assetId);
    return inside(torso).find((node) => node.children.length > 0)!.localToWorld(new THREE.Vector3(0, headR + 0.06 * s, -ahead * headR));
  };

  it('is the one that is drawn, whatever they do with themselves', () => {
    const JOINTS = ['headX', 'headY', 'headZ', 'torsoX', 'torsoY', 'torsoZ', 'bodyPitch', 'bodyLift'];
    // From -1.2 to 1.2 with no order to them, the same on every run.
    const some = (seed: number) => ((seed * 7919) % 241) / 100 - 1.2;
    for (const assetId of ['person.man', 'person.woman', 'person.child', 'person.elderly', 'person.actor']) {
      const entity = made([add(assetId, { scale: 1.3 })]).scenes[0]!.entities[0]!;
      for (const [index, gait] of (Object.keys(GAITS) as GaitId[]).entries())
        for (let pose = 0; pose < 8; pose++) {
          const joints = pose === 0 ? undefined : Object.fromEntries(JOINTS.map((joint, i) => [joint, some(index * 160 + pose * 8 + i)]));
          const state = { heading: some(pose + index), gait, joints };
          const { crown, feet, face } = drawnEnds(entity, state);
          // The middle of the head is half a head back from the crown, on the way to the feet.
          const body = sub(crown, feet);
          const middle = sub(crown, times(body, (mannequinRig(assetId).headR * 1.3) / lengthOf(body)));
          expect(lengthOf(sub(middle, drawnHead(assetId, 1.3, state))), `${assetId} ${gait} ${pose}`).toBeLessThan(1e-9);
          // And a face is three quarters of the way to the front of it.
          expect(lengthOf(sub(plus(middle, face), drawnHead(assetId, 1.3, state, assetId === 'person.actor' ? 0.75 : 0))), `${assetId} ${gait} ${pose}`).toBeLessThan(1e-9);
        }
      if (assetId !== 'person.elderly') expect(drawnEnds(entity, { gait: 'stand', heading: 0 }).crown.y).toBeCloseTo(crownOf(assetId) * 1.3, 9);
    }
  });
});

describe('a lock in what a server makes of a shot', () => {
  /** The layout with a camera that stands still where the evaluator has it at this time, locked on nobody. */
  const stoodStill = (doc: LayoutDoc, time: number): LayoutDoc => {
    const { position, pan, tilt, roll, focalLength } = evaluatorOf(doc).evaluate(time).camera;
    const still = structuredClone(doc);
    const { sensorId, rig, seed, markSeq } = still.scenes[0]!.shots[0]!.camera;
    const key = { id: 'sh1.c1', time: 0, hold: 0, easeIn: 0, easeOut: 0, position, pan, tilt, roll, focalLength };
    still.scenes[0]!.shots[0]!.camera = { sensorId, rig, rigIntensity: 0, seed, markSeq, marks: [key] };
    return still;
  };
  it("is the evaluator's own camera in every frame of its clip, and in the still of the end", () => {
    const runs = marks({ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 1, x: 0, z: 0, gait: 'stand' }, { time: 4, x: 3, z: -9, gait: 'run' }, { time: 5, x: 3, z: -9, gait: 'sit' });
    const doc = made([add('person.actor'), runs, move('crash-in')]);
    const { frames, end } = scriptOfShot(doc, 'sh1');
    const painter = (of: LayoutDoc) => new LayoutClipPainter(of, { width: 192, height: 108 });
    const [clip, old] = [painter(doc), painter(before(doc))];
    for (const frame of [...frames.filter((_, i) => i % 24 === 0), end]) {
      const drawn = Buffer.from(clip.draw(frame));
      expect(drawn.equals(Buffer.from(painter(stoodStill(doc, frame.time)).draw(frame))), `${frame.time}`).toBe(true);
      expect(drawn.equals(Buffer.from(old.draw(frame))), `${frame.time}`).toBe(false);
    }
  });

  it('shows the report of who is hidden what the evaluator films: a face over a wall, not the wall', () => {
    const wall = add('prim.wall', { entityId: 'wall', z: 1, scale: 0.6 });
    const doc = made([add('person.man', { label: 'ANA' }), wall, camera(0, 1.6, 3, { panDeg: 0, focalLengthMm: 85 }), lock()]);
    const found = (of: LayoutDoc) => findLayoutHidden(of, ['sh1']).get('sh1')!.map(({ message }) => message);
    expect(found(doc)).toEqual([]);
    expect(found(stoodStill(doc, 0))).toEqual([]);
    expect(found(before(doc))).toEqual([expect.stringMatching(/^ANA is hidden by Wall segment/u)]);
    expect(found(stoodStill(before(doc), 0))).toEqual(found(before(doc)));
  });

  it('shows the report of the faces whom the evaluator films, also where they walked off to', () => {
    const walks = marks({ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 5, x: 8, z: 0, gait: 'walk' });
    const smiles = { op: 'perform_face', shotId: 'sh1', entityId: 'a', beats: [{ atS: 6.5, expression: 'smile' }] };
    const doc = made([add('person.actor', { label: 'ANA' }), walks, smiles, camera(8, 1.6, -2, { panDeg: 180, focalLengthMm: 50 }), lock()]);
    const found = (of: LayoutDoc, built?: ShotEvaluator) => new SceneFaces(of.scenes[0]!, LAYOUT_VIEW_MEASURES, built).in(of.scenes[0]!.shots[0]!);
    expect(found(doc)).toEqual([expect.objectContaining({ who: 'a', seen: 'profile', size: 'MCU' })]);
    expect(found(doc)).toEqual(found(stoodStill(doc, 7)));
    expect(found(doc, evaluatorOf(doc))).toEqual(found(doc));
  });

  it.each(['sit', 'crouch', 'lie', 'fall'])('is told to have somebody whose gait is "%s" in the picture, and as large as they were asked for', (gait) => {
    const sizes = ['WS', 'FS', 'MS', 'MCU', 'CU', 'ECU'];
    for (const aspect of ['16:9', '9:16']) for (const size of sizes.slice(2)) for (const angle of ['front', 'three_quarter_left', 'left', 'back']) {
      const framed = { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a'], size, angle };
      const doc = made([{ op: 'update_shot', shotId: 'sh1', aspect }, add('person.man', { label: 'ANA' }), marks({ time: 0, x: 0, z: 0, gait }), framed, lock()]);
      const { problems, subjects } = buildLayoutShotReport(doc, 'sh1');
      expect(problems.map(({ message }) => message), `${size} ${angle} ${aspect}`).not.toContainEqual(expect.stringContaining('never in frame'));
      expect(Math.abs(sizes.indexOf(subjects[0]!.samples[0]!.size!) - sizes.indexOf(size)), `${size} ${angle} ${aspect}`).toBeLessThanOrEqual(1);
      expect(viewLayoutShot(doc, 'sh1').seen('a', 0)!.inFrame, `${size} ${angle} ${aspect}`).toBe(true);
    }
  });

  const WALKS = marks({ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 8, x: 0, z: -8, gait: 'walk' });
  const SITS_DOWN = marks({ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 3, x: 0, z: 0, gait: 'stand' }, { time: 4, x: 0, z: 0, gait: 'sit' });
  /** What a prompt says the camera does, for a model that is not shown the clip. */
  const told = (...ops: object[]) => cameraTold(viewLayoutShot(made([add('person.man', { label: 'ANA' }), ...ops]), 'sh1'), true).does;

  it.each([['stands there', []], ['walks', [WALKS]], ['sits down', [SITS_DOWN]]])('is told to go straight over somebody who %s, though it turns round with them below it', (_who, ops) => {
    for (const presetId of ['boom-over', 'flyover', 'drone-strafe-reveal']) expect(told(...ops, move(presetId)), presetId).toMatch(/^The camera (quickly )?pushes forward.*, \d\d m, over the whole shot\. It keeps ANA in its aim\.$/u);
    expect(told(...ops, move('orbit-180'))).toMatch(/^The camera (quickly )?circles to the right, 2\d m round, over the whole shot\. It keeps ANA in its aim\.$/u);
  });

  it.each([
    ['drone-strafe-reveal', 'pushes forward and slides to the left, 45 m'],
    ['overhead-track-follow', 'slides to the right, 40 m'],
    ['top-down-descend', 'slides to the right and sinks, 42 m'],
  ])('is told to keep over a runner in a %s, not to circle, and so is a lock from before', (presetId, does) => {
    const doc = made([add('person.man', { label: 'ANA' }), { op: 'apply_action_preset', shotId: 'sh1', entityId: 'a', presetId: 'run-forward' }, move(presetId)]);
    for (const of of [doc, before(doc)]) expect(cameraTold(viewLayoutShot(of, 'sh1'), true).does).toBe(`The camera quickly ${does}, over the whole shot. It keeps ANA in its aim.`);
  });

  it('is told to circle somebody from high up beside them', () => {
    const framed = { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a'], size: 'MS' };
    expect(told(framed, move('orbit-45-high'))).toBe('The camera slowly circles to the right, 1.8 m round, over the whole shot. It keeps ANA in its aim.');
  });

  it('is told to circle a car that drives away under it', () => {
    const drives = { op: 'set_marks', shotId: 'sh1', entityId: 'a', marks: [{ time: 0, x: 0, z: 0 }, { time: 8, x: 0, z: -40 }] };
    expect(cameraTold(viewLayoutShot(made([add('vehicle.sedan'), drives, move('orbit-90-right')]), 'sh1'), true).does).toMatch(/^The camera quickly circles to the left, \d\d m round, over the whole shot\./u);
  });

  it('is told to hold still only while nobody takes its aim with them', () => {
    expect(told(move('side-track-left'))).toBe('The camera holds still throughout.');
    expect(told(SITS_DOWN, move('side-track-left'))).toBe('The camera stays in its place throughout. It keeps ANA in its aim.');
    expect(told(WALKS, camera(4, 1.6, 0), lock())).toBe('The camera stays in its place throughout. It keeps ANA in its aim.');
    expect(told(WALKS, move('side-track-left'))).toMatch(/^The camera slides to the right, 8 m, over the whole shot\. It keeps ANA in its aim\.$/u);
  });

  // The squat moves the picture by more than one says of what holds still.
  it.each([
    ['nod-yes', 'crash-zoom-out', '9:16', 'holds still'],
    ['bow', 'crash-zoom-out', '16:9', 'holds still'],
    ['squat-exercise', 'snap-zoom-punch', '16:9', 'stays in its place'],
  ])('is told to be where it is in a picture whose keys are aimed at somebody who moves in their place (%s, %s, %s)', (presetId, zoom, aspect, waits) => {
    const view = viewLayoutShot(made([{ op: 'update_shot', shotId: 'sh1', aspect }, add('person.man', { label: 'ANA' }), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId }, move(zoom)]), 'sh1');
    expect(cameraTold(view, true).does.replace(/zooms (in|out) from \d+ to \d+ mm/gu, 'zooms')).toBe(`The camera ${waits} until 3.9 s. Then it zooms, from 3.9 to 4 s. Then it zooms, from 4 to 4.2 s. Then it ${waits}.`);
    expect(cameraTold(view, false).does).toBe(`The camera ${waits} until 3.9 s, then moves as in the reference video until 4.2 s, then ${waits}.`);
  });

  it.each([[85, 'stays in its place until 4 s'], [135, 'turns 0.9° to the left, from 0 to 4 s'], [300, 'turns 0.9° to the left, from 0 to 4 s']])('is told of a small turn beside a push where its lens makes much of it (%s mm)', (focalLengthMm, does) => {
    const keys = [{ time: 0, z: 6, panDeg: 0 }, { time: 4, z: 6, panDeg: 0.9 }, { time: 8, z: 3, panDeg: 0.9 }].map((key) => ({ x: 0, y: 1.6, tiltDeg: 0, focalLengthMm, ...key }));
    expect(told({ op: 'set_camera_marks', shotId: 'sh1', marks: keys })).toBe(`The camera ${does}. Then it pushes forward, 3 m, from 4 to 8 s.`);
  });

  it('is told of a turn over several keys that come to less than a degree each, beside a move of another kind', () => {
    const keys = [0, 2, 4, 6].map((time) => ({ time, x: 0, y: 1.6, z: 6, panDeg: time * 0.4, tiltDeg: 0 }));
    const turns = [0, 2, 4].map((time) => `turns 0.8° to the left, from ${time} to ${time + 2} s. Then it `).join('');
    expect(told({ op: 'set_camera_marks', shotId: 'sh1', marks: [...keys, { ...keys[3], time: 8, z: 3 }] })).toBe(`The camera ${turns}pushes forward, 3 m, from 6 to 8 s.`);
  });
});

describe('a key that looks at somebody', () => {
  const keysOf = (doc: LayoutDoc) => doc.scenes[0]!.shots[0]!.camera.marks;
  /** What each key gives the camera, and what a lock on "a" would, from there and through that lens. */
  const besideLock = (doc: LayoutDoc) => {
    const [keyed, held] = [evaluatorOf(doc), evaluatorOf(made([lock()], doc))];
    return keysOf(doc).map(({ time }) => ({ time, key: keyed.evaluate(time).camera, lock: held.evaluate(time).camera }));
  };
  const WHO: Record<string, object[]> = {
    'stands there': [add('person.man')],
    'sits down': [add('person.man'), marks({ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 3, x: 0, z: 0, gait: 'stand' }, { time: 3.9, x: 0, z: 0, gait: 'sit' })],
    'walks by': [add('person.actor'), marks({ time: 0, x: -2, z: 0, gait: 'stand' }, { time: 7, x: 2, z: 1, gait: 'walk' })],
  };
  const DEGREE = Math.PI / 180;

  it.each(Object.keys(WHO))('in a move without a lock composes on somebody who %s as a lock would there and then', (who) => {
    for (const presetId of ['snap-zoom-punch', 'crash-zoom-out', 'static-pan-across', 'whip-pan']) {
      const keys = besideLock(made([...WHO[who]!, move(presetId)]));
      const { duration } = createLayoutDoc().scenes[0]!.shots[0]!;
      for (const { time, key, lock: held } of keys) {
        // A pan goes by them, from 25 degrees on one side to 25 on the other; a whip leaves them, from how it held them at the start.
        const aside = presetId === 'static-pan-across' ? (50 * time) / duration - 25 : presetId === 'whip-pan' && time > duration / 2 ? 90 : 0;
        const meant = presetId === 'whip-pan' ? keys[0]!.lock : held;
        expect(key.tilt, `${presetId} at ${time}`).toBeCloseTo(meant.tilt, 9);
        expect(key.pan, `${presetId} at ${time}`).toBeCloseTo(meant.pan + aside * DEGREE, 9);
      }
    }
  });

  it.each(['snap-zoom-punch', 'crash-zoom-out'])('has all of them in the wide end of a %s, and a whole head in every picture of it', (presetId) => {
    const doc = made([add('person.man'), move(presetId)]);
    const evaluator = evaluatorOf(doc);
    const frames = Array.from({ length: 241 }, (_, i) => picture(doc, i / 30, evaluator));
    const wide = frames[presetId === 'snap-zoom-punch' ? 0 : 240]!;
    expect(Math.abs(wide.crown.up + wide.feet.up)).toBeLessThan(0.1);
    for (const [i, { crown, chin }] of frames.entries()) {
      expect(crown.up, `${i}`).toBeLessThan(1);
      expect(chin.up, `${i}`).toBeGreaterThan(0.3);
    }
  });

  it('in a slow tilt begins on their feet and ends composed', () => {
    for (const who of Object.keys(WHO)) {
      const doc = made([...WHO[who]!, move('slow-tilt-reveal')]);
      const keys = besideLock(doc);
      expect(Math.abs(picture(doc, 0).feet.up), who).toBeLessThan(0.05);
      expect(keys.at(-1)!.key.tilt, who).toBeCloseTo(keys.at(-1)!.lock.tilt, 9);
      for (const { key, lock: held } of keys) expect(key.pan, who).toBeCloseTo(held.pan, 9);
      for (const [i, { key }] of keys.slice(1).entries()) if (who === 'stands there') expect(key.tilt).toBeGreaterThan(keys[i]!.key.tilt);
    }
  });

  it('set by hand composes for its own time and through its own lens', () => {
    const from = { x: 3, y: 1.5, z: 1, lookAt: { entityId: 'a' } };
    for (const who of Object.keys(WHO)) {
      const doc = made([...WHO[who]!, { op: 'set_camera_marks', shotId: 'sh1', marks: [{ ...from, time: 0, focalLengthMm: 24 }, { ...from, time: 4.5, focalLengthMm: 85 }, { ...from, time: 8 }] }]);
      const zoomed = made([{ op: 'update_camera_mark', shotId: 'sh1', markId: keysOf(doc)[0]!.id, x: 1.2, lookAt: { entityId: 'a' }, focalLengthMm: 135 }], doc);
      for (const { time, key, lock: held } of [doc, zoomed].flatMap(besideLock)) expect(largestTurn([looks(key), looks(held)]), `${who} at ${time}`).toBeLessThan(1e-6);
    }
  });

  it('composes from a car it rides, and on somebody changed since in the same batch', () => {
    const truck = [
      add('vehicle.pickup', { entityId: 'truck', x: 6, z: 6 }),
      { op: 'set_marks', shotId: 'sh1', entityId: 'truck', marks: [{ time: 0, x: 6, z: 6 }, { time: 8, x: -8, z: 9 }] },
      { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'truck', rigIntensity: 0 },
    ];
    const look = (time: number, more: object = {}) => ({ op: 'add_camera_mark', shotId: 'sh1', mark: { time, x: 0, y: 1.8, z: 0, lookAt: { entityId: 'a' }, ...more } });
    const ridden = made([add('person.man'), ...truck, look(0), look(5, { focalLengthMm: 85 })]);
    const grown = made([add('person.child'), camera(3, 1.5, 1, { panDeg: undefined, tiltDeg: undefined, lookAt: { entityId: 'a' } }), { op: 'move_entity', entityId: 'a', scale: 1.8 }, look(4, { x: 2 })]);
    for (const { time, key, lock: held } of [...besideLock(ridden), besideLock(grown).at(-1)!]) expect(largestTurn([looks(key), looks(held)]), `${time}`).toBeLessThan(1e-6);
  });

  it('sees somebody go on where its own shot ends, whichever shot of the batch looked at them first and however long that is by then', () => {
    const runs = marks({ time: 0, x: 0, z: 0, gait: 'run' }, { time: 8, x: 0, z: -40, gait: 'run', easeIn: 0, easeOut: 0 });
    const shots = [14, 8].flatMap((durationS, i) => [{ op: 'create_shot', sceneId: 'sc1', shotId: `sh${i + 2}` }, { op: 'update_shot', shotId: `sh${i + 2}`, durationS }]);
    const key = (shotId: string, time: number) => ({ op: 'add_camera_mark', shotId, mark: { time, x: 5, y: 1.5, z: -5 * time, lookAt: { entityId: 'a' } } });
    const start = made([add('person.man'), ...shots, runs]);
    const ops = [key('sh1', 5), key('sh2', 7.95), { op: 'update_shot', shotId: 'sh1', durationS: 20 }, key('sh3', 7.95), key('sh1', 7.95)];
    const together = made(ops, start);
    expect(together).toEqual(ops.reduce((doc, op) => made([op], doc), start));
    // They stop at 8 s in the picture that goes on, and not in the one that ends there.
    const [longer, own, , lengthened] = [1, 2, 0, 0].map((shot) => together.scenes[0]!.shots[shot]!.camera.marks.at(-1)!.pan) as [number, number, number, number];
    expect(lengthened).toBe(longer);
    expect(Math.abs(own - longer)).toBeGreaterThan(0.01);
  });

  const HELD = CAMERA_MOVE_PRESETS.filter(({ track }) => track).map(({ id }) => id);
  // These pass over somebody's head, where a lock turns with the pans of its keys, so there the keys keep the move's own.
  const OVER = ['boom-over', 'flyover', 'top-down-descend', 'overhead-track-follow', 'drone-strafe-reveal'];
  const UNDER_A_LOCK: Record<string, object[]> = {
    ...WHO,
    'lies there': [add('person.man'), marks({ time: 0, x: 0, z: 0, gait: 'lie' })],
    'walks to the end': [add('person.woman'), marks({ time: 0, x: -3, z: 0, gait: 'stand' }, { time: 8, x: 3, z: 1, gait: 'walk', easeOut: 0 })],
    'is a car': [add('vehicle.sedan', { headingDeg: 30 })],
  };

  it('is written by 34 moves that lock their aim', () => {
    expect(HELD).toHaveLength(34);
    expect(HELD).toEqual(expect.arrayContaining(OVER));
  });

  it.each(HELD)('looks where the lock of a %s does, so that the picture it ends on stays when the lock is taken off', (presetId) => {
    for (const [who, ops] of Object.entries(UNDER_A_LOCK)) {
      const doc = made([...ops, move(presetId)]);
      const free = made([lock(null)], doc);
      expect(free.scenes[0]!.shots[0]!.camera.trackEntityId).toBeUndefined();
      const both = [doc, free].map(evaluatorOf);
      const apart = (time: number) => largestTurn(both.map((of) => looks(of.evaluate(time).camera)));
      const { frames, end } = scriptOfShot(doc, 'sh1');
      const most = !OVER.includes(presetId) ? 1e-6 : who === 'lies there' ? 4 : 0.05;
      expect(apart(end.time), `${who}: at the end`).toBeLessThan(most);
      // The last frame of the clip is a moment before the last key.
      expect(apart(frames.at(-1)!.time), `${who}: in the last frame`).toBeLessThan(most + 0.2);
    }
  });

  it.each(HELD)('changes nothing of what the lock of a %s shows', (presetId) => {
    const { generate } = CAMERA_MOVE_PRESETS.find(({ id }) => id === presetId)!;
    for (const [who, ops] of Object.entries(UNDER_A_LOCK)) {
      const doc = made([...ops, move(presetId)]);
      const entity = doc.scenes[0]!.entities[0]!;
      const held = evaluatorOf(doc);
      const { position, pan, tilt, focalLength } = evaluatorOf(createLayoutDoc()).evaluate(0).camera;
      // The keys with the pans and the tilts the move has for them by itself.
      const own = structuredClone(doc);
      const written = generate({
        subjectAt: (t) => {
          const at = held.evaluate(t).entities[0]!;
          return { ...at.position, heading: at.heading };
        },
        subjectHeight: entityHeight(entity.assetId, entity.transform.scale, entity.params),
        camera: { ...position, pan, tilt, focalLength },
        duration: doc.scenes[0]!.shots[0]!.duration,
      });
      for (const [i, key] of keysOf(own).entries()) Object.assign(key, { pan: written[i]!.pan, tilt: written[i]!.tilt });
      expect(keysOf(own)).not.toEqual(keysOf(doc));
      const before = evaluatorOf(own);
      for (let i = 0; i <= 48; i++) expect(held.evaluate(i / 6).camera, `${who} at ${i / 6}`).toEqual(before.evaluate(i / 6).camera);
    }
  });

  it('goes by the face they were given between two looks of the same batch', () => {
    const close = { x: 0.6, y: 1.6, z: 0.1, lookAt: { entityId: 'a' }, focalLengthMm: 135 };
    const first = made([add('person.man'), { op: 'set_camera_marks', shotId: 'sh1', marks: [{ ...close, time: 0 }] }]);
    const again = { op: 'update_camera_mark', shotId: 'sh1', markId: keysOf(first)[0]!.id, ...close };
    const face = { op: 'give_face', entityId: 'a' };
    const [together, apart] = [made([again, face, again], first), made([again], made([face], first))].map((doc) => looks(keysOf(doc)[0]!)) as [V3, V3];
    expect(largestTurn([together, apart])).toBeLessThan(1e-6);
    // It is a good way in front of the middle of the head, which a head without one is seen by.
    expect(largestTurn([apart, looks(keysOf(first)[0]!)])).toBeGreaterThan(5);
  });

  it('is sane straight above them', () => {
    const { pan, tilt } = keysOf(made([add('person.man'), camera(0, 8, 0, { panDeg: undefined, tiltDeg: undefined, lookAt: { entityId: 'a' } })]))[0]!;
    expect(Number.isFinite(pan)).toBe(true);
    expect(tilt).toBeCloseTo(-Math.PI / 2, 6);
  });
});

describe('the operations that lock a camera', () => {
  const cameraOf = (doc: LayoutDoc) => doc.scenes[0]!.shots[0]!.camera;
  const locked = made([add('person.man'), add('person.woman', { entityId: 'b', x: 2 }), lock()]);

  it('have it compose, and take that away with the lock', () => {
    expect(cameraOf(locked)).toMatchObject({ trackEntityId: 'a', trackComposes: true });
    expect(cameraOf(made([add('person.man'), move('orbit-180')]))).toMatchObject({ trackEntityId: 'a', trackComposes: true });
    const lettingGo = [lock(null), move('whip-pan'), { op: 'frame_subject', shotId: 'sh1', subjectIds: ['b'] }, { op: 'remove_entity', entityId: 'a' }, { op: 'reset_scene', sceneId: 'sc1' }];
    for (const op of lettingGo) expect(Object.keys(cameraOf(made([op], locked))), op.op).not.toEqual(expect.arrayContaining([expect.stringMatching(/^track/)]));
  });

  it('turn a lock from before into one that composes, when it is set again or its subject is framed again', () => {
    const old = structuredClone(locked);
    delete cameraOf(old).trackComposes;
    for (const op of [lock(), move('orbit-180'), { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a'], size: 'CU' }]) expect(cameraOf(made([op], old)).trackComposes, op.op).toBe(true);
    // Whoever sets what looks like the same lock is told that the picture changes.
    const said = (doc: LayoutDoc) => (applyLayoutOps(doc, [lock()]) as { progress: string[] }).progress;
    expect(said(old)).toEqual(['Camera locked on a, framed better than by the older lock it had: the picture changes']);
    expect(said(locked)).toEqual(['Camera locked on a']);
    for (const op of [{ op: 'set_camera_options', shotId: 'sh1', rig: 'handheld' }, camera(3, 1.6, 3), { op: 'move_entity', entityId: 'a', x: 1 }]) {
      expect(cameraOf(made([op], old)).trackEntityId, op.op).toBe('a');
      expect(cameraOf(made([op], old)).trackComposes, op.op).toBeUndefined();
    }
  });
});
