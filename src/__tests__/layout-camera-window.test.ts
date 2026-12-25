// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { viewLayout } from '@/lib/layout-agent-view';
import { layoutCameraJumps } from '@/lib/layout-camera-jumps';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { layoutFeaturesOf } from '@/lib/layout-features';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { CameraState } from '@/vendor/blockout/engine/types';

// A named move in a window of its shot, held to its promise frame by frame: outside the window the
// camera is where it was without the move, before it and from its next key on.
type Op = Record<string, unknown>;
const run = (doc: LayoutDoc, ...ops: Op[]) => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result;
};
const apply = (doc: LayoutDoc, ...ops: Op[]): LayoutDoc => run(doc, ...ops).doc;
const shotIn = (doc: LayoutDoc) => doc.scenes[0]!.shots[0]!;
const cameraOf = (doc: LayoutDoc) => {
  const evaluator = new ShotEvaluator(doc.scenes[0]!, shotIn(doc));
  return (t: number) => evaluator.evaluate(t).camera;
};
const DEGREES = 180 / Math.PI;
const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * DEGREES;
/** How far apart two cameras are, 1 being a millimetre, a hundredth of a degree or a thousandth of the lens. */
const apart = (a: CameraState, b: CameraState): number =>
  Math.max(
    Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z) / 0.001,
    Math.max(turn(a.pan, b.pan), turn(a.tilt, b.tilt), turn(a.roll, b.roll)) / 0.01,
    Math.abs(a.focalLength / b.focalLength - 1) / 0.001,
    a.focusDistance === b.focusDistance || Math.abs((a.focusDistance ?? Infinity) - (b.focusDistance ?? Infinity)) < 0.001 ? 0 : Infinity,
  );
/** The worst frame of the shot outside a window: before it, and from the key it goes on to. */
const worstOutside = (was: LayoutDoc, is: LayoutDoc, from: number, to: number) => {
  const { fps, duration } = shotIn(was);
  const next = shotIn(was).camera.marks.find((mark) => mark.time > to + 1e-6)?.time ?? Infinity;
  const [before, now] = [cameraOf(was), cameraOf(is)];
  let worst = { t: 0, by: 0 };
  for (let frame = 0; frame / fps <= duration; frame++) {
    const t = frame / fps;
    if (t >= from - 1e-9 && t < next - 1e-9) continue;
    const by = apart(before(t), now(t));
    if (by > worst.by) worst = { t, by };
  }
  return worst;
};
const random = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const PLACED = apply(
  createLayoutDoc(),
  { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, headingDeg: 180, label: 'JUNE' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 9, z: 20 },
  { op: 'set_marks', shotId: 'sh1', entityId: 'car', marks: [{ time: 0, x: 9, z: 20 }, { time: 7, x: -4, z: -20 }] },
);
/** A shot nobody would direct: keys near and far, held, eased or not, on a car, in a hand, locked, shaken. */
function anyShot(any: () => number): LayoutDoc {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(any() * list.length)]!;
  const between = (least: number, most: number) => least + any() * (most - least);
  const times = [0];
  while (times.length < 2 + Math.floor(any() * 5)) {
    const next = times[times.length - 1]! + pick([1 / 24, 0.04, 0.09, 0.2, 0.5, 1.1, 1.7, 2.6]);
    if (next >= 8) break;
    times.push(Math.round(next * 1000) / 1000);
  }
  if (any() < 0.4) times.push(8);
  const marks = times.map((time) => ({
    time, x: between(-9, 9), y: between(0.4, 4), z: between(-9, 9), panDeg: between(-180, 180), tiltDeg: between(-40, 40), rollDeg: any() < 0.2 ? between(-20, 20) : 0,
    focalLengthMm: between(18, 90), easeIn: pick([0, 0.3, 1]), easeOut: pick([0, 0.3, 1]), ...(any() < 0.25 ? { holdS: between(0.05, 1.5) } : {}),
  }));
  const mounted = any() < 0.15;
  return apply(
    PLACED,
    { op: 'update_shot', shotId: 'sh1', fps: pick([24, 25, 30]) },
    { op: 'set_camera_options', shotId: 'sh1', path: pick(['flow', 'stops']), ...(mounted ? { rig: 'carMount', mountEntityId: 'car' } : { rig: pick(['sticks', 'handheld']) }) },
    { op: 'set_camera_marks', shotId: 'sh1', marks },
    ...(any() < 0.15 ? [{ op: 'aim_lock', shotId: 'sh1', subjectId: 'june' }] : []),
    ...(any() < 0.15 ? [{ op: 'set_camera_shakes', shotId: 'sh1', shakes: [{ atS: 2, strength: 1 }] }] : []),
  );
}
/** A window of it: anywhere, on a key, or just before or after one. */
function anyWindow(doc: LayoutDoc, any: () => number): { fromS: number; toS: number } {
  const keys = shotIn(doc).camera.marks.map((mark) => mark.time);
  const near = keys[Math.floor(any() * keys.length)]!;
  const fromS = [any() * 7, near, near + 0.03, near - 0.03, near + 0.12][Math.floor(any() * 5)]!;
  const from = Math.min(7.4, Math.max(0, Math.round(fromS * 1000) / 1000));
  return { fromS: from, toS: Math.min(8, Math.round((from + 0.5 + any() * 3) * 1000) / 1000) };
}

