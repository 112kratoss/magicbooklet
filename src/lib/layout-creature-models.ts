// How Magic Booklet's animals and creatures are drawn, from the joints layout-creatures.ts works out.
// Imports three.js, so only the vendored viewport may import this (layout-studio-lazy-boundary.test.ts).
import * as THREE from 'three';

import type { V3 } from '@/vendor/blockout/engine/types';
import type { AnimInput, BuiltAsset } from '@/vendor/blockout/viewport/builders';

import { GIANT, giantPose, LAYOUT_GIANT_ID, LAYOUT_QUADRUPEDS, quadrupedPose, type CreatureFrameName, type CreatureMoment, type CreaturePart, type CreaturePose } from './layout-creatures';
import { tintSolids } from './layout-solid-models';

const GREY = 0x8a8a92;
const UP = new THREE.Vector3(0, 1, 0);

const shaded = (shade = 0): number => {
  const color = new THREE.Color(GREY);
  return color.offsetHSL(0, 0, shade * 0.5).getHex();
};

function mesh(geometry: THREE.BufferGeometry, shade?: number): THREE.Mesh {
  const color = shaded(shade);
  const made = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color }));
  made.castShadow = true;
  made.receiveShadow = true;
  made.userData.origColor = color;
  return made;
}

function partMesh({ shape, at, size, turn, shade }: Omit<CreaturePart, 'frame'>): THREE.Mesh {
  const geometry =
    shape === 'ball'
      ? new THREE.SphereGeometry(0.5, 24, 16)
      : shape === 'cone'
        ? new THREE.ConeGeometry(0.5, 1, 14)
        : shape === 'muzzle'
          ? // Narrower to the front.
            new THREE.CylinderGeometry(0.5, 0.36, 1, 16).rotateX(Math.PI / 2)
          : new THREE.BoxGeometry(1, 1, 1);
  const made = mesh(geometry.scale(...size), shade);
  made.position.set(...at);
  if (turn) made.rotation.set(turn[0], turn[1], turn[2], 'YXZ');
  return made;
}

/** One bone: a tapered limb with a round joint at its top, as long as its two joints are apart. */
class Bone {
  readonly mesh: THREE.Mesh;
  constructor(parent: THREE.Group, length: number, from: number, to: number, shade = 0, ends = true) {
    const body = new THREE.CylinderGeometry(from, to, length, 14, 1, true).translate(0, -length / 2, 0);
    this.mesh = mesh(body, shade);
    this.mesh.add(mesh(new THREE.SphereGeometry(from, 14, 10), shade));
    if (ends) {
      const end = mesh(new THREE.SphereGeometry(to, 14, 10), shade);
      end.position.y = -length;
      this.mesh.add(end);
    }
    parent.add(this.mesh);
  }
  private static readonly way = new THREE.Vector3();
  place(from: V3, to: V3): void {
    this.mesh.position.set(from.x, from.y, from.z);
    Bone.way.set(from.x - to.x, from.y - to.y, from.z - to.z).normalize();
    this.mesh.quaternion.setFromUnitVectors(UP, Bone.way);
  }
}

const apart = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

interface ChainLook {
  radii: (index: number, count: number) => number;
  shade?: number;
}

/** A wing's skin: a fan of flat panels between its fingers, seen from both sides. */
class Membrane {
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positions: THREE.Float32BufferAttribute;
  // Of root, elbow, wrist, three finger tips and the place on the body it comes back to.
  private static readonly FACES = [
    [0, 1, 6],
    [1, 2, 6],
    [2, 5, 6],
    [2, 4, 5],
    [2, 3, 4],
  ] as const;
  constructor(parent: THREE.Group) {
    this.positions = new THREE.Float32BufferAttribute(new Float32Array(Membrane.FACES.length * 2 * 9), 3);
    this.geometry.setAttribute('position', this.positions);
    const skin = mesh(this.geometry, -0.12);
    // It moves by its vertices, which three.js would not look at again to know if it is in view.
    skin.frustumCulled = false;
    parent.add(skin);
  }
  place(points: V3[]): void {
    let i = 0;
    const put = ({ x, y, z }: V3) => this.positions.setXYZ(i++, x, y, z);
    for (const [a, b, c] of Membrane.FACES) {
      for (const index of [a, b, c, a, c, b]) put(points[index]!);
    }
    this.positions.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingBox();
    this.geometry.computeBoundingSphere();
  }
}

