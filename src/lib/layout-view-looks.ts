// How the layout studio's 3D view is drawn: the renderer's settings and the two looks. Imports
// three.js, so only the studio's lazy chunk may import this (layout-studio-lazy-boundary.test.ts).
//
// Every renderer the studio makes is set up here and nowhere else. Upstream set tone mapping on its
// viewport (ACES at 1.45) and none on its export renderer, so an exported frame never matched what
// the editor showed. One function with one table cannot drift that way.
import * as THREE from 'three';

import { hasFace } from './layout-face';

/**
 * `editor`: lit, with shadows, for placing and moving things. `flat`: the layout clip's look, which
 * a video model reads as layout and takes no look from: no shadows, neutral tone mapping, even
 * light, a grey set, one solid colour per labelled subject.
 */
export type LayoutLook = 'editor' | 'flat';

export interface LayoutRendererSettings {
  shadows: boolean;
  shadowMapType: THREE.ShadowMapType;
  toneMapping: THREE.ToneMapping;
  toneMappingExposure: number;
  outputColorSpace: THREE.ColorSpace;
}

// PCFShadowMap, by name: three 0.187 no longer draws PCFSoftShadowMap (upstream's choice). It warns
// and substitutes this one, so asking for it outright is the same picture without the warning.
const RENDERER_SETTINGS: Record<LayoutLook, LayoutRendererSettings> = {
  editor: {
    shadows: true,
    shadowMapType: THREE.PCFShadowMap,
    toneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 1.45,
    outputColorSpace: THREE.SRGBColorSpace,
  },
  flat: {
    shadows: false,
    shadowMapType: THREE.PCFShadowMap,
    toneMapping: THREE.NeutralToneMapping,
    toneMappingExposure: 1,
    outputColorSpace: THREE.SRGBColorSpace,
  },
};

export function rendererSettings(look: LayoutLook): LayoutRendererSettings {
  return RENDERER_SETTINGS[look];
}

/** Sets a renderer up for a look. The only code that sets these five properties. */
export function configureRenderer(renderer: THREE.WebGLRenderer, look: LayoutLook): void {
  const settings = RENDERER_SETTINGS[look];
  renderer.shadowMap.enabled = settings.shadows;
  renderer.shadowMap.type = settings.shadowMapType;
  renderer.toneMapping = settings.toneMapping;
  renderer.toneMappingExposure = settings.toneMappingExposure;
  renderer.outputColorSpace = settings.outputColorSpace;
}

/** Names the view gives the few things at the scene's root that are part of the picture. */
export const SCENE_GROUND_NAME = '__ground';
export const SCENE_SKY_NAME = '__sky';
export const SCENE_SUN_TARGET_NAME = '__sunTarget';
/** The one group that holds the effects of a layout: fire, smoke, weather (layout-effects-view.ts). */
export const SCENE_EFFECTS_NAME = '__effects';
/** A mesh's `userData` key: it fills the depth buffer for a subject that is fading, and has no colour in any look. */
export const DEPTH_ONLY_KEY = 'layoutDepthOnly';
/** On the scene's `userData` while it wears the flat look. */
export const FLAT_LOOK_KEY = 'layoutFlatLook';
/** The one group that holds every editor aid: grid, marks, paths, camera body, selection, gizmo. */
export const SCENE_AIDS_NAME = '__aids';

const PICTURE_ROOT_NAMES = new Set([SCENE_GROUND_NAME, SCENE_SKY_NAME, SCENE_SUN_TARGET_NAME, SCENE_EFFECTS_NAME]);

/** Whether a child of the scene's root belongs in an exported frame. */
export function isPictureRoot(child: THREE.Object3D): boolean {
  return (
    child.userData?.entityId !== undefined || PICTURE_ROOT_NAMES.has(child.name) || (child as THREE.Light).isLight === true
  );
}

/**
 * Hides, for one clean frame, every child of the scene's root that is not part of the picture, and
 * returns the undo. An allow-list on purpose: the view already hides its aids group, and this is
 * what keeps an aid someone adds to the root next year out of a creator's clip too. (Upstream's
 * extra selection boxes were at the root and reached exported frames.)
 */