describe('a move in a window changes nothing outside it', () => {
  const PRESETS = CAMERA_MOVE_PRESETS.map(({ id }) => id);

  it('to a millimetre and a hundredth of a degree, every frame of 300 windows of shots of every kind', () => {
    const wrong: string[] = [];
    for (let seed = 1; seed <= 300; seed++) {
      const any = random(seed);
      const was = anyShot(any);
      const window = anyWindow(was, any);
      const op = { op: 'apply_camera_move', shotId: 'sh1', presetId: PRESETS[seed % PRESETS.length]!, subjectId: 'june', ...window };
      const result = applyLayoutOps(was, [op]);
      if (!result.ok) {
        wrong.push(`${seed}: refused, ${result.errors[0]!.message}`);
        continue;
      }
      const { t, by } = worstOutside(was, result.doc, window.fromS, window.toS);
      if (by > 1) wrong.push(`${seed}: ${shotIn(was).camera.path ?? 'stops'} ${op.presetId} ${window.fromS}-${window.toS}, ${by.toFixed(1)} times too far off at ${t.toFixed(3)}`);
      expect(validateLayoutDoc(result.doc)).toEqual([]);
    }
    expect(wrong).toEqual([]);
  });

  it('nor does a second and a third move, inside another or beside it', () => {
    const wrong: string[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const any = random(1000 + seed);
      let doc = anyShot(any);
      for (let move = 0; move < 3; move++) {
        const window = anyWindow(doc, any);
        const next = apply(doc, { op: 'apply_camera_move', shotId: 'sh1', presetId: PRESETS[Math.floor(any() * PRESETS.length)]!, subjectId: 'june', ...window });
        const { t, by } = worstOutside(doc, next, window.fromS, window.toS);
        if (by > 1) wrong.push(`${seed}.${move}: ${window.fromS}-${window.toS}, ${by.toFixed(1)} times too far off at ${t.toFixed(3)}`);
        doc = next;
      }
    }
    expect(wrong).toEqual([]);
  });

  it('where the reader saw it: a quick leg, and a window that opens on a key', () => {
    for (const path of ['stops', 'flow']) {
      const was = apply(PLACED, { op: 'set_camera_options', shotId: 'sh1', path }, {
        op: 'set_camera_marks', shotId: 'sh1',
        marks: [{ time: 0, x: -4, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }, { time: 2.5, x: -4, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }, { time: 3, x: 0, y: 1.6, z: 5, panDeg: 60, tiltDeg: 0 }],
      });
      for (const [presetId, fromS, toS] of [['flyover', 3, 5], ['slow-push-in', 2.7, 5], ['slow-push-in', 3, 5]] as const) {
        const is = apply(was, { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 'june', fromS, toS });
        expect(worstOutside(was, is, fromS, toS).by, `${path} ${presetId} from ${fromS}`).toBeLessThan(1);
        // The move's own keys, and one more at most: the last frame before a jump.
        expect(shotIn(is).camera.marks.length).toBeLessThanOrEqual(2 + 8 + 1);
      }
    }
  });
});

