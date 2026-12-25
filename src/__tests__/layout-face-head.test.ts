// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { FACE_CHANNELS, FACE_EXPRESSIONS, facePoseAt } from '@/lib/layout-face';
import { buildFaceHead } from '@/lib/layout-face-head';
import { BEFORE_DRAWN_KEY, FLAT_ACCENT_KEY, type BeforeDrawn } from '@/lib/layout-view-looks';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// The sculpted head is drawn by code, so its shape can be held here without a browser: that it is
// a pure function of the pose and the time (an export depends on that), and that each channel
// moves the part of the face it names. How it looks is checked by eye, not here.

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
