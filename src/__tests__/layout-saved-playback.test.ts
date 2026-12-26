// @vitest-environment node
import { createHash } from 'node:crypto';

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { layoutFeaturesOf } from '@/lib/layout-features';
import { applyLayoutOps } from '@/lib/layout-ops';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

import saved from './fixtures/layout-fight-before-beats.json';
import savedMotions from './fixtures/layout-motions-before-turned.json';

// A fight staged by the engine's own routine and stored before fights were made of beats
// (2026-12-24). A saved layout keeps its marks, so it must open and play as it did: the digest is of
// where everyone stood, how they were posed and where every part of them was drawn. It was taken from
// the code as it was before `keepFacing`, `bodyPitch` and `bodyLift` were added, and taken again once
// on purpose, when the elbows of a walk were turned the right way round (whoever is between two of
// these marks is drawn as a walk): with those elbows alone put back, this code still gave the digest
// before, 99accf2a3b7c612db0e4e7991fd0ce3c23dcf6f25c03b830592265ecdbf4e4e7.
const PLAYED_BEFORE = '1f9423c5fbc604b85a1398c5658b93b00bd0c735adccd6ca99cc13f81ef7c8cb';

function played(doc: LayoutDoc): string {
  const scene = doc.scenes[0]!;
  const shot = scene.shots[0]!;
  const evaluator = new ShotEvaluator(scene, shot);
  const bodies = new Map(scene.entities.map((entity) => [entity.id, buildAsset(entity.assetId)]));
  const digest = createHash('sha256');
  const place = new THREE.Vector3();
  for (let frame = 0; frame <= shot.duration * 24; frame++) {
    const { entities } = evaluator.evaluate(frame / 24);
    for (const state of entities) {
      const body = bodies.get(state.entityId)!;
      body.group.position.set(state.position.x, state.position.y, state.position.z);
      body.group.rotation.y = state.heading;
      body.animate!({ gait: state.gait, phase: 0.25, speed: state.speed, distance: state.distanceTravelled, time: frame / 24, overrides: state.joints });
      body.group.updateMatrixWorld(true);
      const drawn: string[] = [];
      body.group.traverse((part) => {
        part.getWorldPosition(place);
        drawn.push(`${place.x.toFixed(5)},${place.y.toFixed(5)},${place.z.toFixed(5)}`);
      });
      digest.update(`${state.entityId} ${state.gait} ${state.heading.toFixed(6)} ${drawn.join(' ')}\n`);
    }
  }
  digest.update(JSON.stringify(evaluator.warnings().map((warning) => [warning.entityId, warning.legIndex, warning.gait, warning.verdict.kind])));
  return digest.digest('hex');
}

describe('a fight saved before fights were made of beats', () => {
  const doc = saved as unknown as LayoutDoc;

  it('still opens: the validator takes it as it is', () => {
    expect(validateLayoutDoc(doc)).toEqual([]);
    expect(doc.scenes[0]!.blocking[0]!.tracks.map((track) => track.marks.length)).toEqual([28,32]);
  });

  it('plays, pose for pose, as it did, but for the elbows of a walk', () => {
    expect(played(doc)).toBe(PLAYED_BEFORE);
  });
});

// Five ready-made motions, a dance and a foot chase, stored by the code as it was before the
// library's bends were turned the right way as they are applied and the chase was rewritten
// (2026-12-24). The marks hold the poses they were given then, back to front as they are, and a
// layout somebody has already filmed from must not change under them. Taken again on purpose with the
// fight's, for the elbows of a walk, a jog and a run and the lean of a run, which its chase and its
// dance have: with those three lines alone put back, this code still gave the digest before,
// efce6536bca27767e2308f78fe2cc8a509e0f89786fb768baa4d5608a95b26a1.
const MOTIONS_PLAYED_BEFORE = 'bd4844c0ae0a03e34a726af45eaba2afcc609e0976b4ba30524be8fa7d5d6cf5';

describe('motions saved before the library was turned the right way', () => {
  const doc = savedMotions as unknown as LayoutDoc;

  it('still opens: the validator takes it as it is', () => {
    expect(validateLayoutDoc(doc)).toEqual([]);
    expect(doc.scenes[0]!.blocking[0]!.tracks).toHaveLength(10);
  });

  it('plays, pose for pose, as it did, but for the elbows and the lean of whoever travels', () => {
    expect(played(doc)).toBe(MOTIONS_PLAYED_BEFORE);
  });
});

// A camera locked on a fighter before a lock composed its picture (`trackComposes`, 2026-12-25): its
// pan and its tilt every half second, taken from the code as it was then.
const AIMED_BEFORE = [
  [0.9964616558350814, -0.03450853941373965],
  [0.9910520026638646, -0.03448206202281064],
  [1.0003553643844378, -0.03492009260802682],
  [0.9999139153361595, -0.03154695933157108],
  [1.0133325252984473, -0.03291162520471587],
  [1.0276312290080059, -0.03376398137159847],
  [1.047297777538663, -0.03433166962089263],
  [1.0734856997427005, -0.0356063532835205],
  [1.1623288025628853, -0.03449396067312619],
  [1.2193719086533183, -0.03237705566479596],
  [1.270535725202816, -0.03500340120982636],
  [1.338204230374975, -0.027929542304047175],
  [1.3592113350354753, -0.025806171054593013],
  [1.3911484146194355, -0.02731180496716446],
  [1.3990177938780546, -0.028795514432026405],
  [1.3953424035545572, -0.02970241767136921],
  [1.3972022073989798, -0.02781490794219473],
];

