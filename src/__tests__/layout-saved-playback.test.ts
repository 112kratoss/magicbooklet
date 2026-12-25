// @vitest-environment node
import { createHash } from 'node:crypto';

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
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