function build(assetId: string, pose: (moment: CreatureMoment) => CreaturePose, parts: readonly CreaturePart[], looks: Record<string, ChainLook>, feet: Record<string, { size: readonly [number, number, number]; toe: number }>, height: number): BuiltAsset {
  const group = new THREE.Group();
  group.name = assetId;
  // All of it lies down as one: the group itself is the studio's to move.
  const body = new THREE.Group();
  group.add(body);
  const frames = Object.fromEntries(
    (['chest', 'belly', 'pelvis', 'head'] as const).map((name) => {
      const frame = new THREE.Group();
      frame.rotation.order = 'YXZ';
      body.add(frame);
      return [name, frame];
    }),
  ) as Record<CreatureFrameName, THREE.Group>;
  for (const part of parts) frames[part.frame].add(partMesh(part));

  const rest = pose({ gait: 'stand', distance: 0, speed: 0, time: 0 });
  const bones: Record<string, Bone[]> = {};
  const soles: Record<string, THREE.Mesh> = {};
  const skins: Record<string, Membrane> = {};
  for (const [name, points] of Object.entries(rest.chains)) {
    if (name.startsWith('wing')) {
      // An arm of two bones, three fingers from its wrist, and the skin.
      bones[name] = [[0, 1, 0.24, 0.17], [1, 2, 0.17, 0.12], [2, 3, 0.1, 0.03], [2, 4, 0.08, 0.03], [2, 5, 0.08, 0.03]].map(([a, b, r0, r1]) => new Bone(body, apart(points[a!]!, points[b!]!), r0!, r1!));
      skins[name] = new Membrane(body);
      continue;
    }
    const { radii, shade } = looks[name]!;
    const count = points.length - 1;
    const foot = feet[name];
    // A limb with a foot ends in it, not in a joint that would stand out under the ground.
    bones[name] = points.slice(1).map((point, index) => new Bone(body, apart(points[index]!, point), radii(index, count), radii(index + 1, count), shade, !foot || index < count - 1));
    if (foot) {
      const sole = mesh(new THREE.SphereGeometry(0.5, 16, 10).scale(foot.size[0], foot.size[1] * 1.25, foot.size[2]), -0.08);
      sole.geometry.translate(0, 0, -foot.toe);
      body.add(sole);
      soles[name] = sole;
    }
  }

  const animate = ({ gait, distance, speed, time, above, scale }: Pick<AnimInput, 'gait' | 'distance' | 'speed' | 'time' | 'above' | 'scale'>): void => {
    const now = pose({ gait, distance, speed, time, above, scale });
    body.rotation.z = now.roll;
    body.position.set(now.aside, now.lift, 0);
    for (const name of ['chest', 'belly', 'pelvis', 'head'] as const) {
      const { at, pitch, yaw } = now.frames[name];
      frames[name].position.set(at.x, at.y, at.z);
      frames[name].rotation.set(pitch, yaw, 0, 'YXZ');
    }
    for (const [name, points] of Object.entries(now.chains)) {
      if (skins[name]) {
        ([[0, 1], [1, 2], [2, 3], [2, 4], [2, 5]] as const).forEach(([a, b], index) => bones[name]![index]!.place(points[a]!, points[b]!));
        skins[name].place(points);
        continue;
      }
      bones[name]!.forEach((bone, index) => bone.place(points[index]!, points[index + 1]!));
      const end = points.at(-1)!;
      soles[name]?.position.set(end.x, end.y, end.z);
    }
  };
  animate({ gait: 'stand', distance: 0, speed: 0, time: 0 });
  return { group, height, animate, setTint: tintSolids(group) };
}

const along = (radii: readonly number[]) => (index: number, count: number): number => {
  const at = (index / count) * (radii.length - 1);
  const low = Math.min(radii.length - 2, Math.floor(at));
  return radii[low]! + (radii[low + 1]! - radii[low]!) * (at - low);
};

const GIANT_PARTS: readonly CreaturePart[] = [
  { shape: 'ball', frame: 'pelvis', at: [0, 2.85, 0], size: [1.95, 1.3, 1.3] },
  { shape: 'ball', frame: 'chest', at: [0, 3.55, -0.05], size: [2.15, 1.9, 1.5] },
  { shape: 'ball', frame: 'chest', at: [0, 4.5, -0.05], size: [2.85, 1.7, 1.65] },
  { shape: 'ball', frame: 'chest', at: [0, 5.1, 0.05], size: [2.0, 0.8, 1.0] },
  { shape: 'ball', frame: 'head', at: [0, 0.05, 0], size: [0.82, 1.0, 0.9] },
  { shape: 'box', frame: 'head', at: [0, -0.24, -0.26], size: [0.6, 0.36, 0.42], shade: -0.06 },
  { shape: 'box', frame: 'head', at: [0, 0.16, -0.4], size: [0.66, 0.12, 0.16], shade: -0.1 },
];

/** A creature of ours, or null for whatever is not one. */
export function buildCreature(assetId: string, height: number): BuiltAsset | null {
  if (assetId === LAYOUT_GIANT_ID) {
    const { leg, arm } = GIANT;
    const looks: Record<string, ChainLook> = {};
    const feet: Record<string, { size: readonly [number, number, number]; toe: number }> = {};
    for (const side of ['L', 'R']) {
      looks[`leg${side}`] = { radii: along(leg.radii) };
      looks[`arm${side}`] = { radii: along(arm.radii) };
      feet[`leg${side}`] = { size: leg.foot, toe: 0.25 };
      feet[`arm${side}`] = { size: arm.hand, toe: 0 };
    }
    return build(assetId, giantPose, GIANT_PARTS, looks, feet, height);
  }
  const spec = Object.hasOwn(LAYOUT_QUADRUPEDS, assetId) ? LAYOUT_QUADRUPEDS[assetId]! : null;
  if (!spec) return null;
  const looks: Record<string, ChainLook> = {
    neck: { radii: along(spec.neck.radii) },
    tail: { radii: along(spec.tail.radii) },
    ...(spec.trunk ? { trunk: { radii: along(spec.trunk.radii) } } : {}),
  };
  const feet: Record<string, { size: readonly [number, number, number]; toe: number }> = {};
  for (const [name, leg] of [['foreL', spec.fore], ['foreR', spec.fore], ['hindL', spec.hind], ['hindR', spec.hind]] as const) {
    looks[name] = { radii: (index) => leg.radii[index]! };
    feet[name] = { size: leg.foot, toe: leg.foot[2] * 0.22 };
  }
  return build(assetId, (moment) => quadrupedPose(spec, moment), spec.parts, looks, feet, height);
}
