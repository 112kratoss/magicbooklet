// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { bodyPoints, lengthOf, mannequinRig, sub, toBody, toScene, v3, withFootAt, withHandAt, withJointToward, type Joints } from '@/lib/layout-mannequin';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// The skeleton in layout-mannequin.ts says where a hand or a foot is without three.js. What a person
// sees is what builders.ts draws, so the two are held together here for every person there is.
const PEOPLE = ASSET_CATALOG.filter((asset) => asset.id.startsWith('person.')).map((asset) => asset.id);

const POSE: Joints = {
  bodyPitch: 0.31,
  bodyLift: -0.12,
  torsoX: -0.22,
  torsoY: 0.4,
  torsoZ: 0.17,
  headX: 0.2,
  headY: -0.5,
  headZ: 0.1,
  shoulderLX: 1.3,
  shoulderLZ: 0.35,
  elbowL: -0.9,
  shoulderRX: 0.4,
  shoulderRZ: 0.6,
  elbowR: -1.4,
  hipLX: 0.9,
  hipLZ: 0.2,
  kneeL: 1.1,
  hipRX: -0.3,
  hipRZ: 0.15,
  kneeR: 0.4,
};

/** The drawn limbs: the one group at each end of the chain that has no named handle. */
function drawn(assetId: string, joints: Joints) {
  const built = buildAsset(assetId);
  built.animate!({ gait: 'stand', phase: 0, speed: 0, distance: 0, time: 0, overrides: joints });
  built.group.updateMatrixWorld(true);
  const groups = (node: THREE.Object3D): THREE.Object3D[] => node.children.filter((child) => (child as THREE.Group).isGroup);
  const root = groups(built.group)[0]!;
  const pelvis = groups(root)[0]!;
  const [torso, hipL, hipR] = groups(pelvis);
  const [head, shoulderL, shoulderR] = groups(torso!).filter((node) => groups(node).length > 0 || node.children.length > 0);
  const at = (node: THREE.Object3D, y: number) => node.localToWorld(new THREE.Vector3(0, y, 0));
  const rig = mannequinRig(assetId);
  const elbow = (shoulder: THREE.Object3D) => groups(shoulder)[0]!;
  return {
    head: at(head!, rig.headR + 0.06 * rig.s),
    handL: at(elbow(shoulderL!), -rig.lowerArm),
    handR: at(elbow(shoulderR!), -rig.lowerArm),
    elbowL: at(elbow(shoulderL!), 0),
    footL: at(elbow(hipL!), -rig.lowerLeg),
    footR: at(elbow(hipR!), -rig.lowerLeg),
    kneeR: at(elbow(hipR!), 0),
  };
}

describe("the mannequin's skeleton", () => {
  // Until 2026-12-25 they leaned back.
  it.each(['stand', 'gesture', 'walk', 'jog', 'run', 'crouch', 'sit'] as const)('draws an older person who is told to %s stooping ahead, by as much as they leaned back', (gait) => {
    const back = (assetId: string) => {
      const built = buildAsset(assetId);
      built.animate!({ gait, phase: 0.25, speed: 0, distance: 0, time: 0 });
      return built.group.children[0]!.children[0]!.children.find((node) => (node as THREE.Group).isGroup)!.rotation.x;
    };
    expect(back('person.elderly')).toBeCloseTo(back('person.man') - 0.18);
  });

  it('draws an older person who lies down as flat as anyone, on their face, on their back and brought down in a fight', () => {
    for (const pose of [{ gait: 'lie' }, { gait: 'stand', overrides: { bodyPitch: Math.PI / 2 } }] as const) {
      const built = buildAsset('person.elderly');
      built.animate!({ phase: 0, speed: 0, distance: 0, time: 0, ...pose });
      expect(built.group.children[0]!.children[0]!.children.find((node) => (node as THREE.Group).isGroup)!.rotation.x).toBeCloseTo(0);
    }
  });

  it.each(PEOPLE)('%s has its hands, feet and head where the drawing code puts them', (assetId) => {
    const ours = bodyPoints(mannequinRig(assetId), POSE);
    const theirs = drawn(assetId, POSE);
    const pairs = [
      [ours.head, theirs.head],
      [ours.hand.L, theirs.handL],
      [ours.hand.R, theirs.handR],
      [ours.elbow.L, theirs.elbowL],
      [ours.foot.L, theirs.footL],
      [ours.foot.R, theirs.footR],
      [ours.knee.R, theirs.kneeR],
    ] as const;
    for (const [mine, drawnAt] of pairs) expect(lengthOf(sub(mine, drawnAt))).toBeLessThan(1e-6);
  });

  it('puts a hand, a foot, an elbow or a knee where it is asked to, whatever the body is doing', () => {
    const rig = mannequinRig('person.woman');
    const start: Joints = { bodyLift: -0.08, bodyPitch: -0.1, torsoX: -0.2, torsoY: 0.5, torsoZ: 0.1 };
    for (const place of [v3(0.2, 1.5, -0.8), v3(0.1, 1.1, -0.6), v3(0.35, 1.5, 0.1)]) {
      expect(lengthOf(sub(bodyPoints(rig, withHandAt(rig, start, 'R', place)).hand.R, place))).toBeLessThan(1e-6);
    }
    for (const place of [v3(-0.1, 0, -0.3), v3(-0.2, 0.8, -0.5), v3(-0.05, 0.9, 0.5)]) {
      expect(lengthOf(sub(bodyPoints(rig, withFootAt(rig, start, 'L', place)).foot.L, place))).toBeLessThan(1e-6);
    }
    const shoulder = bodyPoints(rig, start).shoulder.R;
    const reachable = v3(shoulder.x - 0.1, shoulder.y, shoulder.z - Math.sqrt(rig.upperArm ** 2 - 0.01));
    expect(lengthOf(sub(bodyPoints(rig, withJointToward(rig, start, 'elbow', 'R', reachable, 2)).elbow.R, reachable))).toBeLessThan(1e-6);
  });

  it('swings an arm and a leg to the front, and bends them the way a person does', () => {
    const rig = mannequinRig('person.man');
    const still = bodyPoints(rig, {});
    const front = bodyPoints(rig, { shoulderRX: 1, hipRX: 1, elbowL: -1, kneeL: 1, torsoX: -0.4 });
    // The body faces -z: what is in front of it is below zero.
    expect(front.hand.R.z).toBeLessThan(-0.3);
    expect(front.foot.R.z).toBeLessThan(-0.3);
    expect(front.foot.L.z).toBeGreaterThan(0.2);
    expect(front.head.z).toBeLessThan(still.head.z - 0.2);
  });

  it('knows nobody it was not given the lengths of', () => {
    expect(() => mannequinRig('person.giant')).toThrow(/no skeleton is known for "person\.giant"/u);
    expect(() => mannequinRig('vehicle.sedan')).toThrow(/no skeleton is known/u);
  });

  it('goes to the scene and back', () => {
    const stand = { x: 3, y: 0.4, z: -2, heading: 2.1, scale: 1.3 };
    const place = v3(0.2, 1.1, -0.6);
    expect(lengthOf(sub(toBody(stand, toScene(stand, place)), place))).toBeLessThan(1e-9);
  });
});
