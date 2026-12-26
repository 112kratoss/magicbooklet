// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { footAt, giantPose, LAYOUT_GIANT_ID, LAYOUT_QUADRUPEDS, quadrupedPose, type CreatureMoment, type CreaturePose } from '@/lib/layout-creatures';
import { createLayoutDoc } from '@/lib/layout-doc';
import { applyLayoutOps } from '@/lib/layout-ops';
import type { GaitId, V3 } from '@/vendor/blockout/engine/types';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

const POSES: [string, (moment: CreatureMoment) => CreaturePose][] = [
  ...Object.entries(LAYOUT_QUADRUPEDS).map(([id, spec]): [string, (moment: CreatureMoment) => CreaturePose] => [id, (moment) => quadrupedPose(spec, moment)]),
  [LAYOUT_GIANT_ID, giantPose],
];
const VEHICLES = ['vehicle.fighterJet', 'vehicle.helicopter', 'vehicle.speedboat', 'vehicle.ship'];
const GAITS: GaitId[] = ['stand', 'walk', 'jog', 'run', 'crouch', 'sit', 'lie', 'fall'];
const apart = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const limbs = (pose: CreaturePose) => Object.entries(pose.chains).filter(([name]) => !name.startsWith('wing'));

describe('how a creature moves', () => {
  it('leaves a foot where it was put down for as long as it is on the ground', () => {
    for (const { gaits } of Object.values(LAYOUT_QUADRUPEDS)) {
      for (const gait of Object.values(gaits)) {
        const down = Array.from({ length: 200 }, (_, i) => (i / 200) * gait.stride).filter((gone) => footAt(gone / gait.stride, gait).swing === 0);
        // The body has gone on by `gone`, toward -z, and the foot back by as much within it.
        const spots = down.map((gone) => footAt(gone / gait.stride, gait).z - gone);
        expect(Math.max(...spots) - Math.min(...spots)).toBeLessThan(1e-9);
        expect(down.length / 200).toBeCloseTo(gait.duty, 1);
      }
    }
  });

  it.each(POSES)('keeps every bone of %s as long as it is, whatever it does', (_id, pose) => {
    const lengths = (moment: CreatureMoment) => limbs(pose(moment)).map(([name, points]) => [name, points.slice(1).map((point, i) => apart(points[i]!, point))] as const);
    const rest = lengths({ gait: 'stand', distance: 0, speed: 0, time: 0 });
    for (const gait of GAITS) {
      for (let t = 0; t < 3; t += 0.23) {
        for (const above of [0, 1.1, 40]) {
          const speed = gait === 'run' ? 11 : gait === 'jog' ? 4 : gait === 'walk' ? 1.5 : 0;
          lengths({ gait, distance: speed * t, speed, time: t, above }).forEach(([name, bones], chain) =>
            bones.forEach((length, bone) => {
              // The tail and the tip of a trunk rest on the ground and may bend there.
              if (name === 'tail' || name === 'trunk') expect(length).toBeLessThan(rest[chain]![1][bone]! * 2);
              else expect(length, `${gait} ${name} ${bone}`).toBeCloseTo(rest[chain]![1][bone]!, 1);
            }),
          );
        }
      }
    }
  });

  it.each(POSES)('sets %s off from the way it stands, and back to it', (_id, pose) => {
    const still = pose({ gait: 'walk', distance: 7.3, speed: 0, time: 2 });
    const barely = pose({ gait: 'walk', distance: 7.3, speed: 0.01, time: 2 });
    for (const [name, points] of limbs(still)) points.forEach((point, i) => expect(apart(point, barely.chains[name]![i]!), name).toBeLessThan(0.02));
  });

  it.each(POSES)('moves %s at any size as it moves at its own', (_id, pose) => {
    const own = pose({ gait: 'run', distance: 12, speed: 9, time: 1.3, above: 0, scale: 1 });
    const large = pose({ gait: 'run', distance: 120, speed: 90, time: 1.3, above: 0, scale: 10 });
    expect(large).toEqual(own);
  });
});

const drawnBox = (assetId: string, moment: { gait: GaitId; speed: number; time: number; above?: number }) => {
  const { group, animate } = buildAsset(assetId);
  animate!({ phase: 0, distance: moment.speed * moment.time, ...moment });
  group.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(group, true);
};

