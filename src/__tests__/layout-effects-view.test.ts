// @vitest-environment node
import * as THREE from 'three';
import { WebGLRenderLists } from 'three/src/renderers/webgl/WebGLRenderLists.js';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutScene, LayoutShot } from '@/lib/layout-doc-limits';
import { BOLT_IN_FOG, FOG_COLOUR } from '@/lib/layout-effects';
import { LayoutTimedLayer } from '@/lib/layout-effects-view';
import { buildFaceHead } from '@/lib/layout-face-head';
import { applyLayoutOps } from '@/lib/layout-ops';
import { presenceAt } from '@/lib/layout-presence';
import { BEFORE_DRAWN_KEY, DEPTH_ONLY_KEY, FLAT_BACKGROUND, SCENE_EFFECTS_NAME, applyFlatLook, awayFrom, freeFlatLook, shapesOf, type BeforeDrawn, type FlatLookSubject } from '@/lib/layout-view-looks';

type Rgb = [number, number, number];

/**
 * The colour of the pixel in the middle of the frame, drawn as three.js draws it: its own list, in
 * its own order, each thing tested against the depth so far and blended over what is there. No
 * light, no shading and no WebGL: a colour here says what is in front of what.
 */
function middlePixel(scene: THREE.Scene, camera: THREE.PerspectiveCamera): Rgb {
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  const drawing = [null, scene, camera] as unknown as Parameters<THREE.Object3D['onBeforeRender']>;
  scene.onBeforeRender(...drawing);
  const list = new (WebGLRenderLists as unknown as new () => { get(scene: THREE.Scene, depth: number): RenderList })().get(scene, 0);
  const toScreen = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const place = new THREE.Vector4();
  list.init();
  const collect = (object: THREE.Object3D, order: number): void => {
    if (!object.visible) return;
    const groupOrder = (object as THREE.Group).isGroup ? object.renderOrder : order;
    const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    if (mesh.isMesh && mesh.material.visible) {
      mesh.geometry.computeBoundingSphere();
      const { center } = mesh.geometry.boundingSphere!;
      place.set(center.x, center.y, center.z, 1).applyMatrix4(mesh.matrixWorld).applyMatrix4(toScreen);
      list.push(mesh, mesh.geometry, mesh.material, groupOrder, place.z / place.w, null, camera);
    }
    for (const child of object.children) collect(child, groupOrder);
  };
  collect(scene, 0);
  list.sort(null, null);

  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  const pixel = (scene.background as THREE.Color).clone();
  let nearest = Infinity;
  for (const { object, material } of [...list.opaque, ...list.transparent]) {
    object.onBeforeRender(...drawing);
    const hits: THREE.Intersection[] = [];
    ((object as THREE.InstancedMesh).isInstancedMesh ? THREE.InstancedMesh : THREE.Mesh).prototype.raycast.call(object as THREE.InstancedMesh, ray, hits);
    const away = Math.min(...hits.map((hit) => hit.distance));
    if (!Number.isFinite(away) || (material.depthTest && away > nearest + 1e-6)) continue;
    if (material.colorWrite) pixel.lerp((material as THREE.MeshBasicMaterial).color, material.transparent ? material.opacity : 1);
    if (material.depthWrite) nearest = away;
  }
  scene.onAfterRender(...drawing);
  return pixel.toArray() as Rgb;
}
interface RenderList {
  init(): void;
  push(object: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, groupOrder: number, z: number, group: null, camera: THREE.Camera): void;
  sort(opaque: null, transparent: null): void;
  opaque: { object: THREE.Mesh; material: THREE.Material }[];
  transparent: { object: THREE.Mesh; material: THREE.Material }[];
}

const mixed = (...layers: [colour: THREE.ColorRepresentation, share: number][]): Rgb => {
  const colour = new THREE.Color();
  for (const [over, share] of layers) colour.lerp(new THREE.Color(over), share);
  return colour.toArray() as Rgb;
};
const expectPixel = (seen: Rgb, wanted: Rgb): void => seen.forEach((value, index) => expect(value).toBeCloseTo(wanted[index]!, 3));

const ANA = '#d33f49';
const BO = '#2f6fde';

