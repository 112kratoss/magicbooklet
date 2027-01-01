import * as THREE from 'three';

import { buildAsset, type AnimInput } from '@/vendor/blockout/viewport/builders';

/**
 * Where the parts of a person are once the studio's own drawing code has posed them: metres, `up`
 * from the ground, `ahead` in front of where they stand and `right` to their right. Read from the
 * very groups that are drawn, so a test that uses it holds the picture and not a second skeleton.
 */
export interface Spot {
  ahead: number;
  right: number;
  up: number;
}

type Pair = { L: Spot; R: Spot };

export interface DrawnBody {
  hips: Spot;
  chest: Spot;
  head: Spot;
  /** A point in front of the face, which a turn of the head moves. */
  nose: Spot;
  shoulder: Pair;
  elbow: Pair;
  hand: Pair;
  knee: Pair;
  foot: Pair;
  /** How far each hinge is bent, degrees, in its own limb: above 0 the forearm or the shin goes ahead. */
  elbowBend: { L: number; R: number };
  kneeBend: { L: number; R: number };
}

const groups = (node: THREE.Object3D): THREE.Object3D[] => node.children.filter((child) => (child as THREE.Group).isGroup);

/** One person, built once and posed as often as asked. */
export function drawnPerson(assetId: string): (input: Partial<AnimInput>) => DrawnBody {
  const built = buildAsset(assetId);
  // builders.ts, `buildPerson`: the root, the pelvis, then the torso and two legs; on the torso the
  // head and two arms; on an arm or a leg one group, its elbow or its knee.
  const pelvis = groups(groups(built.group)[0]!)[0]!;
  const [torso, hipL, hipR] = groups(pelvis) as [THREE.Object3D, THREE.Object3D, THREE.Object3D];
  const [head, shoulderL, shoulderR] = groups(torso) as [THREE.Object3D, THREE.Object3D, THREE.Object3D];
  const bend = (limb: THREE.Object3D) => groups(limb)[0]!;
  const spot = (node: THREE.Object3D, up: number, front = 0): Spot => {
    const at = node.localToWorld(new THREE.Vector3(0, up, -front));
    // The body faces -z, and its right is +x.
    return { ahead: 0 - at.z, right: at.x, up: at.y };
  };
  const degrees = (hinge: THREE.Object3D) => (hinge.rotation.x * 180) / Math.PI;
  // A forearm is 0.96 of its upper arm, a shin 0.92 of its thigh.
  const forearm = bend(shoulderL).position.y * 0.96;
  const shin = bend(hipL).position.y * 0.92;
  const torsoLen = head.position.y;

  return (input) => {
    built.animate!({ gait: 'stand', phase: 0, speed: 0, distance: 0, time: 0, ...input });
    built.group.updateMatrixWorld(true);
    return {
      hips: spot(pelvis, 0),
      chest: spot(torso, torsoLen * 0.7),
      head: spot(head, 0.15),
      nose: spot(head, 0.15, 0.12),
      shoulder: { L: spot(shoulderL, 0), R: spot(shoulderR, 0) },
      elbow: { L: spot(bend(shoulderL), 0), R: spot(bend(shoulderR), 0) },
      hand: { L: spot(bend(shoulderL), forearm), R: spot(bend(shoulderR), forearm) },
      knee: { L: spot(bend(hipL), 0), R: spot(bend(hipR), 0) },
      foot: { L: spot(bend(hipL), shin), R: spot(bend(hipR), shin) },
      elbowBend: { L: degrees(bend(shoulderL)), R: degrees(bend(shoulderR)) },
      kneeBend: { L: degrees(bend(hipL)), R: degrees(bend(hipR)) },
    };
  };
}