describe('how a creature or a vehicle is drawn', () => {
  it.each([...POSES.map(([id]) => id)])('stands %s on the ground, going or lying', (assetId) => {
    const { max } = drawnBox(assetId, { gait: 'stand', speed: 0, time: 0 });
    for (const gait of GAITS) {
      for (const time of [0.4, 1.1, 1.75]) {
        const speed = gait === 'run' ? 9 : gait === 'walk' ? 1.5 : 0;
        const box = drawnBox(assetId, { gait, speed, time });
        expect(box.min.y, `${gait} ${time}`).toBeGreaterThan(-0.09 * max.y);
        expect(box.min.y, `${gait} ${time}`).toBeLessThan(0.12 * max.y);
      }
    }
  });

  it('is the same picture for the same moment, whatever was drawn before it', () => {
    for (const assetId of [...POSES.map(([id]) => id), ...VEHICLES]) {
      const state = (group: THREE.Object3D) => {
        const all: number[] = [];
        group.traverse((object) => all.push(...object.position.toArray(), ...object.quaternion.toArray(), object.visible ? 1 : 0));
        return all;
      };
      const moment = { gait: 'run' as const, phase: 0, speed: 8, distance: 20, time: 2.5, above: 6, scale: 1 };
      const [one, two] = [buildAsset(assetId), buildAsset(assetId)];
      one.animate!(moment);
      two.animate!({ ...moment, gait: 'walk', time: 9, distance: 3, above: 0 });
      two.animate!(moment);
      expect(state(two.group), assetId).toEqual(state(one.group));
    }
  });

  it('spreads the wings of a dragon in the air, and folds them on the ground', () => {
    const across = (above: number) => {
      const box = drawnBox('animal.dragon', { gait: 'walk', speed: above ? 12 : 0, time: 1, above });
      return box.max.x - box.min.x;
    };
    expect(across(0)).toBeLessThan(9);
    expect(across(10)).toBeGreaterThan(14);
  });

  it("turns a helicopter's blades once it is up or has moved, and takes a jet's wheels in", () => {
    const blades = (moment: { speed: number; distance: number; time: number; above: number }) => {
      const { group, animate } = buildAsset('vehicle.helicopter');
      animate!({ gait: 'walk', phase: 0, ...moment });
      return group.children[0]!.children[0]!.children.filter((child) => child.type === 'Group')[0]!.rotation.y;
    };
    expect(blades({ speed: 0, distance: 0, time: 3, above: 0 })).toBe(0);
    expect(blades({ speed: 0, distance: 0, time: 3, above: 5 })).not.toBe(0);
    expect(blades({ speed: 0, distance: 9, time: 3, above: 0 })).not.toBe(0);
    expect(drawnBox('vehicle.fighterJet', { gait: 'walk', speed: 0, time: 0 }).min.y).toBeCloseTo(0, 1);
    const shown = (above: number) => {
      const { group, animate } = buildAsset('vehicle.fighterJet');
      animate!({ gait: 'walk', phase: 0, speed: 90, distance: 900, time: 10, above });
      return group.children[0]!.children.filter((child) => child.type === 'Group').map((child) => child.visible);
    };
    expect([shown(0), shown(30)]).toEqual([[true], [false]]);
  });
});

describe('a creature in a layout', () => {
  it('needs a gait, and may go as fast as its kind', () => {
    const run = (assetId: string, metres: number, gait?: string) =>
      applyLayoutOps(createLayoutDoc(), [
        { op: 'add_entity', sceneId: 'sc1', entityId: 'it', assetId, x: 0, z: 0 },
        { op: 'add_mark', shotId: 'sh1', entityId: 'it', mark: { time: 0, x: 0, z: 0, ...(gait ? { gait } : {}) } },
        { op: 'add_mark', shotId: 'sh1', entityId: 'it', mark: { time: 4, x: 0, z: -metres, ...(gait ? { gait } : {}) } },
      ]);
    expect(run('animal.ridingHorse', 60, 'run').ok).toBe(true);
    expect(run('animal.ridingHorse', 60).ok).toBe(false);
    expect(run('animal.ridingHorse', 200, 'run').ok).toBe(false);
    expect(run('animal.elephant', 60, 'run').ok).toBe(false);
    expect(run('animal.dragon', 200, 'run').ok).toBe(true);
    expect(run('vehicle.fighterJet', 400).ok).toBe(true);
  });
});