/** A wall, Ana before it and Bo before her, all in the middle of the picture; both come in over the first two seconds. */
function stage({ ops = [], labels = { ana: ANA, bo: BO } }: { ops?: Record<string, unknown>[]; labels?: Record<string, string> } = {}) {
  const made = applyLayoutOps(createLayoutDoc({ docId: 'd', name: 'D' }), [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: 0, z: 0 },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'bo', assetId: 'person.man', x: 0, z: 2 },
    ...ops,
  ]);
  if (!made.ok) throw new Error(JSON.stringify(made.errors));
  const layoutScene = made.doc.scenes[0] as LayoutScene;
  const scene = new THREE.Scene();
  const roots = new Map<string, THREE.Group>();
  const put = (id: string, z: number, ...meshes: THREE.Mesh[]): THREE.Group => {
    // Parts under a group of their own, as a stand-in's are.
    const root = new THREE.Group().add(new THREE.Group().add(...meshes));
    root.position.z = z;
    root.userData.entityId = id;
    roots.set(id, root);
    scene.add(root);
    return root;
  };
  const box = (size: number, material: THREE.Material = new THREE.MeshLambertMaterial({ color: 0x885522 })): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(size, size, 0.4), material);
  const arm = box(0.5);
  arm.position.z = 0.4;
  // Before the wall in the list, so nothing is right by luck.
  const bo = put('bo', 2, box(1));
  const ana = put('ana', 0, box(1), arm);
  const wall = put('wall', -4, box(9, new THREE.MeshLambertMaterial({ color: 0x808080 })));
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500);
  camera.position.z = 10;
  const timed = new LayoutTimedLayer(scene);
  timed.sync(layoutScene, layoutScene.shots[0] as LayoutShot);
  const subjects = (): FlatLookSubject[] =>
    [...roots].map(([id, root]) => ({ root, assetId: id === 'wall' || id === 'window' ? 'env.set' : 'person.man', labelColor: labels[id] ?? null }));
  /** One frame of the clip, as `renderCleanFrame` makes it. */
  const clip = (t: number): Rgb => {
    const undo = applyFlatLook({ scene, subjects });
    timed.apply(t, camera.position, (id) => roots.get(id) ?? null);
    for (const [id, root] of roots) root.visible = timed.shows(id);
    try {
      return middlePixel(scene, camera);
    } finally {
      undo();
    }
  };
  const worn = (id: string): THREE.MeshLambertMaterial => ((roots.get(id)!.children[0] as THREE.Group).children[0] as THREE.Mesh).material as THREE.MeshLambertMaterial;
  return { scene, roots, put, box, timed, clip, subjects, camera, worn, ana, bo, wall };
}
const comesIn = (entityId: string) => ({ op: 'set_presence', entityId, spans: [{ fromS: 0, fadeInS: 2 }] });
/** The wall in the clip's look: its own lightness as a grey. */
const WALL = new THREE.Color().setHSL(0, 0, Math.min(0.85, new THREE.Color(0x808080).getHSL({ h: 0, s: 0, l: 0 }).l * 1.05));

