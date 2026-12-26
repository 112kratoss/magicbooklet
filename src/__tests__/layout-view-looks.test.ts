// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  FLAT_ACCENT_KEY,
  applyFlatLook,
  configureRenderer,
  FLAT_BACKGROUND,
  FLAT_UNLABELLED_SUBJECT,
  guardCleanPass,
  isPictureRoot,
  rendererSettings,
  SCENE_AIDS_NAME,
  SCENE_GROUND_NAME,
  SCENE_SKY_NAME,
  SCENE_SUN_TARGET_NAME,
  type FlatLookSubject,
} from '@/lib/layout-view-looks';

// A renderer's settable half, enough for configureRenderer: no WebGL in a unit test.
const fakeRenderer = () =>
  ({
    shadowMap: { enabled: false, type: -1 },
    toneMapping: -1,
    toneMappingExposure: -1,
    outputColorSpace: '',
  }) as unknown as THREE.WebGLRenderer;

const facts = (renderer: THREE.WebGLRenderer) => ({
  shadows: renderer.shadowMap.enabled,
  shadowMapType: renderer.shadowMap.type,
  toneMapping: renderer.toneMapping,
  toneMappingExposure: renderer.toneMappingExposure,
  outputColorSpace: renderer.outputColorSpace,
});

describe("the layout view's renderer settings", () => {
  it('sets two renderers up alike for one look: the view and a clean frame cannot differ', () => {
    // Upstream's viewport was ACES at 1.45 and its export renderer had no tone mapping at all.
    for (const look of ['editor', 'flat'] as const) {
      const view = fakeRenderer();
      const cleanFrame = fakeRenderer();
      configureRenderer(view, look);
      configureRenderer(cleanFrame, look);
      expect(facts(cleanFrame)).toEqual(facts(view));
      expect(facts(view)).toEqual(rendererSettings(look));
    }
  });

  it('names a shadow type that three.js still has', () => {
    // 0.187 keeps the PCFSoftShadowMap constant upstream used, but its renderer no longer draws it:
    // it warns on every renderer made and substitutes PCFShadowMap. So the view asks for that one.
    for (const look of ['editor', 'flat'] as const) {
      expect(rendererSettings(look).shadowMapType).toBe(THREE.PCFShadowMap);
      expect(rendererSettings(look).shadowMapType).not.toBe(THREE.PCFSoftShadowMap);
    }
  });

  it('draws the editor lit and the layout clip flat', () => {
    expect(rendererSettings('editor')).toMatchObject({ shadows: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.45 });
    expect(rendererSettings('flat')).toMatchObject({ shadows: false, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1 });
  });
});

function sceneWithAids() {
  const scene = new THREE.Scene();
  const named = (object: THREE.Object3D, name: string) => Object.assign(object, { name });
  const ground = named(new THREE.Mesh(), SCENE_GROUND_NAME);
  const sky = named(new THREE.Mesh(), SCENE_SKY_NAME);
  const sun = new THREE.DirectionalLight();
  const sunTarget = named(sun.target, SCENE_SUN_TARGET_NAME);
  const subject = new THREE.Group();
  subject.userData.entityId = 'amara';
  const aids = named(new THREE.Group(), SCENE_AIDS_NAME);
  // What upstream left at the scene's root, where it was drawn into exported frames.
  const strayBox = new THREE.BoxHelper(subject);
  const strayGroup = new THREE.Group();
  scene.add(ground, sky, sun, sunTarget, subject, aids, strayBox, strayGroup);
  return { scene, picture: [ground, sky, sun, sunTarget, subject], notPicture: [aids, strayBox, strayGroup] };
}

describe('what a clean frame of a layout may hold', () => {
  it('counts entity roots, the ground, the sky, lights and the sun target, and nothing else', () => {
    const { picture, notPicture } = sceneWithAids();
    expect(picture.map(isPictureRoot)).toEqual(picture.map(() => true));
    expect(notPicture.map(isPictureRoot)).toEqual(notPicture.map(() => false));
  });

  it('hides everything else at the root for the frame, and puts it back', () => {
    const { scene, picture, notPicture } = sceneWithAids();
    const undo = guardCleanPass(scene);
    expect(notPicture.map((object) => object.visible)).toEqual([false, false, false]);
    expect(picture.every((object) => object.visible)).toBe(true);
    undo();
    expect(notPicture.every((object) => object.visible)).toBe(true);
  });

  it('leaves hidden what was hidden before the frame', () => {
    const { scene, notPicture } = sceneWithAids();
    notPicture[0].visible = false;
    guardCleanPass(scene)();
    expect(notPicture.map((object) => object.visible)).toEqual([false, true, true]);
  });
});

