// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { FACE_CHANNELS, FACE_EXPRESSIONS, facePoseAt } from '@/lib/layout-face';
import { beforeHeadsAreDrawn, buildFaceHead } from '@/lib/layout-face-head';
import { applyFlatLook, BEFORE_DRAWN_KEY, FLAT_ACCENT_KEY, type BeforeDrawn } from '@/lib/layout-view-looks';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// The sculpted head is drawn by code, so its shape can be held here without a browser: that it is
// a pure function of the pose and the time (an export depends on that), and that each channel
// moves the part of the face it names. How it looks is checked by eye, not here.

/** The other people: meshes, points, and the box they stand in, metres. */
const OTHERS = {
  man: [14, 1127, -0.242, -0.004, -0.17, 0.242, 1.92, 0.17],
  woman: [14, 1127, -0.224, -0.003, -0.158, 0.224, 1.78, 0.158],
  child: [14, 1127, -0.163, -0.002, -0.115, 0.163, 1.294, 0.115],
  elderly: [14, 1127, -0.228, -0.003, -0.26, 0.228, 1.798, 0.14],
};
const build = () => buildFaceHead({ height: 0.22, chinY: 0.057, shoulderWidth: 0.4 });
const surfaceOf = (head: THREE.Group) => head.children.find((child) => (child as THREE.Mesh).isMesh) as THREE.Mesh;
const points = (head: THREE.Group) => Array.from(surfaceOf(head).geometry.getAttribute('position').array as Float32Array);
const lowest = (list: number[]) => Math.min(...list.filter((_, index) => index % 3 === 1));