export function guardCleanPass(scene: THREE.Scene): () => void {
  const hidden: THREE.Object3D[] = [];
  for (const child of scene.children) {
    if (child.visible && !isPictureRoot(child)) {
      child.visible = false;
      hidden.push(child);
    }
  }
  return () => {
    for (const child of hidden) child.visible = true;
  };
}

export const FLAT_BACKGROUND = 0xc9ccd2;
/** A subject with no label: present in the layout, and not one the prompt will name. */
export const FLAT_UNLABELLED_SUBJECT = 0x7d8188;

export interface FlatLookSubject {
  root: THREE.Object3D;
  assetId: string;
  /** The subject's label colour, or null when it has no label. */
  labelColor: string | null;
}

export interface FlatLookTarget {
  scene: THREE.Scene;
  subjects(): Iterable<FlatLookSubject>;
}

/**
 * Puts the scene in the flat look and returns the undo. The renderer is set up separately, with
 * `configureRenderer(renderer, 'flat')`.
 *
 * - The set (an `env.*` entity) keeps each surface's own lightness as a grey.
 * - A labelled subject is its label's colour, all of it.
 * - An unlabelled subject is one mid grey.
 * - A part marked as an accent (`FLAT_ACCENT_KEY`: a face's eyes, brows, lips, teeth and inner mouth)
 *   is its subject's colour lightened or darkened, so a face still reads when it is one colour.
 * - A part of a built thing that was given a colour (`FLAT_OWN_COLOUR_KEY`) keeps it.
 * - Light is even: a flat hemisphere and a weak key, so planes still separate and nothing is dark.
 * - No sky, no fog, no shadow-catching ground.
 * - Effects are left as they are: they have no light on them and their own fixed colours, and the
 *   fog of a fog effect is put back by the view as it draws the frame.
 */
/** A mesh's `userData` key that marks it as an accent of its subject in the flat look: 'light', 'dark', or 'shade' between dark and the subject. */
export const FLAT_ACCENT_KEY = 'layoutFlatAccent';
export type FlatAccent = 'light' | 'dark' | 'shade';
/**
 * A part's `userData` key for what it does before it is drawn: told the camera, and how many pixels
 * high the page is. The studio's renderer asks through three.js's `onBeforeRender`; the server's
 * pictures, which have no renderer, ask here.
 */
export const BEFORE_DRAWN_KEY = 'layoutBeforeDrawn';
export type BeforeDrawn = (camera: THREE.Camera, pixelsHigh: number) => void;
/** A part's `userData` key for how much of its subject is there, 0 to 1, while the studio fades them: a part that sets its own opacity before it is drawn takes that share of it. */
export const THERE_KEY = 'layoutThere';
const FLAT_ACCENT_TOWARD: Record<FlatAccent, { color: number; share: number }> = {
  light: { color: 0xffffff, share: 0.78 },
  dark: { color: 0x000000, share: 0.8 },
  shade: { color: 0x000000, share: 0.6 },
};
/** A mesh's `userData` key holding the colour its maker gave it, which the flat look keeps. */
export const FLAT_OWN_COLOUR_KEY = 'layoutOwnColour';

interface FlatPart {
  mesh: THREE.Mesh;
  root: THREE.Object3D;
  labelColor: string | null;
  /** The set: each surface in its own grey, where a subject is one colour. */
  isSet: boolean;
  /** Has a face, with lines drawn on its skin: as in the editor, the skin lies a hair behind them. */
  faced: boolean;
  accent: FlatAccent | null;
  /** The colour the part was built in, where it keeps that whatever the subject's is. */
  own: string | null;
  /** Looked through, as a window of the set is: the panes of a bus shelter. Water and a cloud are a body. */
  isPane: boolean;
}

/** What is no more solid than this is a pane. */
const PANE = 0.5;
const isPane = (worn: THREE.Material | THREE.Material[]): boolean => !Array.isArray(worn) && worn.transparent && worn.opacity <= PANE;