describe('the flat look of a layout clip', () => {
  const build = () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x394048);
    scene.fog = new THREE.FogExp2(0x394048, 0.01);
    const sun = new THREE.DirectionalLight(0xffffff, 3);
    const ground = Object.assign(new THREE.Mesh(), { name: SCENE_GROUND_NAME });
    const mesh = (colour: number) => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ color: colour }));
    const root = (...meshes: THREE.Mesh[]) => new THREE.Group().add(...meshes);
    const setWall = mesh(0x4466aa);
    const labelledBody = mesh(0x808080);
    const labelledHead = mesh(0x909090);
    const unlabelled = mesh(0x808080);
    const subjects: FlatLookSubject[] = [
      { root: root(setWall), assetId: 'env.cityStreet', labelColor: null },
      { root: root(labelledBody, labelledHead), assetId: 'person.woman', labelColor: '#d8453a' },
      { root: root(unlabelled), assetId: 'vehicle.sedan', labelColor: null },
    ];
    scene.add(sun, ground, ...subjects.map((subject) => subject.root));
    return { scene, sun, ground, setWall, labelledBody, labelledHead, unlabelled, subjects };
  };
  const colourOf = (mesh: THREE.Mesh) => (mesh.material as THREE.MeshLambertMaterial).color;

  it('paints a labelled subject in its label colour, an unlabelled one grey, and the set in its own greys', () => {
    const parts = build();
    applyFlatLook({ scene: parts.scene, subjects: () => parts.subjects });

    expect(colourOf(parts.labelledBody).getHexString()).toBe('d8453a');
    // One material for the whole subject: a solid colour, with no shading by part.
    expect(parts.labelledHead.material).toBe(parts.labelledBody.material);
    expect(colourOf(parts.unlabelled).getHex()).toBe(FLAT_UNLABELLED_SUBJECT);
    const wall = colourOf(parts.setWall);
    expect(wall.r).toBeCloseTo(wall.g, 6);
    expect(wall.g).toBeCloseTo(wall.b, 6);
  });

  it('leaves a pane of a thing to be looked through, and water and a cloud a body', () => {
    const parts = build();
    const clear = (opacity: number) => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ color: 0x99aabb, transparent: true, opacity }));
    const [pane, water] = [clear(0.3), clear(0.8)];
    parts.subjects[2].root.add(pane, water);
    const undo = applyFlatLook({ scene: parts.scene, subjects: () => parts.subjects });
    const look = ({ material }: THREE.Mesh) => [(material as THREE.Material).transparent, (material as THREE.Material).opacity];
    expect(look(pane)).toEqual([true, 0.3]);
    expect(look(water)).toEqual([false, 1]);
    expect(look(parts.unlabelled)).toEqual([false, 1]);
    undo();
    expect(look(pane)).toEqual([true, 0.3]);
  });

  it('keeps a part marked as an accent lighter or darker than its subject, labelled or not, and puts it back', () => {
    // A face's eyes, teeth and the inside of its mouth: in one colour a face cannot be read.
    const parts = build();
    const teeth = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ color: 0xe4e4e8 }));
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ color: 0x242428 }));
    const eye = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ color: 0xececf0 }));
    teeth.userData[FLAT_ACCENT_KEY] = 'light';
    eye.userData[FLAT_ACCENT_KEY] = 'light';
    mouth.userData[FLAT_ACCENT_KEY] = 'dark';
    const brow = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ color: 0x55555d }));
    brow.userData[FLAT_ACCENT_KEY] = 'shade';
    parts.subjects[1].root.add(teeth, mouth, eye, brow);
    const plain = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ color: 0x242428 }));
    plain.userData[FLAT_ACCENT_KEY] = 'dark';
    parts.subjects[2].root.add(plain);
    const were = [teeth.material, mouth.material, plain.material, brow.material];

    const undo = applyFlatLook({ scene: parts.scene, subjects: () => parts.subjects });
    const lightness = (mesh: THREE.Mesh) => colourOf(mesh).getHSL({ h: 0, s: 0, l: 0 }).l;
    expect(lightness(teeth)).toBeGreaterThan(lightness(parts.labelledBody) + 0.2);
    expect(lightness(mouth)).toBeLessThan(lightness(parts.labelledBody) * 0.5);
    // A brow is darker than the face and lighter than an open mouth, and lies in the face's surface.
    expect(lightness(brow)).toBeLessThan(lightness(parts.labelledBody) * 0.75);
    expect(lightness(brow)).toBeGreaterThan(lightness(mouth));
    expect((brow.material as THREE.Material).polygonOffset).toBe(true);
    expect((mouth.material as THREE.Material).polygonOffset).toBe(false);
    expect(eye.material).toBe(teeth.material);
    expect(lightness(plain)).toBeLessThan(lightness(parts.unlabelled) * 0.5);
    // The body is still one colour.
    expect(colourOf(parts.labelledBody).getHexString()).toBe('d8453a');

    undo();
    expect([teeth.material, mouth.material, plain.material, brow.material]).toEqual(were);
  });

  it('lights evenly, with no fog, no sky ground and the scene own lights off', () => {
    const parts = build();
    applyFlatLook({ scene: parts.scene, subjects: () => parts.subjects });
    expect((parts.scene.background as THREE.Color).getHex()).toBe(FLAT_BACKGROUND);
    expect(parts.scene.fog).toBeNull();
    expect(parts.sun.visible).toBe(false);
    expect(parts.ground.visible).toBe(false);
    const added = parts.scene.children.filter((child) => (child as THREE.Light).isLight && child !== parts.sun);
    expect(added.map((light) => light.type).sort()).toEqual(['DirectionalLight', 'HemisphereLight']);
    expect(added.every((light) => !(light as THREE.DirectionalLight).castShadow)).toBe(true);
  });

  it('puts every material, light and background back', () => {
    const parts = build();
    const before = {
      background: parts.scene.background,
      fog: parts.scene.fog,
      children: [...parts.scene.children],
      materials: [parts.setWall, parts.labelledBody, parts.labelledHead, parts.unlabelled].map((mesh) => mesh.material),
    };
    applyFlatLook({ scene: parts.scene, subjects: () => parts.subjects })();
    expect(parts.scene.background).toBe(before.background);
    expect(parts.scene.fog).toBe(before.fog);
    expect(parts.scene.children).toEqual(before.children);
    expect([parts.setWall, parts.labelledBody, parts.labelledHead, parts.unlabelled].map((mesh) => mesh.material)).toEqual(before.materials);
    expect(parts.sun.visible).toBe(true);
    expect(parts.ground.visible).toBe(true);
  });
});