describe('somebody half there, in the clip', () => {
  it('shows the wall behind them, in every frame, and not a hole to the background', () => {
    const { clip } = stage({ ops: [comesIn('ana'), { op: 'set_presence', entityId: 'bo', spans: [{ fromS: 5 }] }] });
    expectPixel(clip(1), mixed([WALL, 1], [ANA, 0.5]));
    // The first frame was right by luck: what was made with it was made after the copies were.
    expectPixel(clip(1), mixed([WALL, 1], [ANA, 0.5]));
    expectPixel(clip(1.5), mixed([WALL, 1], [ANA, presenceAt([{ from: 0, fadeIn: 2, fadeOut: 0 }], 1.5)]));
    expectPixel(clip(3), mixed([ANA, 1]));
  });

  it('shows a crowd as one too, though everybody in it is a copy of the same few meshes, and as it moves', () => {
    const { scene, put, clip, bo } = stage({ ops: [comesIn('bo'), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 5 }] }] });
    scene.remove(bo);
    // Nobody stands where the mesh itself is.
    const copies = (size: number, ...places: number[]): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, 0.2), new THREE.MeshLambertMaterial(), places.length);
      places.forEach((z, index) => mesh.setMatrixAt(index, new THREE.Matrix4().setPosition(0, 0, z)));
      return mesh;
    };
    const [bodies, arms] = [copies(1, 1, 2), copies(0.5, 1.4, 2.4)];
    put('bo', 0, bodies, arms);
    expectPixel(clip(1), mixed([WALL, 1], [BO, 0.5]));
    arms.setMatrixAt(1, new THREE.Matrix4().setPosition(0, 0, 3.5));
    arms.instanceMatrix.needsUpdate = true;
    arms.boundingSphere = null;
    expectPixel(clip(1), mixed([WALL, 1], [BO, 0.5]));
    expectPixel(clip(3), mixed([BO, 1]));
  });

  it('shows whoever stands behind them, and is shown behind somebody else half there, whichever was listed first', () => {
    expectPixel(stage({ ops: [comesIn('bo')] }).clip(1), mixed([ANA, 1], [BO, 0.5]));
    expectPixel(stage({ ops: [comesIn('ana'), comesIn('bo')] }).clip(1), mixed([WALL, 1], [ANA, 0.5], [BO, 0.5]));
  });

  it('comes out of a fog as pale as the fog is, with nothing behind them', () => {
    const { clip, wall, bo, scene } = stage({ ops: [comesIn('ana'), { op: 'set_effect', sceneId: 'sc1', effectId: 'fog', kind: 'fog', strength: 1 }] });
    scene.remove(wall, bo);
    clip(1);
    const [r, g, b] = clip(1);
    const [fr, fg, fb] = mixed([FLAT_BACKGROUND, 1], [FOG_COLOUR, 1], [ANA, 0.5]);
    // The fog's pale is all but whole behind them.
    expect(Math.hypot(r - fr, g - fg, b - fb)).toBeLessThan(0.02);
  });

  it('is seen through a window before them, and the window through them', () => {
    const seen = (z: number): Rgb => {
      const { clip, put, box } = stage({ ops: [comesIn('ana'), { op: 'set_presence', entityId: 'bo', spans: [{ fromS: 5 }] }] });
      put('window', z, box(3, new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.4 })));
      return clip(1);
    };
    // The set is what has glass in the clip: a subject is one solid colour, its windows too.
    const glass = new THREE.Color().setHSL(0, 0, 0.85);
    expectPixel(seen(4), mixed([WALL, 1], [ANA, 0.5], [glass, 0.4]));
    expectPixel(seen(-2), mixed([WALL, 1], [glass, 0.4], [ANA, 0.5]));
  });

  it('is laid by where the middle of them is, as a clip that the server draws is', () => {
    // Bo is as long as a car: his far end is behind Ana, and his middle before her.
    const { roots, camera, bo, put, box } = stage();
    (bo.children[0]!.children[0] as THREE.Mesh).geometry = new THREE.BoxGeometry(1, 1, 8);
    const pair = put('pair', 0, box(1), box(1));
    (pair.children[0]!.children[0] as THREE.Mesh).position.z = 3;
    camera.updateMatrixWorld();
    for (const root of roots.values()) root.updateMatrixWorld(true);
    const away = (id: string) => awayFrom(camera, shapesOf(roots.get(id)!));
    expect([away('bo'), away('ana'), away('pair')]).toEqual([8, 9.8, 8.5].map((wanted) => expect.closeTo(wanted, 5)));
  });

  it('is laid by where its people are where it is a crowd, and an effect by where it always was', () => {
    const { camera } = stage();
    camera.updateMatrixWorld();
    const copies = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 4);
    [-1, -2, -6].forEach((z, index) => copies.setMatrixAt(index, new THREE.Matrix4().makeTranslation(0, 0, z)));
    copies.count = 3;
    const alone = awayFrom(camera, [new THREE.Object3D()]);
    expect(awayFrom(camera, [copies]) - alone).toBeCloseTo(3, 5);
    copies.frustumCulled = false;
    expect(awayFrom(camera, [copies])).toBeCloseTo(alone, 5);
  });

  it('takes the lines on a face with it, over the skin they are drawn on, and gives them back', () => {
    const { scene, roots, timed, camera, ana, subjects } = stage({ ops: [comesIn('ana')] });
    const { head } = buildFaceHead({ height: 0.25, chinY: 0, shoulderWidth: 0.4 });
    (ana.children[0] as THREE.Group).add(head);
    camera.position.z = 2;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const lines = head.children.find((child): child is THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> => (child as THREE.LineSegments).isLineSegments)!;
    const skin = head.children.find((child) => (child as THREE.Mesh).isMesh)!;
    const drawing = [null, scene, camera] as unknown as Parameters<THREE.Object3D['onBeforeRender']>;
    /** How strong the lines are as this frame is drawn, and what is drawn after what. */
    const frame = (t: number) => {
      timed.apply(t, camera.position, (id) => roots.get(id) ?? null);
      scene.onBeforeRender(...drawing);
      (lines.userData[BEFORE_DRAWN_KEY] as BeforeDrawn)(camera, 720);
      const drawn = { strength: lines.material.opacity, places: [skin.children.find((child) => child.userData[DEPTH_ONLY_KEY]), skin, lines].map((object) => object?.renderOrder ?? 0) };
      scene.onAfterRender(...drawing);
      return drawn;
    };
    const whole = frame(3).strength;
    expect(whole).toBeGreaterThan(0.1);
    for (const look of ['editor', 'clip']) {
      const undo = look === 'clip' ? applyFlatLook({ scene, subjects }) : () => {};
      for (const t of [0.2, 1, 1.8]) {
        const { strength, places } = frame(t);
        expect(strength / whole, `${look} at ${t}`).toBeCloseTo(presenceAt([{ from: 0, fadeIn: 2, fadeOut: 0 }], t), 6);
        expect(places[0]).toBeLessThan(places[1]!);
        expect(places[1]).toBeLessThan(places[2]!);
      }
      undo();
      expect(frame(3)).toEqual({ strength: whole, places: [0, 0, 0] });
    }
  });

  it('keeps the skin of a face, which lies a hair behind its own lines, and what is painted a hair before it', () => {
    const { scene, roots, timed, camera, ana, subjects } = stage({ ops: [comesIn('ana')] });
    const skin = (ana.children[0] as THREE.Group).children[0] as THREE.Mesh;
    /** Which way the depth drawn for her is pushed, as `polygonOffset` pushes a surface: towards the eye below 0. */
    const pushOf = (): number => {
      timed.apply(1, camera.position, (id) => roots.get(id) ?? null);
      const { polygonOffset, polygonOffsetFactor } = (skin.children.find((child) => child.userData[DEPTH_ONLY_KEY]) as THREE.Mesh).material as THREE.Material;
      return polygonOffset ? Math.sign(polygonOffsetFactor) : 0;
    };
    // Any nearer than the skin, and the skin would lie behind its own depth and never be drawn.
    for (const push of [1, 0, -1]) {
      skin.material = new THREE.MeshLambertMaterial({ polygonOffset: push !== 0, polygonOffsetFactor: push, polygonOffsetUnits: push });
      expect(pushOf() + 0).toBe(push);
    }
    // In the clip's look too, which pushes the whole of somebody with a face back behind the lines on it.
    const undo = applyFlatLook({ scene, subjects: () => subjects().map((subject) => ({ ...subject, assetId: 'person.actor' })) });
    expect(((skin.material as THREE.Material).polygonOffset, pushOf())).toBe(1);
    undo();
  });

  it('leaves the order everything else is drawn in as it was', () => {
    const { clip, scene } = stage({ ops: [comesIn('ana'), comesIn('bo')] });
    clip(1);
    const orders = new Set<number>();
    scene.traverse((object) => orders.add(object.renderOrder));
    expect([...orders]).toEqual([0]);
  });

  it('keeps their glass as glass, whichever look they were first seen half there in', () => {
    const { clip, timed, roots, put, box, scene, camera } = stage({ ops: [comesIn('ana')] });
    scene.remove(roots.get('ana')!);
    const car = put('ana', 0, box(1), box(0.6, new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.4 })));
    const copies = () => {
      const seen: boolean[] = [];
      car.traverse((object) => object.userData[DEPTH_ONLY_KEY] && seen.push(object.visible));
      return seen;
    };
    // In the clip too, where the rest of it is one solid colour.
    clip(1);
    expect(copies()).toEqual([true, false]);
    timed.apply(1, camera.position, (id) => roots.get(id) ?? null);
    expect(copies()).toEqual([true, false]);
  });
});

