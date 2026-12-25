// Many boxes as one mesh: a net, a row of railings, everything in a room that is one colour. Imports
// three.js, so only the vendored viewport's side may import this (layout-studio-lazy-boundary.test.ts).
import * as THREE from 'three';

import type { V3 } from '@/vendor/blockout/engine/types';

export interface Strip {
  /** Its middle, and its size along its own axes, metres. */
  at: readonly [x: number, y: number, z: number];
  size: readonly [x: number, y: number, z: number];
  /** Turned about each axis, radians. */
  turn?: readonly [x: number, y: number, z: number];
}

/** The boxes as one mesh of one colour, with the shadows a box of the engine's has. */
export function strips(boxes: readonly Strip[], color: number, casts = true): THREE.Mesh {
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const [corners, normals, order] = [unit.getAttribute('position'), unit.getAttribute('normal'), unit.getIndex()!];
  const [positions, facings, index] = [new Float32Array(boxes.length * corners.count * 3), new Float32Array(boxes.length * corners.count * 3), new Uint32Array(boxes.length * order.count)];
  const [matrix, rotation, corner, facing] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3()];
  boxes.forEach(({ at, size, turn = [0, 0, 0] }, box) => {
    rotation.setFromEuler(new THREE.Euler(...turn));
    matrix.compose(new THREE.Vector3(...at), rotation, new THREE.Vector3(...size));
    for (let i = 0; i < corners.count; i++) {
      const to = (box * corners.count + i) * 3;
      corner.fromBufferAttribute(corners, i).applyMatrix4(matrix).toArray(positions, to);
      facing.fromBufferAttribute(normals, i).applyQuaternion(rotation).toArray(facings, to);
    }
    for (let i = 0; i < order.count; i++) index[box * order.count + i] = box * corners.count + order.getX(i);
  });
  unit.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(facings, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color }));
  mesh.castShadow = casts;
  mesh.receiveShadow = casts;
  mesh.userData.origColor = color;
  return mesh;
}

/** A thin strand from one place to another. */
function strand(from: V3, to: V3, thick: number): Strip {
  const way = new THREE.Vector3(to.x - from.x, to.y - from.y, to.z - from.z);
  const { x, y, z } = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.clone().normalize()));
  return { at: [(from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2], size: [thick, way.length(), thick], turn: [x, y, z] };
}

const [STRAND_M, CELL_M] = [0.018, 0.24];

/** What the mesh of a net is called: it gives way, so it is no part of what the goal is solid with (layout-asset-solids.ts). */
export const NET_NAME = 'net';

/** A goal's net, seen through as a net is: from the bar down to the ground behind, and its two sides. */
export function goalNet(width: number, height: number, depth: number, color: number): THREE.Mesh {
  const all: Strip[] = [];
  const slope = Math.hypot(height, depth);
  const [across, down] = [Math.round(width / CELL_M), Math.round(slope / CELL_M)];
  for (let i = 0; i <= across; i++) {
    const x = -width / 2 + (width * i) / across;
    all.push(strand({ x, y: height, z: 0 }, { x, y: STRAND_M, z: depth }, STRAND_M));
  }
  for (let i = 1; i <= down; i++) {
    const [y, z] = [Math.max(STRAND_M, height * (1 - i / down)), (depth * i) / down];
    all.push(strand({ x: -width / 2, y, z }, { x: width / 2, y, z }, STRAND_M));
    for (const x of [-width / 2, width / 2]) {
      if (i < down) all.push(strand({ x, y, z }, { x, y: 0, z }, STRAND_M));
      if (y > 0.05) all.push(strand({ x, y, z: 0 }, { x, y, z }, STRAND_M));
    }
  }
  const net = strips(all, color);
  net.name = NET_NAME;
  return net;
}

/** An iron fence along z: two rails and a bar every quarter of a metre. */
export function ironFence(length: number, height: number, color: number): THREE.Mesh {
  const bars = Math.round(length / 0.25);
  return strips(
    [
      ...[0.12, height - 0.12].map((y): Strip => ({ at: [0, y, 0], size: [0.05, 0.05, length] })),
      ...Array.from({ length: bars + 1 }, (_, i): Strip => ({ at: [0, height / 2, -length / 2 + (length * i) / bars], size: [0.03, height, 0.03] })),
    ],
    color,
  );
}