describe('a jump is told in the answer and in the report', () => {
  const move = (doc: LayoutDoc, more: Op) => {
    const { doc: made, progress } = run(doc, { op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', ...more });
    return { made, said: progress[0]!, warned: buildLayoutShotReport(made, 'sh1').problems.find(({ kind }) => kind === 'camera_jumps')?.message ?? '' };
  };
  const still = apply(PLACED, { op: 'set_camera', shotId: 'sh1', mark: { x: 3, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 } });

  it('with every named move, however fast it goes on after it', () => {
    for (const { id: presetId } of CAMERA_MOVE_PRESETS) {
      for (const lasts of [0.5, 0.75, 1, 3]) {
        const { made, said, warned } = move(still, { presetId, fromS: 3, toS: 3 + lasts });
        const [was, is] = [cameraOf(still)(3 - 1 / 24), cameraOf(made)(3)];
        const metres = Math.hypot(is.position.x - was.position.x, is.position.y - was.position.y, is.position.z - was.position.z);
        if (metres < 1.5) continue;
        const words = `jumps ${metres < 10 ? Number(metres.toFixed(1)) : Math.round(metres)} m at 3s`;
        expect(said, `${presetId} in ${lasts} s`).toContain(words);
        expect(warned, `${presetId} in ${lasts} s`).toContain(words);
      }
    }
    expect(move(still, { presetId: 'drone-orbit-high', fromS: 3, toS: 3.5 }).said).toContain('jumps 9.4 m at 3s');
  });

  it('also at a second that already had one', () => {
    const jumping = apply(PLACED, {
      op: 'set_camera_marks', shotId: 'sh1',
      marks: [{ time: 0, x: 3, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }, { time: 2.99, x: 3, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }, { time: 3.03, x: 7, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }],
    });
    expect(layoutCameraJumps(shotIn(jumping)).map(({ metres }) => Math.round(metres))).toEqual([4]);
    expect(move(jumping, { presetId: 'flyover', fromS: 3.03, toS: 6 }).said).toMatch(/jumps \d\d m at 3\.03s/u);
    // Two in one batch: each line is of its own move.
    const { progress, doc } = run(still, { op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId: 'flyover', fromS: 3, toS: 6 }, { op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId: 'crane-down-intro', fromS: 3, toS: 6 });
    expect(progress.map((line) => /jumps [\d.]+ m at 3s/u.exec(line)?.[0])).toEqual([expect.any(String), 'jumps 6.4 m at 3s']);
    expect(layoutCameraJumps(shotIn(doc)).map(({ metres }) => metres.toFixed(1))).toEqual(['6.4']);
  });

  it('at the key it goes on to, and nowhere that the move did not touch', () => {
    const keys = [0, 5.04, 7, 7.04].map((time, index) => ({ time, x: [3, 9, 9, -9][index]!, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }));
    const { said } = move(apply(PLACED, { op: 'set_camera_marks', shotId: 'sh1', marks: keys }), { presetId: 'slow-push-in', fromS: 2, toS: 5 });
    expect(said).toMatch(/goes on to its key at 5\.04s\. But the camera jumps [\d.]+ m at 5\.04s, as a cut does: /u);
    expect(said).not.toContain('7.04');
    // One that runs on over the next key to the one after it, which was a jump already.
    const close = [0, 5.03, 5.07].map((time, index) => ({ time, x: [3, 9, -9][index]!, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }));
    expect(move(apply(PLACED, { op: 'set_camera_marks', shotId: 'sh1', marks: close }), { presetId: 'slow-push-in', fromS: 2, toS: 5 }).said).toMatch(/But the camera jumps [\d.]+ m at 5\.07s/u);
  });

  it('and a flash of another picture for two frames is two', () => {
    const keys = [0, 2, 2.04, 2.08, 6].map((time, index) => ({ time, x: index === 2 ? 6 : 0, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 }));
    expect(layoutCameraJumps(shotIn(apply(PLACED, { op: 'set_camera_marks', shotId: 'sh1', marks: keys }))).map(({ t, metres }) => [t, metres])).toEqual([[2.04, 6], [2.08, 6]]);
  });
});

describe('small things of a window', () => {
  it('opens on its own frame and not on the one before', () => {
    const was = apply(PLACED, { op: 'update_shot', shotId: 'sh1', durationS: 14 }, { op: 'set_camera', shotId: 'sh1', mark: { x: 3, y: 1.6, z: 5, panDeg: 0, tiltDeg: 0 } });
    const is = cameraOf(apply(was, { op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId: 'flyover', fromS: 9.46, toS: 12 }));
    expect(is(227 / 24).position.y).toBeCloseTo(1.6, 9);
    expect(is(228 / 24).position.y).toBeGreaterThan(8);
  });

  it('takes every named move from the shortest window on', () => {
    for (const { id: presetId } of CAMERA_MOVE_PRESETS) {
      for (const lasts of [0.25, 0.4, 0.5, 0.52]) {
        const result = applyLayoutOps(PLACED, [{ op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId, fromS: 2, toS: 2 + lasts }]);
        expect(result.ok, `${presetId} in ${lasts} s`).toBe(true);
      }
    }
  });

  it('takes one whose length is a hair off a round number', () => {
    // 2.7 - 2.3 is 0.4 and a little more, so the two first keys of a whip pan are not quite at one moment.
    for (const { id: presetId } of CAMERA_MOVE_PRESETS) {
      for (const from of [0.1, 0.7, 1.1, 2.3, 3.3, 4.7]) {
        for (const lasts of [0.4, 0.5]) {
          const result = applyLayoutOps(PLACED, [{ op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId, fromS: from, toS: Number((from + lasts).toFixed(2)) }]);
          expect(result.ok, `${presetId} from ${from} for ${lasts} s`).toBe(true);
        }
      }
    }
  });

  it('meets the move at the speed the camera has, where it flows', () => {
    const marks = [0, 4, 8].map((time) => ({ time, x: time * 1.5 - 6, y: 1.6, z: 8, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 }));
    const is = cameraOf(apply(PLACED, { op: 'set_camera_options', shotId: 'sh1', path: 'flow' }, { op: 'set_camera_marks', shotId: 'sh1', marks }, { op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId: 'slow-push-in', fromS: 2, toS: 5 }));
    const speed = (t: number, by: number) => Math.hypot(is(t + by).position.x - is(t).position.x, is(t + by).position.z - is(t).position.z) / Math.abs(by);
    expect(speed(2, -0.001)).toBeGreaterThan(1.4);
    expect(speed(2, 0.001)).toBeGreaterThan(1.1);
  });
});

describe('a key that a move put into the way of the camera', () => {
  const made = (path: string) => {
    const marks = [0, 6].map((time) => ({ time, x: time - 4, y: 1.6, z: 8, panDeg: time * 10, tiltDeg: 0, focalLengthMm: 35 }));
    const was = apply(PLACED, { op: 'set_camera_options', shotId: 'sh1', path }, { op: 'set_camera_marks', shotId: 'sh1', marks });
    return { was, is: apply(was, { op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId: 'flyover', fromS: 3, toS: 5 }) };
  };
  const parted = (doc: LayoutDoc) => shotIn(doc).camera.marks.filter((mark) => mark.partOf);

  it('carries the way it was put into, is told to older pages, and goes with a copy of the camera', () => {
    for (const path of ['stops', 'flow']) {
      const { was, is } = made(path);
      expect(parted(is).map(({ time, partOf }) => [time, partOf!.from.time, partOf!.to.time])).toEqual([[71 / 24, 0, 6]]);
      expect([was, is].map((doc) => layoutFeaturesOf(doc).includes('cameraTravel'))).toEqual([false, true]);
      const copied = apply(is, { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', name: 'Again', durationS: 8, copyCameraFrom: 'sh1' });
      const again = new ShotEvaluator(copied.scenes[0]!, copied.scenes[0]!.shots[1]!);
      for (const t of [0.5, 1.5, 2.5, 2.9]) expect(apart(again.evaluate(t).camera, cameraOf(was)(t)), `${path} at ${t}`).toBeLessThan(1);
    }
  });

  it('is a key like any other once the way there is another one', () => {
    for (const path of ['stops', 'flow']) {
      const { is } = made(path);
      const [first, key] = shotIn(is).camera.marks;
      const changes: Op[] = [
        { op: 'update_camera_mark', shotId: 'sh1', markId: first!.id, x: -6 },
        { op: 'update_camera_mark', shotId: 'sh1', markId: first!.id, easeOut: 0.9 },
        { op: 'update_camera_mark', shotId: 'sh1', markId: key!.id, time: 2 },
        { op: 'update_camera_mark', shotId: 'sh1', markId: key!.id, easeIn: 0.5 },
        { op: 'add_camera_mark', shotId: 'sh1', mark: { time: 1, x: 0, y: 3, z: 8, panDeg: 0, tiltDeg: 0 } },
        { op: 'remove_camera_mark', shotId: 'sh1', markId: first!.id },
        { op: 'set_camera_options', shotId: 'sh1', path: path === 'flow' ? 'stops' : 'flow' },
        { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'car' },
      ];
      for (const change of changes) expect(parted(apply(is, change)), `${path} ${JSON.stringify(change)}`).toEqual([]);
      // What changes nothing about that way leaves it.
      expect(parted(apply(is, { op: 'update_camera_mark', shotId: 'sh1', markId: shotIn(is).camera.marks.at(-1)!.id, x: 5 }))).toHaveLength(1);
    }
  });

  it('stays in it when an agent sends the listed keys back to change another one', () => {
    for (const path of ['stops', 'flow']) {
      const { was, is } = made(path);
      const listed = (viewLayout(is).scenes[0] as { shots: { camera: { keys: Record<string, number>[] } }[] }).shots[0]!.camera.keys;
      const back = listed.map(({ pan_deg: panDeg, tilt_deg: tiltDeg, roll_deg: rollDeg, focal_length_mm: focalLengthMm, hold_s: holdS, ease_in: easeIn, ease_out: easeOut, ...place }) =>
        Object.fromEntries(Object.entries({ ...place, panDeg, tiltDeg, rollDeg, focalLengthMm, holdS, easeIn, easeOut }).filter(([name, value]) => name !== 'mark_id' && value !== undefined)));
      const send = (change: (keys: Record<string, number>[]) => void) => {
        const keys = structuredClone(back) as Record<string, number>[];
        change(keys);
        return apply(is, { op: 'set_camera_marks', shotId: 'sh1', marks: keys });
      };
      const again = send((keys) => (keys.at(-1)!.x! += 2));
      expect(parted(again), path).toEqual([expect.objectContaining({ partOf: parted(is)[0]!.partOf })]);
      for (let t = 0; t < 2.95; t += 1 / 24) expect(apart(cameraOf(again)(t), cameraOf(was)(t)), `${path} at ${t}`).toBeLessThan(1);
      // The key itself put elsewhere, or the one the way comes from.
      expect(parted(send((keys) => (keys[1]!.x! += 0.01))), path).toEqual([]);
      expect(parted(send((keys) => (keys[0]!.x! += 0.01))), path).toEqual([]);
      expect(parted(send((keys) => (keys[0]!.easeOut = 0.9))), path).toEqual([]);
    }
  });

  it('has no speed left at a key where the camera now rests', () => {
    const marks = [0, 3, 6, 9, 12].map((time) => ({ time, x: time * 2 - 12, y: 1.6, z: 8, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 }));
    const flowing = apply(PLACED, { op: 'update_shot', shotId: 'sh1', durationS: 14 }, { op: 'set_camera_options', shotId: 'sh1', path: 'flow' }, { op: 'set_camera_marks', shotId: 'sh1', marks });
    const is = apply(flowing, { op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId: 'slow-push-in', fromS: 0.8, toS: 1.6 });
    const keyAt = (doc: LayoutDoc, time: number) => shotIn(doc).camera.marks.find((mark) => mark.time === time)!;
    const speedInto = (doc: LayoutDoc, t: number) => (cameraOf(doc)(t).position.x - cameraOf(doc)(t - 0.001).position.x) / 0.001;
    expect(keyAt(is, 6).partOf).toBeDefined();
    expect(speedInto(is, 6)).toBeCloseTo(2, 1);
    const held = apply(is, { op: 'update_camera_mark', shotId: 'sh1', markId: keyAt(is, 6).id, holdS: 1 });
    const last = apply(is, ...[9, 12].map((time) => ({ op: 'remove_camera_mark', shotId: 'sh1', markId: keyAt(is, time).id })));
    const copied = apply(is, { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', name: 'Short', durationS: 7, copyCameraFrom: 'sh1' });
    const short = { ...copied, scenes: [{ ...copied.scenes[0]!, shots: [copied.scenes[0]!.shots[1]!] }] } as LayoutDoc;
    for (const [what, doc] of Object.entries({ held, last, short })) {
      expect(keyAt(doc, 6).partOf, what).toBeUndefined();
      expect(Math.abs(speedInto(doc, 6)), what).toBeLessThan(0.05);
    }
    // Cut away from while it goes, the camera is as fast to its last frame there.
    const cut = apply(is, { op: 'add_camera_mark', shotId: 'sh1', mark: { time: 6.02, x: -9, y: 1.6, z: 8, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 } });
    expect(speedInto(cut, 6)).toBeCloseTo(2, 1);
    // And at the other end: a camera has no speed on the first of its keys.
    const from = shotIn(is).camera.marks.filter((mark) => mark.time < 3).map((mark) => ({ op: 'remove_camera_mark', shotId: 'sh1', markId: mark.id }));
    expect(keyAt(apply(is, ...from), 6).partOf).toBeUndefined();
  });

  it('is refused where it is not such a way', () => {
    const { is } = made('flow');
    const issues = (change: (travel: Record<string, Record<string, unknown>>) => void) => {
      const doc = structuredClone(is);
      change(parted(doc)[0]!.partOf as never);
      return validateLayoutDoc(doc).map(({ path, message }) => `${path.replace(/^.*partOf/u, '')} ${message}`);
    };
    expect(issues(() => {})).toEqual([]);
    expect(issues((travel) => (travel.to!.time = 0))).toEqual(['.to.time comes after the time it starts from']);
    expect(issues((travel) => (travel.from!.focalLength = 2))).toHaveLength(1);
    expect(issues((travel) => (travel.from!.rate = [0, 0, 0]))).not.toEqual([]);
    expect(issues((travel) => (travel.from!.rate = [0, 0, 0, 0, 0, 0, 0]))).toEqual(['.to.rate is at both ends or at neither']);
    expect(issues((travel) => (travel.to!.note = 'x'))).toHaveLength(1);
  });
});

describe('a named move in a window, beside the lock that composes', () => {
  const walks: Op[] = [
    { op: 'update_shot', shotId: 'sh1', durationS: 9 },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: -6, z: 0, label: 'JUNE' },
    { op: 'set_marks', shotId: 'sh1', entityId: 'june', marks: [{ time: 0, x: -6, z: 0, gait: 'walk' }, { time: 9, x: 6, z: 0, gait: 'walk' }] },
    { op: 'set_camera', shotId: 'sh1', mark: { x: -2, y: 1.6, z: 7, lookAt: { x: -2, y: 1, z: 0 } } },
  ];
  const tracked = CAMERA_MOVE_PRESETS.filter(({ track }) => track).map(({ id }) => id);

  it('looks at its subject where they are by the seconds of the shot, and not of the window', () => {
    expect(tracked.length).toBeGreaterThan(10);
    for (const presetId of tracked) {
      const moved = apply(createLayoutDoc(), ...walks, { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 'june', fromS: 5, toS: 8 });
      expect(shotIn(moved).camera.trackEntityId, presetId).toBeUndefined();
      const [own, locked] = [cameraOf(moved), cameraOf(apply(moved, { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' }))];
      // Its last key has it look where the lock would.
      expect(turn(own(8).pan, locked(8).pan), presetId).toBeLessThan(2);
      expect(turn(own(8).tilt, locked(8).tilt), presetId).toBeLessThan(2);
    }
  });
});