describe('fog, in the studio and in the clip', () => {
  const FOG = { op: 'set_effect', sceneId: 'sc1', effectId: 'fog', kind: 'fog', strength: 0.9 };
  const NIGHT = { ambient: 0.4, sun: 0.7, background: 0x11151c };
  const lightness = (colour: THREE.Color): number => colour.getHSL({ h: 0, s: 0, l: 0 }).l;

  it('is as dark as the night in the studio, as pale as ever by day, and white in the clip', () => {
    const { scene, timed, camera, roots, clip } = stage({ ops: [FOG] });
    const studio = (light: typeof NIGHT) => {
      timed.setSceneFog(null, light);
      timed.apply(1, camera.position, (id) => roots.get(id) ?? null);
      return lightness((scene.fog as THREE.FogExp2).color);
    };
    const pale = lightness(new THREE.Color(FOG_COLOUR));
    expect(studio(NIGHT)).toBeLessThan(pale * 0.55);
    // The clip is evenly lit, whatever the studio's light is: the pale behind the wall is the fog's own.
    let inClip = 0;
    timed.setSceneFog(null, NIGHT);
    scene.onAfterRender = () => {
      inClip = lightness((scene.fog as THREE.FogExp2).color);
    };
    clip(1);
    expect(inClip).toBeCloseTo(pale, 5);
    // And the studio is as dark again as it goes on.
    expect(studio(NIGHT)).toBeLessThan(pale * 0.55);
    expect(studio({ ambient: 1.15, sun: 3.2, background: 0x394048 })).toBeCloseTo(pale, 5);
  });

  it('hides a fire far off, and lets a bolt of lightning through', () => {
    const far = { x: 0, y: 1, z: -60 };
    const { scene, timed, camera, roots } = stage({
      ops: [
        FOG,
        { op: 'set_effect', sceneId: 'sc1', effectId: 'bolt', kind: 'lightning', at: far, startS: 1 },
        { op: 'set_effect', sceneId: 'sc1', effectId: 'burn', kind: 'fire', at: far, startS: 0 },
      ],
    });
    timed.apply(1.02, camera.position, (id) => roots.get(id) ?? null);
    const drawn = scene.getObjectByName(SCENE_EFFECTS_NAME)!.children.filter((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh && child.count > 0);
    const bolts = drawn.filter((mesh) => !(mesh.material as THREE.MeshBasicMaterial).fog);
    expect(bolts).toHaveLength(2);
    expect(drawn.length).toBeGreaterThan(2);
    // What is left of its own cyan, which has no red in it to speak of, where a person is lost altogether.
    const fog = new THREE.Color(FOG_COLOUR);
    const seen = new THREE.Color();
    bolts[1]!.getColorAt(3, seen);
    expect(1 - seen.r / fog.r).toBeGreaterThan(BOLT_IN_FOG * 0.8);
    // It is picked and told apart as any effect is.
    scene.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    ray.set(camera.position, new THREE.Vector3(0, 1, -60).sub(camera.position).normalize());
    expect(timed.pick(ray)?.effectId).toBeDefined();
  });

  it('leaves the room of an effect nobody is there for unshown, and shows it where they will be', () => {
    const { timed, camera, roots } = stage({
      ops: [
        { op: 'set_effect', effectId: 'glow', kind: 'aura', at: { entityId: 'ana' } },
        { op: 'set_effect', effectId: 'ring', kind: 'aura', at: { entityId: 'bo' } },
        { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 3 }] },
        { op: 'set_presence', entityId: 'bo', spans: [{ fromS: 30 }] },
      ],
    });
    const roomOf = (id: string) => {
      timed.choose(id);
      timed.apply(1, camera.position, (entityId) => roots.get(entityId) ?? null);
      return timed.chosenRoom;
    };
    expect(roomOf('ring')).toBeNull();
    expect(roomOf('glow')!.scale.y).toBeGreaterThan(1);
    expect(roomOf('ring')).toBeNull();
  });
});