/**
 * What a scene's meshes wear in the flat look, one a mesh, kept from one frame to the next while the
 * same meshes stand there in the same order. three.js draws what is opaque in the order its
 * materials were made, so all of them are made again together when anything comes or goes: the same
 * layout is the same picture however it was arrived at.
 */
const flatMaterials = new WeakMap<THREE.Scene, { parts: readonly FlatPart[]; materials: readonly THREE.MeshLambertMaterial[] }>();

/** Lets go of what the flat look keeps for a scene that is drawn no more. */
export function freeFlatLook(scene: THREE.Scene): void {
  for (const material of new Set(flatMaterials.get(scene)?.materials)) material.dispose();
  flatMaterials.delete(scene);
}

function flatMaterialsOf(scene: THREE.Scene, parts: readonly FlatPart[]): readonly THREE.MeshLambertMaterial[] {
  const kept = flatMaterials.get(scene);
  if (kept?.parts.length === parts.length && kept.parts.every((part, index) => part.mesh === parts[index]!.mesh && part.root === parts[index]!.root)) return kept.materials;
  freeFlatLook(scene);
  // One for all of a subject, and one for each kind of accent on it.
  const ofSubject = new Map<string, THREE.MeshLambertMaterial>();
  const materials = parts.map(({ root, isSet, faced, accent, own, isPane: pane }) => {
    if (isSet) return new THREE.MeshLambertMaterial();
    const key = `${root.uuid} ${accent ?? own}${pane ? ' pane' : ''}`;
    let material = ofSubject.get(key);
    if (!material) {
      material = new THREE.MeshLambertMaterial(
        accent === null
          ? faced
            ? { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }
            : {}
          : {
              side: THREE.DoubleSide,
              // A shade lies in the very surface it marks, as a brow does. The others stand clear of it.
              polygonOffset: accent === 'shade',
              polygonOffsetFactor: -1,
              polygonOffsetUnits: -1,
            },
      );
      ofSubject.set(key, material);
    }
    return material;
  });
  flatMaterials.set(scene, { parts, materials });
  return materials;
}

/** Gives a kept material the look it has in this frame, before anything fades it. */
function paintFlat(material: THREE.MeshLambertMaterial, { labelColor, isSet, accent, own, isPane: pane }: FlatPart, worn: THREE.Material | THREE.Material[]): void {
  let transparent = false;
  let opacity = 1;
  if (isSet) {
    const source = (Array.isArray(worn) ? worn[0] : worn) as THREE.MeshLambertMaterial;
    const hsl = { h: 0, s: 0, l: 0 };
    (source.color ?? new THREE.Color(0x999999)).getHSL(hsl);
    material.color.setHSL(0, 0, Math.min(0.85, hsl.l * 1.05));
    ({ transparent, opacity } = source);
  } else {
    material.color.set((accent === null ? own : null) ?? labelColor ?? FLAT_UNLABELLED_SUBJECT);
    if (accent !== null) material.color.lerp(new THREE.Color(FLAT_ACCENT_TOWARD[accent].color), FLAT_ACCENT_TOWARD[accent].share);
    if (pane) ({ transparent, opacity } = worn as THREE.Material);
  }
  if (material.transparent !== transparent) {
    material.transparent = transparent;
    material.needsUpdate = true;
  }
  material.opacity = opacity;
}