describe('the sculpted head', () => {
  it('is a closed head of the height asked for, facing -Z, with no stray number in it', () => {
    const { head, yoke } = build();
    const all = points(head);
    expect(all.every(Number.isFinite)).toBe(true);
    const ys = all.filter((_, index) => index % 3 === 1);
    const zs = all.filter((_, index) => index % 3 === 2);
    const xs = all.filter((_, index) => index % 3 === 0);
    expect(Math.max(...ys)).toBeCloseTo(0.057 + 0.22, 6);
    expect(Math.min(...ys)).toBeCloseTo(0.057 - 0.36 * 0.22, 6);
    // The nose is the point furthest forward, and the head is as wide to the left as to the right.
    expect(-Math.min(...zs)).toBeGreaterThan(Math.max(...zs));
    expect(Math.max(...xs) + Math.min(...xs)).toBeCloseTo(0, 6);
    expect((yoke.geometry.getAttribute('position').array as Float32Array).every(Number.isFinite)).toBe(true);
  });

  it('has its surface facing out, so the light that falls on a face lights it', () => {
    const geometry = surfaceOf(build().head).geometry;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    let out = 0;
    let looked = 0;
    for (let index = 0; index < position.count; index += 1) {
      const from = new THREE.Vector3(position.getX(index), 0, position.getZ(index));
      if (from.length() < 0.02) continue;
      looked += 1;
      if (from.dot(new THREE.Vector3().fromBufferAttribute(normal, index)) > 0) out += 1;
    }
    expect(looked).toBeGreaterThan(2000);
    expect(out / looked).toBeGreaterThan(0.95);
  });

  it('draws the same points for the same pose and time, whatever was drawn before', () => {
    const a = build();
    const b = build();
    const pose = facePoseAt({ faceSmile: 0.7, faceJaw: 0.4, faceBrowUp: 0.5 });
    a.setPose(pose, 1.25);
    b.setPose(facePoseAt({ faceFrown: 1, faceTongue: 1, faceJaw: 1 }), 9);
    b.setPose(undefined, 3);
    b.setPose(pose, 1.25);
    expect(points(b.head)).toEqual(points(a.head));
  });

  it('returns to rest when the pose is taken away', () => {
    const head = build();
    const rest = points(head.head);
    head.setPose(facePoseAt({ faceJaw: 1, faceSmile: 1 }), 0.5);
    expect(points(head.head)).not.toEqual(rest);
    head.setPose(undefined, 0.5);
    expect(points(head.head)).toEqual(rest);
  });

  it('moves the part of the face a channel names', () => {
    const rest = points(build().head);
    const moved = (pose: Parameters<typeof facePoseAt>[0]) => {
      const head = build();
      head.setPose(facePoseAt(pose), 1.85);
      return points(head.head);
    };
    // An open jaw drops the chin; the crown stays.
    const open = moved({ faceJaw: 1 });
    expect(lowest(open.slice(5 * 72 * 3))).toBeLessThan(lowest(rest.slice(5 * 72 * 3)) - 0.01);
    expect(Math.max(...open.filter((_, index) => index % 3 === 1))).toBeCloseTo(0.277, 6);
    // Every channel that shapes the surface moves some point, and none moves a point to nowhere.
    for (const channel of FACE_CHANNELS) {
      const posed = moved({ [channel]: 1 });
      expect(posed.every(Number.isFinite), channel).toBe(true);
    }
    for (const channel of ['faceSmile', 'faceFrown', 'facePout', 'faceTeeth', 'faceSnarl', 'faceBrowUp', 'faceBrowDown'] as const) {
      expect(moved({ [channel]: 1 }), channel).not.toEqual(rest);
    }
    // A smile lifts the corners of the mouth: the surface gains height on average.
    const smile = moved({ faceSmile: 1 });
    const lift = smile.reduce((sum, value, index) => (index % 3 === 1 ? sum + value - rest[index] : sum), 0);
    expect(lift).toBeGreaterThan(0);
  });

  it('has brows and lips that move with the skin, so an export says a smile from a frown', () => {
    const face = build();
    const [brows, lips] = face.head.children.filter((child) => child.userData[FLAT_ACCENT_KEY] === 'shade') as THREE.Mesh[];
    const surface = surfaceOf(face.head).geometry;
    // Where a part's faces are now: the points they use, of the points the whole head has.
    const spots = (part: THREE.Mesh) => {
      const position = part.geometry.getAttribute('position');
      return [...new Set(Array.from(part.geometry.getIndex()!.array))].map((index) => new THREE.Vector3().fromBufferAttribute(position, index));
    };
    const height = (list: THREE.Vector3[]) => list.reduce((sum, spot) => sum + spot.y, 0) / list.length;
    /** How far the corners of the lips stand above their middle. */
    const curl = () => {
      const list = spots(lips);
      const wide = Math.max(...list.map((spot) => Math.abs(spot.x)));
      return height(list.filter((spot) => Math.abs(spot.x) > wide * 0.85)) - height(list.filter((spot) => Math.abs(spot.x) < wide * 0.3));
    };

    expect(brows.geometry.getAttribute('position')).toBe(surface.getAttribute('position'));
    expect(lips.geometry.getAttribute('position')).toBe(surface.getAttribute('position'));
    expect(height(spots(brows))).toBeGreaterThan(height(spots(lips)) + 0.05);

    const flat = curl();
    const level = height(spots(brows));
    face.setPose({ faceSmile: 1, faceBrowUp: 1 }, 0);
    expect(curl()).toBeGreaterThan(flat + 0.003);
    expect(height(spots(brows))).toBeGreaterThan(level + 0.003);
    face.setPose({ faceFrown: 1 }, 0);
    expect(curl()).toBeLessThan(flat - 0.003);
  });

  /** Looking straight at a posed face from ahead, up a line of it: at how many of two hundred places the first thing met is one of `parts`. */
  const met = (pose: Parameters<typeof facePoseAt>[0], line: (head: THREE.Group) => { x: number; from: number; to: number; parts: THREE.Object3D[] }): number => {
    const { head, setPose } = build();
    setPose(facePoseAt(pose), 0);
    head.updateMatrixWorld(true);
    const { x, from, to, parts } = line(head);
    return Array.from({ length: 200 }, (_, index) => {
      const ray = new THREE.Raycaster(new THREE.Vector3(x, from + ((to - from) * index) / 199, -1), new THREE.Vector3(0, 0, 1));
      return ray.intersectObjects(head.children, true).find(({ object }) => (object as THREE.Mesh).isMesh)?.object;
    }).filter((object) => object && parts.includes(object)).length;
  };
  const openEye = (pose: Parameters<typeof facePoseAt>[0]) =>
    met(pose, (head) => {
      const eye = head.children.find((child) => child instanceof THREE.Group && child.children.length === 4)!;
      const radius = 0.066 * 0.22;
      return { x: eye.position.x, from: eye.position.y - radius, to: eye.position.y + radius, parts: eye.children.slice(0, 2) };
    });
  const tongueOut = (pose: Parameters<typeof facePoseAt>[0]) =>
    met(pose, (head) => {
      const parts: THREE.Object3D[] = [];
      head.traverse((object) => { if (((object as THREE.Mesh).material as THREE.MeshLambertMaterial | undefined)?.color?.getHex() === 0x8f7a80) parts.push(object); });
      expect(parts).toHaveLength(1);
      return { x: 0, from: 0.05, to: 0.14, parts };
    });

  it('shuts, narrows and widens its eyes', () => {
    const open = openEye({});
    expect(open).toBeGreaterThan(50);
    // Shut it is all lid: not a speck of the iris shows through.
    expect(openEye({ faceBlink: 1 })).toBe(0);
    expect(openEye({ faceSquint: 1 })).toBeLessThan(open * 0.5);
    expect(openEye({ faceEyeWide: 1 })).toBeGreaterThan(open * 1.1);
    for (const { id, pose } of FACE_EXPRESSIONS) {
      if (id === 'eyes-closed') expect(openEye(pose), id).toBe(0);
      else expect(openEye(pose), id).toBeGreaterThan(20);
    }
  });

  it('puts its tongue out over the lip, and only then', () => {
    expect(tongueOut({ faceTongue: 1, faceJaw: 0.6 })).toBeGreaterThan(40);
    expect(tongueOut({})).toBe(0);
    expect(tongueOut({ faceJaw: 0.6 })).toBe(0);
    // Wide open, it is seen lying in the mouth.
    expect(tongueOut({ faceJaw: 1 })).toBeLessThan(25);
  });

  it('blinks by itself, each person at a time of their own, and never as a shot opens', () => {
    const shutAt = (who: string) => {
      const { head, setPose } = build();
      const eye = head.children.find((child) => child instanceof THREE.Group && child.children.length === 4)!;
      const upper = eye.children[2]!;
      return Array.from({ length: 24 * 8 }, (_, frame) => {
        setPose(undefined, frame / 24, who);
        return upper.rotation.x < 0.2 ? frame / 24 : null;
      }).filter((time): time is number => time !== null);
    };
    const people = ['ana', 'bo', 'cam', 'june', 'p1', 'p2'].map(shutAt);
    for (const times of people) {
      expect(times.length).toBeGreaterThan(3);
      expect(times[0]).toBeGreaterThan(0.2);
    }
    expect(new Set(people.map(([first]) => first)).size).toBe(people.length);
    expect(shutAt('ana')).toEqual(people[0]);
  });

  it('faces the light as three.js would have it, in any pose', () => {
    const { head, setPose } = build();
    setPose(facePoseAt({ faceJaw: 1, faceSmile: 0.7, faceBrowUp: 1, faceSnarl: 0.5 }), 0);
    const { geometry } = surfaceOf(head);
    const ours = Array.from(geometry.getAttribute('normal').array);
    const theirs = geometry.clone();
    theirs.computeVertexNormals();
    const most = Array.from(theirs.getAttribute('normal').array).reduce((worst, value, index) => Math.max(worst, Math.abs(value - ours[index]!)), 0);
    expect(most).toBeLessThan(1e-4);
  });

  it('shares what never changes between heads of a size, and nothing that is posed or freed', () => {
    const [a, b] = [build().head, build().head];
    const parts = (head: THREE.Group) => {
      const found: THREE.BufferGeometry[] = [];
      head.traverse((object) => { if ((object as THREE.Mesh).geometry) found.push((object as THREE.Mesh).geometry); });
      return found;
    };
    const [of, other] = [parts(a), parts(b)];
    of.forEach((geometry, index) => {
      expect(geometry).not.toBe(other[index]);
      expect(geometry.index).not.toBe(other[index]!.index);
      expect(geometry.index!.array).toBe(other[index]!.index!.array);
      expect(geometry.getAttribute('position')).not.toBe(other[index]!.getAttribute('position'));
    });
    expect(surfaceOf(a).geometry.getAttribute('position').array).not.toBe(surfaceOf(b).geometry.getAttribute('position').array);
  });

  it('holds every named expression without a stray number', () => {
    for (const expression of FACE_EXPRESSIONS) {
      const head = build();
      head.setPose(facePoseAt(expression.pose), 2);
      expect(points(head.head).every(Number.isFinite), expression.id).toBe(true);
    }
  });
});