describe('a camera locked on somebody before a lock composed its picture', () => {
  const doc = structuredClone(saved) as unknown as LayoutDoc;
  const [scene, shot] = [doc.scenes[0]!, doc.scenes[0]!.shots[0]!];
  const key = { hold: 0, easeIn: 0.25, easeOut: 0.25, pan: 0, tilt: 0, roll: 0 };
  shot.camera.trackEntityId = 'f-1';
  shot.camera.marks = [
    { ...key, id: 'sh1.c1', time: 0, position: { x: 4, y: 1.6, z: 3 }, focalLength: 35 },
    { ...key, id: 'sh1.c2', time: 6, position: { x: 0.9, y: 1.5, z: 0.4 }, focalLength: 50 },
  ];
  /** The most its pan or its tilt is off from then, over the shot. */
  const off = (evaluator: ShotEvaluator): number =>
    Math.max(
      ...AIMED_BEFORE.flatMap(([pan, tilt], i) => {
        const { camera } = evaluator.evaluate(i / 2);
        return [Math.abs(camera.pan - pan!), Math.abs(camera.tilt - tilt!)];
      }),
    );

  it('still opens, and is told to no page as something new', () => {
    expect(validateLayoutDoc(doc)).toEqual([]);
    expect(layoutFeaturesOf(doc)).toEqual([]);
  });

  it('aims as it did, to the last digit', () => {
    expect(off(new ShotEvaluator(scene, shot))).toBeLessThan(1e-12);
    // And a lock set now does not, or this would hold nothing.
    expect(off(new ShotEvaluator(scene, { ...shot, camera: { ...shot.camera, trackComposes: true } }))).toBeGreaterThan(0.05);
  });

  it('has the keys it was stored with when the lock is taken off, and when it was set again before that', () => {
    const [again, away] = ['f-1', null].map((subjectId) => ({ op: 'aim_lock', shotId: 'sh1', subjectId }));
    for (const ops of [[away], [again, away]]) {
      const freed = applyLayoutOps(doc, ops);
      if (!freed.ok) throw new Error(JSON.stringify(freed.errors));
      expect(freed.doc.scenes[0]!.shots[0]!.camera.marks).toEqual(shot.camera.marks);
    }
  });
});

// The keys of a snap zoom on a fighter, and between them one told to look at the other, before a key
// that looks at somebody composed its picture (2026-12-25): the time, the pan and the tilt they were
// written with then. A key keeps what it was written with.
const KEYED_BEFORE = [
  [0, 0.9934084183953089, -0.03216192680131955],
  [2, 0.858192604896306, -0.06217873744058962],
  [3.85, 1.015314818010264, -0.030086143992759665],
  [4, 1.0247590404871678, -0.02950578860796602],
  [4.15, 1.0304030940420645, -0.029157688317383187],
  [8, 1.083969985763164, -0.02693980861421184],
];

describe('keys that looked at somebody before such a key composed its picture', () => {
  const doc = structuredClone(saved) as unknown as LayoutDoc;
  const { camera } = doc.scenes[0]!.shots[0]!;
  camera.rigIntensity = 0;
  camera.markSeq = KEYED_BEFORE.length;
  camera.marks = KEYED_BEFORE.map(([time, pan, tilt], i) => ({ id: `sh1.c${i + 1}`, time: time!, hold: 0, easeIn: 0.25, easeOut: 0.25, position: { x: 4, y: 1.6, z: 3 }, pan: pan!, tilt: tilt!, roll: 0, focalLength: 35 }));

  it('stay as they were written as the layout is played and worked on', () => {
    const worked = applyLayoutOps(doc, [
      { op: 'update_camera_mark', shotId: 'sh1', markId: 'sh1.c5', focalLengthMm: 85 },
      { op: 'add_camera_mark', shotId: 'sh1', mark: { time: 6, x: 3, y: 1.6, z: 2, lookAt: { entityId: 'f-1' } } },
      { op: 'set_camera_options', shotId: 'sh1', rig: 'sticks' },
      { op: 'move_entity', entityId: 'f-1', x: 1 },
      { op: 'update_shot', shotId: 'sh1', durationS: 9 },
    ]);
    if (!worked.ok) throw new Error(JSON.stringify(worked.errors));
    for (const { scenes } of [doc, worked.doc]) {
      const shot = scenes[0]!.shots[0]!;
      const evaluator = new ShotEvaluator(scenes[0]!, shot);
      for (const [time, pan, tilt] of KEYED_BEFORE) {
        expect(shot.camera.marks.find((key) => key.time === time), `${time}`).toMatchObject({ pan, tilt });
        const played = evaluator.evaluate(time!).camera;
        expect([played.pan, played.tilt].map((angle) => angle.toFixed(12)), `${time}`).toEqual([pan, tilt].map((angle) => angle!.toFixed(12)));
      }
    }
  });
});
