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
// taken, read, reported on and drawn as it was. The digests are from the code without the sizes, last
// on 2026-12-25, with faces, hidden people and clips drawn by the server in it: a change of theirs
// changes these, and one that only gives things sizes does not. The reports are since then without the
// overlaps nobody would see: a couch was held to be as deep as it is wide, and a tree as wide as its
// crown from the ground up. Held against the models as they are drawn, 178 such lines of this layout
// went, none of two that are more than 10 cm in each other, and 6 came. Of the drawing two things are
// meant to be new, both plain faults before: the goal has a net of strands in place of a board, and the
// gazebo a railing in place of a plate across its floor. Every other piece is where it was.
// The words were taken once more when films came in: a view says of each camera that it stops at its keys,
// and what is cut by the edge of the picture is in it, so 27 things are no longer told never to be. Held
// against both sides of that join, no line is new and none that both had is gone.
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
    expect(digest(JSON.stringify(viewLayout(doc)))).toBe('9b57b8da3c16b0e6fbb90fa7e0436949a5ff7c03c825787f139b5359aa7607bf');
    expect(digest(JSON.stringify(shots.flatMap((shot) => reportShots(doc, [shot], { now: () => 0 }))))).toBe('26f82205ded47ee6f924cff35f532e797edd8d89e530d22e0a2014158725d7c8');
  });

  it('is drawn the same, piece by piece', () => {
    expect(digest(drawn(doc))).toBe('0297cb1e0365caa02366fbc9efc2e9478f3bdf29c3d8f78ff2e24b34eab4607e');
  });
});