describe('the stand-in with a face', () => {
  it('loses the lines over it as it gets small, which would blacken it, and never says less of the face', () => {
    const { head } = build();
    const lines = head.children.find((child): child is THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> => child instanceof THREE.LineSegments)!;
    const strength = (away: number, pixels: number): number => {
      const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
      camera.position.set(0, 0.17, -away);
      camera.lookAt(0, 0.17, 0);
      camera.updateMatrixWorld();
      head.updateMatrixWorld(true);
      (lines.userData[BEFORE_DRAWN_KEY] as BeforeDrawn)(camera, pixels);
      return lines.material.opacity;
    };
    expect(strength(0.8, 720)).toBeCloseTo(0.32, 5);
    // The same head at the same place on a page a quarter as high, and twice as far off on the same page.
    expect(strength(3, 720)).toBeGreaterThan(strength(3, 360));
    expect(strength(3, 720)).toBeCloseTo(strength(1.5, 360), 5);
    expect(strength(12, 360)).toBe(0);
  });

  it('is the mannequin with the sculpted head, and takes a face in the pose it is given', () => {
    const built = buildAsset('person.actor');
    let found: THREE.Object3D | undefined;
    built.group.traverse((object) => {
      if (object.name === 'face-head') found = object;
    });
    expect(found).toBeDefined();
    const before = points(found as THREE.Group);
    built.animate?.({ gait: 'stand', phase: 0, speed: 0, distance: 0, time: 1, overrides: { faceJaw: 1, headY: 0.4 } });
    expect(points(found as THREE.Group)).not.toEqual(before);
    built.animate?.({ gait: 'stand', phase: 0, speed: 0, distance: 0, time: 1 });
    expect(points(found as THREE.Group)).toEqual(before);
  });

  it('is left out of a picture taken from inside it, and of no other', () => {
    const built = buildAsset('person.actor');
    const root = new THREE.Group().add(built.group);
    root.scale.setScalar(1.2);
    root.position.set(2, 0, 1);
    root.updateMatrixWorld(true);
    const head = root.getObjectByName('face-head')!;
    const people = [{ entity: { assetId: 'person.actor' }, root }];
    const drawnFrom = (x: number, y: number, z: number): boolean => {
      const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 500);
      camera.position.set(x, y, z);
      camera.updateMatrixWorld(true);
      beforeHeadsAreDrawn(people, camera);
      return head.visible;
    };
    const tall = built.height * 1.2;
    // From between the eyes, from the mouth and the neck; from ahead of the nose, behind the head, and above it.
    expect([0.94, 0.9, 0.85].map((share) => drawnFrom(2, tall * share, 1))).toEqual([false, false, false]);
    expect([drawnFrom(2, tall * 0.94, 0.65), drawnFrom(2, tall * 0.94, 1.5), drawnFrom(2, tall * 1.2, 1), drawnFrom(2.4, tall * 0.94, 1), drawnFrom(5, 1, 5)]).toEqual([true, true, true, true, true]);
  });

  it('has its skin a hair behind the lines on it in an export, as in the editor', () => {
    const scene = new THREE.Scene();
    const subjects = ['person.actor', 'person.woman'].map((assetId) => ({ assetId, root: buildAsset(assetId).group, labelColor: '#2f6fde' }));
    for (const { root } of subjects) scene.add(root);
    const undo = applyFlatLook({ scene, subjects: () => subjects });
    const skins = subjects.map(({ root }) => {
      const offsets = new Set<number>();
      root.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh && !mesh.userData[FLAT_ACCENT_KEY]) offsets.add((mesh.material as THREE.Material).polygonOffset ? (mesh.material as THREE.Material).polygonOffsetFactor : 0);
      });
      return [...offsets];
    });
    undo();
    expect(skins).toEqual([[1], [0]]);
  });

  it('casts and takes shadows with every part, as the other people do', () => {
    const without = (assetId: string) => {
      const names: string[] = [];
      buildAsset(assetId).group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh && !(mesh.castShadow && mesh.receiveShadow)) names.push(mesh.geometry.type);
      });
      return names;
    };
    expect(without('person.woman')).toEqual([]);
    expect(without('person.actor')).toEqual([]);
  });

  it('leaves the other people as they were', () => {
    let named = false;
    buildAsset('person.woman').group.traverse((object) => {
      if (object.name === 'face-head') named = true;
    });
    expect(named).toBe(false);
    // Their meshes, their points and how high they stand, as they were before there was a face.
    const shape = (assetId: string) => {
      const { group } = buildAsset(assetId);
      let [meshes, count] = [0, 0];
      group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        meshes += 1;
        count += mesh.geometry.getAttribute('position').count;
      });
      const { min, max } = new THREE.Box3().setFromObject(group, true);
      return [meshes, count, ...[min.x, min.y, min.z, max.x, max.y, max.z].map((value) => Math.round(value * 1000) / 1000)];
    };
    expect(Object.fromEntries(['man', 'woman', 'child', 'elderly'].map((kind) => [kind, shape(`person.${kind}`)]))).toEqual(OTHERS);
  });
});

