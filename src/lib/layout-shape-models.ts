// How a shape with a size by axis is drawn. Imports three.js, so only the vendored viewport may
// import this (layout-studio-lazy-boundary.test.ts). How large each is, without three.js, is
// layout-entity-size.ts, and a test holds the two to each other.
import * as THREE from 'three';

import { FLAT_OWN_COLOUR_KEY } from '@/lib/layout-view-looks';
import type { Entity } from '@/vendor/blockout/engine/types';
import type { BuiltAsset } from '@/vendor/blockout/viewport/builders';

import { LAYOUT_SHAPES, partSolid, storedSize, type LayoutSolidShape } from './layout-entity-size';
import { tintSolids } from './layout-solid-models';

const GREY = 0x8a8a92;
/** Round things are smooth enough to stand 30 m tall in front of a lens. */
const ROUND = 48;
/**
 * A thing made of more parts than this has them half as finely rounded: each is a small piece of it,
 * and forty such things of twenty-four rings were three million triangles to draw.
 */
const FINE_PARTS = 8;

type V3 = { x: number; y: number; z: number };

/** A wedge 1 m each way about its middle: level below, upright at -z, sloping down to +z. */
function wedgeGeometry(): THREE.BufferGeometry {
  const h = 0.5;
  const [a, b, c, d, e, f] = [
    [-h, -h, h],
    [h, -h, h],
    [-h, -h, -h],
    [h, -h, -h],
    [-h, h, -h],
    [h, h, -h],
  ];
  const faces = [a, d, b, a, c, d, c, f, d, c, e, f, a, f, e, a, b, f, a, e, c, b, d, f];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(faces.flat(), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** A standing hoop: `size.x` across, `size.y` tall, `size.z` thick, its band never wider than a sixth of it. */
function ringGeometry(size: V3, round: number): THREE.BufferGeometry {
  const band = Math.min(size.z, size.x / 3, size.y / 3) / 2;
  const [a, b] = [size.x / 2 - band, size.y / 2 - band];
  const [around, across] = [round * 2, Math.round(round / 3)];
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= around; i++) {
    const u = (i / around) * Math.PI * 2;
    const [cos, sin] = [Math.cos(u), Math.sin(u)];
    const length = Math.hypot(b * cos, a * sin);
    const [nx, ny] = [(b * cos) / length, (a * sin) / length];
    for (let j = 0; j <= across; j++) {
      const v = (j / across) * Math.PI * 2;
      const out = band * Math.cos(v);
      positions.push(a * cos + nx * out, b * sin + ny * out, (size.z / 2) * Math.sin(v));
      if (i === around || j === across) continue;
      const here = i * (across + 1) + j;
      const next = here + across + 1;
      index.push(here, next, here + 1, next, next + 1, here + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** A solid of this shape and size about its own middle. Its geometry has the size, so nothing is stretched. */
export function solidGeometry(shape: LayoutSolidShape, size: V3, round: number = ROUND): THREE.BufferGeometry {
  switch (shape) {
    case 'box':
      return new THREE.BoxGeometry(size.x, size.y, size.z);
    case 'sphere':
      return new THREE.SphereGeometry(0.5, round, round / 2).scale(size.x, size.y, size.z);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, round).scale(size.x, size.y, size.z);
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, round).scale(size.x, size.y, size.z);
    case 'wedge':
      return wedgeGeometry().scale(size.x, size.y, size.z);
    case 'ring':
      return ringGeometry(size, round);
    case 'capsule': {
      const radius = Math.min(size.x, size.z, size.y) / 2;
      const length = Math.max(size.y - radius * 2, 1e-4);
      return new THREE.CapsuleGeometry(radius, length, round / 4, round).scale(size.x / (radius * 2), size.y / (length + radius * 2), size.z / (radius * 2));
    }
  }
}

export function solidMesh(shape: LayoutSolidShape, size: V3, color = GREY, round: number = ROUND): THREE.Mesh {
  const mesh = new THREE.Mesh(solidGeometry(shape, size, round), new THREE.MeshLambertMaterial({ color }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.origColor = color;
  return mesh;
}

/** The most and least a step rises, and the most steps drawn. */
const STEP = { rise: 0.18, least: 2, most: 120 } as const;

/** Stairs that climb toward -z: solid steps, each about as tall as a real one. */
function stairs(size: V3): THREE.Mesh {
  const steps = Math.min(STEP.most, Math.max(STEP.least, Math.round(size.y / STEP.rise)));
  const [rise, run] = [size.y / steps, size.z / steps];
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0x86868e }), steps);
  const matrix = new THREE.Matrix4();
  for (let step = 0; step < steps; step++) {
    const height = rise * (step + 1);
    matrix.makeScale(size.x, height, run).setPosition(0, height / 2, size.z * 0.2 - run * (step + 0.5));
    mesh.setMatrixAt(step, matrix);
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.origColor = 0x86868e;
  return mesh;
}

/** A built thing, part by part. */
function buildParts(parts: NonNullable<Entity['parts']>, height: number): BuiltAsset {
  const group = new THREE.Group();
  group.name = 'prim.object';
  const round = parts.length > FINE_PARTS ? ROUND / 2 : ROUND;
  for (const part of parts) {
    const { shape, centre, size, turn, color } = partSolid(part);
    const mesh = solidMesh(shape, size, color ? new THREE.Color(color).getHex() : undefined, round);
    if (color) mesh.userData[FLAT_OWN_COLOUR_KEY] = color;
    mesh.position.set(centre.x, centre.y, centre.z);
    mesh.rotation.set(turn.x, turn.y, turn.z, 'YXZ');
    group.add(mesh);
  }
  return { group, height, setTint: tintSolids(group) };
}

/** A shape at its size, or null where the viewport's own code draws it: one with no size of its own. */
export function buildLayoutShape(assetId: string, params: Entity['params'], parts?: Entity['parts']): BuiltAsset | null {
  const shape = LAYOUT_SHAPES[assetId];
  const given = storedSize(params);
  if (parts) return buildParts(parts, given?.y ?? 1);
  if (!shape || (!given && LAYOUT_UPSTREAM_SHAPES.has(assetId))) return null;
  const size = given ?? shape.natural;
  const group = new THREE.Group();
  group.name = assetId;
  if (assetId === 'prim.stairs') group.add(stairs(size));
  else {
    const mesh = solidMesh(shape.solid, size);
    mesh.position.set(0, size.y / 2, shape.middleZ * size.z);
    group.add(mesh);
  }
  return { group, height: size.y, setTint: tintSolids(group) };
}

const LAYOUT_UPSTREAM_SHAPES: ReadonlySet<string> = new Set(['prim.cube', 'prim.cylinder', 'prim.ramp', 'prim.wall', 'prim.stairs']);
