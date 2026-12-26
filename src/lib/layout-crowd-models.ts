// How a crowd is drawn: one shape for every torso, one for every head, one for every limb and one for
// every foot, each drawn once for all of them. Imports three.js, so only the vendored viewport may
// import this (layout-studio-lazy-boundary.test.ts).
import * as THREE from 'three';

import type { Entity, V3 } from '@/vendor/blockout/engine/types';
import type { AnimInput, BuiltAsset } from '@/vendor/blockout/viewport/builders';

import { crowdBox, crowdDetail, crowdFigure, crowdOf, crowdPeople, FIGURE_M } from './layout-crowd';
import { tintSolids } from './layout-solid-models';

const [CLOTHES, SKIN, SEAT] = [0x8a8a92, 0xa2a2a9, 0x6a6a72];
/** Upper leg, lower leg, upper arm, lower arm: how thick each is. */
const THICK = { thigh: 0.145, shin: 0.105, upperArm: 0.095, forearm: 0.08 } as const;

const [ALONG, ACROSS, THROUGH, AT] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/**
 * What each person is made of. A few hundred are small in the picture, and simpler; two thousand are
 * simpler still, about as many triangles between them as six hundred, or no picture could be drawn of them.
 */
function figureShapes(people: number): { torso: THREE.BufferGeometry; head: THREE.BufferGeometry; limb: THREE.BufferGeometry } {
  const detail = crowdDetail(people);
  // A limb is three sides and no ends, narrow towards the hand, where the opening would be seen.
  if (detail === 'plainest') return { torso: new THREE.CylinderGeometry(0.5, 0.42, 1, 5), head: new THREE.SphereGeometry(0.5, 5, 3), limb: new THREE.CylinderGeometry(0.2, 0.55, 1, 3, 1, true) };
  const [round, caps] = detail === 'plain' ? [6, 1] : [10, 3];
  return {
    torso: new THREE.CapsuleGeometry(0.5, 0.6, caps + 1, round).scale(1, 1 / 1.6, 1),
    head: new THREE.SphereGeometry(0.5, round + 2, round),
    limb: new THREE.CapsuleGeometry(0.5, 1, caps, round).scale(1, 0.5, 1),
  };
}

/** A crowd, or null for whatever is not one. `scenePeople`: how many the crowds of its scene have between them. */
export function buildCrowd(assetId: string, params: Entity['params'], scenePeople = 0): BuiltAsset | null {
  const crowd = crowdOf({ assetId, params });
  if (!crowd) return null;
  const people = crowdPeople(crowd);
  const group = new THREE.Group();
  group.name = assetId;
  const { min, max } = crowdBox(crowd);
  const middle = new THREE.Vector3((min.x + max.x) / 2, 0.9, (min.z + max.z) / 2);
  const reach = Math.hypot(max.x - min.x, max.z - min.z) / 2 + 1.6;
  const drawn = (geometry: THREE.BufferGeometry, color: number, count: number): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshLambertMaterial({ color }), count);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.origColor = color;
    // Set by hand, and not to one moment's poses: it says what is off the screen and what a click can meet.
    mesh.boundingSphere = new THREE.Sphere(middle, reach);
    group.add(mesh);
    return mesh;
  };
  const { torso, head, limb } = figureShapes(Math.max(scenePeople, people.length));
  const torsos = drawn(torso, CLOTHES, people.length);
  const heads = drawn(head, SKIN, people.length);
  const limbs = drawn(limb, CLOTHES, people.length * 8);
  const feet = drawn(new THREE.BoxGeometry(1, 1, 1), SEAT, people.length * 2);
  const seats = drawn(new THREE.BoxGeometry(1, 1, 1), SEAT, people.length);

  const matrix = new THREE.Matrix4();
  const own = new THREE.Matrix4();
  /** From one joint to the next, `over` longer than they are apart, turned with whoever it belongs to. */
  const span = (mesh: THREE.InstancedMesh, index: number, from: V3, to: V3, wide: number, deep: number, over: number): void => {
    ALONG.set(to.x - from.x, to.y - from.y, to.z - from.z);
    const long = ALONG.length() || 1e-6;
    ALONG.divideScalar(long);
    ACROSS.set(1, 0, 0).addScaledVector(ALONG, -ALONG.x);
    if (ACROSS.lengthSq() < 1e-4) ACROSS.set(0, 0, 1);
    ACROSS.normalize();
    THROUGH.crossVectors(ACROSS, ALONG);
    AT.set((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    matrix.makeBasis(ACROSS.multiplyScalar(wide), ALONG.multiplyScalar(long + over), THROUGH.multiplyScalar(deep)).setPosition(AT);
    mesh.setMatrixAt(index, matrix.premultiply(own));
  };
  const block = (mesh: THREE.InstancedMesh, index: number, x: number, y: number, z: number, wide: number, tall: number, deep: number): void => {
    matrix.makeScale(wide, tall, deep).setPosition(x, y, z);
    mesh.setMatrixAt(index, matrix.premultiply(own));
  };

  let posed = '';
  const animate = (input: AnimInput): void => {
    // The view asks on every frame it draws. Where the moment is the same, so is everybody.
    const moment = [input.gait, input.phase, input.speed, input.distance, input.time, input.scale].join();
    if (moment === posed) return;
    posed = moment;
    seats.visible = false;
    people.forEach((person, i) => {
      const body = crowdFigure(person, crowd.doing, input);
      own.makeRotationY(body.turn).scale(AT.setScalar(person.tall)).setPosition(person.x, 0, person.z);
      span(torsos, i, body.hips, body.neck, 0.4, 0.25, 0.17);
      span(heads, i, body.neck, { x: body.head.x * 2 - body.neck.x, y: body.head.y * 2 - body.neck.y, z: body.head.z * 2 - body.neck.z }, 0.19, 0.22, -0.13);
      body.legs.forEach(([hip, knee, ankle], side) => {
        span(limbs, i * 8 + side * 4, hip, knee, THICK.thigh, THICK.thigh, THICK.thigh * 0.8);
        span(limbs, i * 8 + side * 4 + 1, knee, ankle, THICK.shin, THICK.shin, THICK.shin * 0.8);
        // A foot is flat on the ground, and points where the shin leaves room for it.
        block(feet, i * 2 + side, ankle.x, ankle.y - 0.035, ankle.z - 0.06, 0.09, 0.07, 0.25);
      });
      body.arms.forEach(([shoulder, elbow, hand], side) => {
        span(limbs, i * 8 + side * 4 + 2, shoulder, elbow, THICK.upperArm, THICK.upperArm, THICK.upperArm * 0.8);
        span(limbs, i * 8 + side * 4 + 3, elbow, hand, THICK.forearm, THICK.forearm, THICK.forearm * 0.8);
      });
      block(seats, i, 0, 0.21, 0.14, 0.42 * body.seated + 1e-6, 0.42 * body.seated + 1e-6, 0.42 * body.seated + 1e-6);
      if (body.seated > 0) seats.visible = true;
    });
    for (const mesh of [torsos, heads, limbs, feet, seats]) {
      mesh.instanceMatrix.needsUpdate = true;
      // Worked out again by whoever asks for it: the one before was of the poses before.
      mesh.boundingBox = null;
    }
  };
  animate({ gait: 'stand', phase: 0, speed: 0, distance: 0, time: 0 });
  return { group, height: FIGURE_M, animate, setTint: tintSolids(group) };
}