describe('where a close-up finds the face', () => {
  it("puts the crown at the catalogue's height, which the framing rules aim by", () => {
    const built = buildAsset('person.actor');
    built.group.updateMatrixWorld(true);
    let head: THREE.Object3D | undefined;
    built.group.traverse((object) => {
      if (object.name === 'face-head') head = object;
    });
    const box = new THREE.Box3().setFromObject(surfaceOf(head as THREE.Group));
    expect(built.height).toBe(1.72);
    expect(box.max.y).toBeCloseTo(1.72, 2);
    // Chin to crown is 13% of the height, as the mannequin's ball is.
    expect(box.max.y - (1.72 - 0.13 * 1.72)).toBeGreaterThan(0.2);
  });
});

describe('the neck of a head that is turned', () => {
  /** Whether everything from the shoulders to the chin is drawn, looked at from below, level and above. */
  const holes = (pitch: number, tilt: number) => {
    const { head, yoke } = buildFaceHead({ height: 0.2275, chinY: 0.06, shoulderWidth: 0.374 });
    const joint = new THREE.Group();
    joint.add(head);
    joint.rotation.set(pitch, 0, tilt);
    const body = new THREE.Group();
    body.add(joint, yoke);
    body.updateMatrixWorld(true);
    let through = 0;
    for (const down of [-25, 0, 25]) {
      for (const round of [0, 45, 90, 180]) {
        const [d, r] = [(down * Math.PI) / 180, (round * Math.PI) / 180];
        const way = new THREE.Vector3(Math.sin(r) * Math.cos(d), -Math.sin(d), Math.cos(r) * Math.cos(d));
        for (const y of [-0.01, 0, 0.01, 0.02, 0.03, 0.04]) {
          for (const aside of [-0.025, 0, 0.025]) {
            const at = new THREE.Vector3(Math.cos(r) * aside, y, -Math.sin(r) * aside);
            const ray = new THREE.Raycaster(at.addScaledVector(way, -1), way);
            // As it is drawn: the inside of a surface is not.
            if (ray.intersectObjects([head, yoke], true).length === 0) through += 1;
          }
        }
      }
    }
    return through;
  };

  it('is never open between the shoulders and the chin, as far as a neck goes', () => {
    for (const pitch of [-0.7, -0.35, 0, 0.35, 0.7]) for (const tilt of [-0.6, 0, 0.6]) expect(holes(pitch, tilt), `${pitch}, ${tilt}`).toBe(0);
  });

  it('has what fills it inside the neck, however the head is turned', () => {
    const { head, yoke } = buildFaceHead({ height: 0.2275, chinY: 0.06, shoulderWidth: 0.374 });
    const skin = surfaceOf(head);
    const points = yoke.geometry.getAttribute('position');
    const inside = Array.from({ length: points.count }, (_, index) => new THREE.Vector3().fromBufferAttribute(points, index)).filter(({ y }) => y > 0.001);
    expect(inside.length).toBeGreaterThan(50);
    for (const [pitch, tilt] of [[0, 0], [0.7, 0], [-0.7, 0], [0, 0.6], [0, -0.6], [0.45, 0.45], [-0.45, 0.45]] as const) {
      head.rotation.set(pitch, 0, tilt);
      head.updateMatrixWorld(true);
      (skin.material as THREE.Material).side = THREE.DoubleSide;
      // Past the lowest ring, which is drawn in, the two run into each other.
      const inTheNeck = inside.filter((point) => head.worldToLocal(point.clone()).y > 0.001);
      expect(inTheNeck.length).toBeGreaterThan(50);
      const out = inTheNeck.filter((point) => {
        const from = new THREE.Vector3(0, point.y, 0);
        const way = point.clone().sub(from);
        const far = way.length();
        if (far < 1e-6) return false;
        const hit = new THREE.Raycaster(from, way.normalize()).intersectObject(skin, false)[0];
        return hit !== undefined && hit.distance < far - 0.0005;
      });
      expect(out.length, `${pitch}, ${tilt}`).toBe(0);
    }
  });
});