export function applyFlatLook(target: FlatLookTarget): () => void {
  const { scene } = target;
  const undo: (() => void)[] = [];

  const background = scene.background;
  const fog = scene.fog;
  scene.background = new THREE.Color(FLAT_BACKGROUND);
  scene.fog = null;
  scene.userData[FLAT_LOOK_KEY] = true;
  undo.push(() => {
    delete scene.userData[FLAT_LOOK_KEY];
    scene.background = background;
    scene.fog = fog;
  });

  const lights: THREE.Light[] = [];
  scene.traverse((object) => {
    if ((object as THREE.Light).isLight) lights.push(object as THREE.Light);
  });
  const lightsWere = lights.map((light) => light.visible);
  for (const light of lights) light.visible = false;
  const hemisphere = new THREE.HemisphereLight(0xffffff, 0xffffff, 2.2);
  const key = new THREE.DirectionalLight(0xffffff, 0.9);
  key.position.set(0.4, 1, 0.6);
  scene.add(hemisphere, key);
  undo.push(() => {
    scene.remove(hemisphere, key);
    hemisphere.dispose();
    key.dispose();
    lights.forEach((light, index) => {
      light.visible = lightsWere[index];
    });
  });

  for (const name of [SCENE_GROUND_NAME, SCENE_SKY_NAME]) {
    const object = scene.getObjectByName(name);
    if (!object) continue;
    const was = object.visible;
    object.visible = false;
    undo.push(() => {
      object.visible = was;
    });
  }

  const parts: FlatPart[] = [];
  for (const { root, assetId, labelColor } of target.subjects()) {
    const isSet = assetId.startsWith('env.');
    const faced = hasFace(assetId);
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData[DEPTH_ONLY_KEY]) return;
      const accent = mesh.userData[FLAT_ACCENT_KEY] as FlatAccent | undefined;
      const own = mesh.userData[FLAT_OWN_COLOUR_KEY] as string | undefined;
      parts.push({ mesh, root, labelColor, isSet, faced, accent: accent && Object.prototype.hasOwnProperty.call(FLAT_ACCENT_TOWARD, accent) ? accent : null, own: isSet ? null : (own ?? null), isPane: !isSet && isPane(mesh.material) });
    });
  }
  const materials = flatMaterialsOf(scene, parts);
  const worn = parts.map(({ mesh }) => mesh.material);
  parts.forEach((part, index) => {
    paintFlat(materials[index]!, part, worn[index]!);
    part.mesh.material = materials[index]!;
  });
  undo.push(() => {
    parts.forEach(({ mesh }, index) => {
      mesh.material = worn[index]!;
    });
  });

  return () => {
    for (const step of undo.reverse()) step();
  };
}

/*
 * The order in which whoever fades, and whatever can be seen through while somebody does, is laid
 * over what is behind it. The studio's view and what the server draws both take it from here, since
 * a clip is the same clip whoever makes it: somebody laid after one who stands before them is lost
 * behind them.
 */
const middle = new THREE.Vector3();
const places = new THREE.Matrix4();

/**
 * Where the middle of a shape is on its own axes; of a crowd, each of whom is a copy in it, the mean of
 * where they all are. An effect's bits are copies too, all over the scene, and have no middle to go by.
 */
function middleOf(shape: THREE.Object3D): THREE.Vector3 {
  const { geometry } = shape as { geometry?: THREE.BufferGeometry };
  if (geometry && !geometry.boundingSphere) geometry.computeBoundingSphere();
  middle.copy(geometry?.boundingSphere?.center ?? middle.set(0, 0, 0));
  const { isInstancedMesh, frustumCulled, count, instanceMatrix } = shape as THREE.InstancedMesh;
  if (!isInstancedMesh || !frustumCulled || count === 0) return middle;
  // The mean of the places of all is the place by the mean of all, and there are thousands in a crowd.
  const mean = places.elements.fill(0);
  for (let at = 0; at < count * 16; at++) mean[at % 16]! += instanceMatrix.array[at]! / count;
  return middle.applyMatrix4(places);
}

/** The shapes somebody is made of, without those that only hide what is behind them. */
export function shapesOf(root: THREE.Object3D): THREE.Mesh[] {
  const shapes: THREE.Mesh[] = [];
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh && !object.userData[DEPTH_ONLY_KEY]) shapes.push(object as THREE.Mesh);
  });
  return shapes;
}

/**
 * How far before this camera some shapes are, taken together: the mean of the middles of each. Not
 * their farthest or nearest point: a car that points at the camera is no farther than its middle
 * from whoever stands beside its boot. What is farthest is laid first.
 */
export function awayFrom(camera: THREE.Camera, shapes: readonly THREE.Object3D[]): number {
  let sum = 0;
  for (const shape of shapes) sum -= middleOf(shape).applyMatrix4(shape.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z;
  return sum / Math.max(1, shapes.length);
}