describe('what the flat look puts on', () => {
  it('is kept from frame to frame, painted afresh, and made again together when anything comes or goes', () => {
    const labels: Record<string, string> = { ana: ANA, bo: BO };
    const { scene, subjects, worn, put, box } = stage({ labels });
    const look = () => {
      const undo = applyFlatLook({ scene, subjects });
      const wears = ['bo', 'ana', 'wall'].map(worn);
      undo();
      return wears;
    };
    const first = look();
    labels.ana = '#00ff00';
    const second = look();
    expect(second.map((material, index) => material === first[index])).toEqual([true, true, true]);
    expect(second[1]!.color.getHexString()).toBe('00ff00');
    let freed = 0;
    for (const material of first) material.addEventListener('dispose', () => freed++);
    put('crate', 1, box(1));
    const third = look();
    expect(freed).toBe(3);
    // Made in the order of the scene, which is the order three.js draws what is opaque in.
    expect(third.map(({ id }) => id)).toEqual([...third.map(({ id }) => id)].sort((a, b) => a - b));
    freeFlatLook(scene);
    expect(freed).toBe(3);
  });

  it('is whole again for somebody who no longer fades', () => {
    const { scene, timed, clip, ana, bo } = stage({ ops: [comesIn('ana')] });
    scene.remove(bo);
    clip(1);
    const plain = applyLayoutOps(createLayoutDoc({ docId: 'd', name: 'D' }), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: 0, z: 0 }]);
    if (!plain.ok) throw new Error('refused');
    timed.sync(plain.doc.scenes[0]!, plain.doc.scenes[0]!.shots[0]!);
    timed.apply(1, new THREE.Vector3(), () => ana);
    expectPixel(clip(1), mixed([ANA, 1]));
  });
});
