// @vitest-environment node
import { createHash } from 'node:crypto';

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { reportShots, viewLayout } from '@/lib/layout-agent-view';
import { serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

import saved from './fixtures/layout-before-sizes.json';

// A layout stored on 2026-12-24, before shapes had sizes, things could be built of parts, or a
// stand-in could be larger than four times its own size: every stand-in of the catalogue, at
// ordinary scales, some of them moving. A saved layout keeps what it holds, so it must still be
// taken, read, reported on and drawn as it was. The digests are from the code of main without the
// sizes, last on 2026-12-25: how a seated person faces had changed there (#1184), nothing else.
const doc = saved as unknown as LayoutDoc;
const digest = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Where every piece of every stand-in is drawn, at a few moments of each shot. */
function drawn(layout: LayoutDoc): string {
  const place = new THREE.Vector3();
  const size = new THREE.Vector3();
  const lines: string[] = [];
  for (const scene of layout.scenes) {
    const bodies = new Map(scene.entities.map((entity) => [entity.id, { entity, body: buildAsset(entity.assetId, entity.params) }]));
    for (const shot of scene.shots) {
      const evaluator = new ShotEvaluator(scene, shot);
      for (const t of [0, shot.duration / 3, shot.duration]) {
        const { entities, camera } = evaluator.evaluate(t);
        lines.push(JSON.stringify(camera, (_, value) => (typeof value === 'number' ? Number(value.toFixed(5)) : value)));
        for (const state of entities) {
          const { entity, body } = bodies.get(state.entityId)!;
          body.group.position.set(state.position.x, state.position.y, state.position.z);
          body.group.rotation.y = state.heading;
          body.group.scale.setScalar(entity.transform.scale);
          body.animate?.({ gait: state.gait, phase: 0.25, speed: state.speed, distance: state.distanceTravelled, time: t, overrides: state.joints });
          body.group.updateMatrixWorld(true);
          const pieces: string[] = [];
          body.group.traverse((piece) => {
            piece.getWorldPosition(place);
            piece.getWorldScale(size);
            const { geometry } = piece as THREE.Mesh;
            pieces.push([...place.toArray(), ...size.toArray()].map((value) => value.toFixed(4)).join(',') + (geometry ? `#${geometry.getAttribute('position').count}` : ''));
          });
          lines.push(`${state.entityId} ${pieces.join(' ')}`);
        }
      }
    }
  }
  return lines.join('\n');
}

describe('a layout saved before things had sizes', () => {
  it('is still taken, byte for byte', () => {
    expect(validateLayoutDoc(doc)).toEqual([]);
    expect(digest(serializeLayoutDoc(doc))).toBe('697a4ed4e723adda78b42cf0fc6b6aee4beff6494a376d2273530523cad177c1');
  });

  it('is read and reported on in the same words', () => {
    const shots = doc.scenes.flatMap((scene) => scene.shots.map((shot) => shot.id));
    expect(digest(JSON.stringify(viewLayout(doc)))).toBe('542b42dd0480d83f861596e37cc882c5df002f62e1bac940dc4f7e9317720c82');
    expect(digest(JSON.stringify(shots.flatMap((shot) => reportShots(doc, [shot], { now: () => 0 }))))).toBe('e97429e658c11d1dca85e8cc69a2f8d38b06def495eafe3c59514270b26cbcfc');
  });

  it('is drawn the same, piece by piece', () => {
    expect(digest(drawn(doc))).toBe('4df3d31b68acbab576dbeae8020bed3ec2ece1f63718b45cf0d9c6731d761c0f');
  });
});
