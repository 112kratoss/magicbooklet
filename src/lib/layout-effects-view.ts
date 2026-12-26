// What of a layout comes and goes, drawn: subjects that appear and fade, and effects. Imports
// three.js, so only the studio's lazy chunk may import this (layout-studio-lazy-boundary.test.ts).
//
// The view calls it four times: when the layout changes, once a frame when everything stands where
// the shot has it, when the scene's own fog changes, and at the end. For a layout with neither
// times nor effects it makes nothing and touches no material, so such a layout is drawn as it was
// before there were any.
import * as THREE from 'three';

import type { LayoutEntity, LayoutScene, LayoutShot } from './layout-doc-limits';
import { BOLT_IN_FOG, FOG_COLOUR, FOG_HORIZON_M, SCENE_PARTICLES, effectBoundsAt, effectFollows, effectTimes, fogClarity, fogsTogether, type EffectHost, type EffectHosts, type LayoutEffect } from './layout-effects';
import { sceneHosts } from './layout-effects-hosts';
import { putSceneEffects } from './layout-effects-shape';
import { PRESENT_ENOUGH, entitiesInShot, presenceAt } from './layout-presence';
import { DEPTH_ONLY_KEY, FLAT_LOOK_KEY, SCENE_EFFECTS_NAME, SCENE_GROUND_NAME, SCENE_SKY_NAME, THERE_KEY, awayFrom, freeFlatLook, shapesOf } from './layout-view-looks';

/** Where the view has somebody at this moment: the root everything of theirs hangs under. */
export type RootOf = (entityId: string) => THREE.Object3D | null;

/** Nearer than this much there, 1 is 1: a fade that is over leaves no half-open material behind. */
export const WHOLE = 0.999;
export const GONE = 0.001;

interface Fade {
  root: THREE.Object3D;
  /** Each mesh, with the copy that fills the depth buffer before it. */
  parts: { mesh: THREE.Mesh; depth: THREE.Mesh; castShadow: boolean }[];
  /** What is drawn on them in lines, as on the skin of a face: it hides nothing. */
  lines: THREE.Line[];
}
interface MaterialBefore {
  transparent: boolean;
  opacity: number;
}

const wornBy = ({ material }: THREE.Mesh | THREE.Line): THREE.Material[] => (Array.isArray(material) ? material : [material]);
/** Whether three.js draws it with what can be seen through, after all that cannot. */
const seeThrough = (object: THREE.Object3D): boolean => {
  const { material } = object as { material?: THREE.Material | THREE.Material[] };
  return Array.isArray(material) ? material.some((one) => one.transparent) : material?.transparent === true;
};

/** The same shape in the same places, however many times over it is drawn: a crowd is a few meshes, with everybody a copy in each. */
function depthOf(mesh: THREE.Mesh, material: THREE.Material): THREE.Mesh {
  const copies = mesh as THREE.InstancedMesh;
  if (!copies.isInstancedMesh) return new THREE.Mesh(mesh.geometry, material);
  const depth = new THREE.InstancedMesh(mesh.geometry, material, 0);
  // The very matrices, not a copy of them: they move with the crowd.
  depth.instanceMatrix = copies.instanceMatrix;
  depth.count = copies.count;
  depth.boundingSphere = copies.boundingSphere;
  return depth;
}

/**
 * Fades a subject as one solid shape. A see-through body shows its arms through its chest and its
 * chest through its back, so its depth is drawn first, with no colour: then only the front of it is
 * left to draw, however little of it there is.
 *
 * The depth hides whatever is drawn after it, so it is drawn when everything solid already is: what
 * is behind somebody half there is the set and the people, not a hole. `putInOrder` sees to that,
 * and to several who fade, or who are behind glass, from the farthest to the nearest.
 */
class SubjectFades {
  private readonly fades = new WeakMap<THREE.Object3D, Fade>();
  /** Those who are neither whole nor gone. */
  private readonly half = new Set<Fade>();
  private readonly before = new WeakMap<THREE.Material, MaterialBefore>();
  private ordered: THREE.Object3D[] = [];
  /**
   * `transparent` only for its place in the order: after everything solid. A part's depth lies where
   * the part does: a hair in front for what is in the surface of another, as a brow is, and a hair
   * behind for the skin of a face, which has lines drawn on it.
   */
  private readonly depths = ([-1, 0, 1] as const).map((offset) => new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, polygonOffset: offset !== 0, polygonOffsetFactor: offset, polygonOffsetUnits: offset }));

  set(root: THREE.Object3D, amount: number): void {
    const whole = amount >= WHOLE;
    let fade = this.fades.get(root);
    if (!fade) {
      if (whole) return;
      fade = this.begin(root);
      this.fades.set(root, fade);
    }
    // The flat look puts other materials on for one frame, so what a mesh wears is read each time.
    for (const { mesh, depth, castShadow } of fade.parts) {
      const worn = wornBy(mesh);
      // Glass stays glass: with its depth drawn, what is behind it would be gone.
      const glass = this.isGlass(mesh);
      for (const material of worn) this.fadeMaterial(material, whole ? 1 : amount);
      const offset = worn.find((material) => material.polygonOffset)?.polygonOffsetFactor ?? 0;
      depth.material = this.depths[Math.sign(offset) + 1]!;
      depth.visible = !whole && !glass;
      mesh.castShadow = castShadow && amount >= PRESENT_ENOUGH;
    }
    for (const line of fade.lines) {
      line.userData[THERE_KEY] = whole ? 1 : amount;
      for (const material of wornBy(line)) this.fadeMaterial(material, whole ? 1 : amount);
    }
    if (whole || amount <= GONE) this.half.delete(fade);
    else this.half.add(fade);
  }

  /** Whether it could be seen through before anybody faded. */
  private isGlass(object: THREE.Mesh | THREE.Line): boolean {
    return wornBy(object).some((material) => (this.before.get(material) ?? material).transparent);
  }

  private begin(root: THREE.Object3D): Fade {
    const lines: THREE.Line[] = [];
    root.traverse((object) => {
      if ((object as THREE.Line).isLine) lines.push(object as THREE.Line);
    });
    return {
      root,
      lines,
      parts: shapesOf(root).map((mesh) => {
        const depth = depthOf(mesh, this.depths[1]);
        depth.userData[DEPTH_ONLY_KEY] = true;
        depth.raycast = () => {};
        depth.visible = false;
        mesh.add(depth);
        return { mesh, depth, castShadow: mesh.castShadow };
      }),
    };
  }

  private fadeMaterial(material: THREE.Material, amount: number): void {
    let before = this.before.get(material);
    if (!before) {
      if (amount === 1) return;
      before = { transparent: material.transparent, opacity: material.opacity };
      this.before.set(material, before);
    }
    const transparent = before.transparent || amount < 1;
    // three.js compiles an opaque material to ignore its opacity, so a change of kind is a new program.
    if (material.transparent !== transparent) {
      material.transparent = transparent;
      material.needsUpdate = true;
    }
    material.opacity = before.opacity * amount;
  }

  /**
   * For one drawing by this camera, the order of whatever can be seen through while somebody is half
   * there: from the farthest to the nearest, and of each who fades the depth before the colour, and
   * their own glass and lines last, which lie on the rest of them.
   * three.js orders by the middle of each mesh, which cannot say either. The places are between 0
   * and 1, so all that has an order of its own (the pale behind a fog, the handles) keeps it.
   */
  putInOrder(scene: THREE.Object3D, camera: THREE.Camera): void {
    this.putBack();
    for (const fade of this.half) if (!fade.root.parent) this.half.delete(fade);
    if (this.half.size === 0) return;
    const layers: { away: number; steps: THREE.Object3D[][] }[] = [];
    const taken = new Set<THREE.Object3D>();
    for (const { root, parts } of this.half) {
      if (!root.visible) continue;
      const own: THREE.Object3D[] = [];
      const onThem: THREE.Object3D[] = [];
      root.traverseVisible((object) => {
        taken.add(object);
        if (!object.userData[DEPTH_ONLY_KEY] && seeThrough(object)) (this.isGlass(object as THREE.Mesh) ? onThem : own).push(object);
      });
      layers.push({ away: awayFrom(camera, parts.map(({ mesh }) => mesh)), steps: [parts.map(({ depth }) => depth), own, onThem] });
    }
    scene.traverseVisible((object) => {
      if (object.renderOrder !== 0 || taken.has(object) || object.name === SCENE_GROUND_NAME || object.name === SCENE_SKY_NAME || !seeThrough(object)) return;
      layers.push({ away: awayFrom(camera, [object]), steps: [[object]] });
    });
    const steps = layers.sort((a, b) => b.away - a.away).flatMap((layer) => layer.steps);
    steps.forEach((objects, index) => {
      for (const object of objects) {
        if (object.renderOrder !== 0) continue;
        object.renderOrder = (index + 1) / (steps.length + 1);
        this.ordered.push(object);
      }
    });
  }

  putBack(): void {
    for (const object of this.ordered) object.renderOrder = 0;
    this.ordered = [];
  }

  dispose(): void {
    for (const depth of this.depths) depth.dispose();
  }
}

/** A shape whose underside is a little darker, so bits of one colour still read as round with no light on them. */
function shaded(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const normals = geometry.getAttribute('normal');
  const shades = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i++) {
    const shade = 0.7 + 0.3 * Math.min(1, Math.max(0, normals.getY(i) * 0.75 + 0.5));
    shades.fill(shade, i * 3, i * 3 + 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(shades, 3));
  return geometry;
}

/** The same shape with each corner kept once: three.js makes one for every triangle that meets there, and every copy of a shape pays for them all. */
function joined(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const positions = geometry.getAttribute('position');
  const found = new Map<string, number>();
  const kept: number[] = [];
  const order = Array.from({ length: positions.count }, (_, corner) => {
    const key = [positions.getX(corner), positions.getY(corner), positions.getZ(corner)].map((value) => Math.round(value * 1e4)).join();
    let at = found.get(key);
    if (at === undefined) {
      found.set(key, (at = kept.length));
      kept.push(corner);
    }
    return at;
  });
  const lean = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const was = geometry.getAttribute(name);
    if (was) lean.setAttribute(name, new THREE.BufferAttribute(new Float32Array(kept.flatMap((corner) => [was.getX(corner), was.getY(corner), was.getZ(corner)])), 3));
  }
  geometry.dispose();
  return lean.setIndex(order);
}

/** Many copies of one shape, written afresh each frame. */
class Bits {
  readonly mesh: THREE.InstancedMesh;
  count = 0;
  private readonly tone = new THREE.Color();

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, readonly most: number) {
    this.mesh = new THREE.InstancedMesh(geometry, material, most);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3).setUsage(THREE.DynamicDrawUsage);
    // Its own bounds are those of one bit at the origin.
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.mesh.count = 0;
  }

  begin(): void {
    this.count = 0;
  }

  /** One bit, `wide` across and `tall` along `along` (up, where nothing is said). */
  put(x: number, y: number, z: number, wide: number, tall: number, colour: number, frame: readonly number[] = UPRIGHT, toward?: THREE.Color, share = 0): void {
    if (this.count >= this.most) return;
    const m = this.mesh.instanceMatrix.array;
    const at = this.count * 16;
    m[at] = frame[0]! * wide;
    m[at + 1] = frame[1]! * wide;
    m[at + 2] = frame[2]! * wide;
    m[at + 4] = frame[3]! * tall;
    m[at + 5] = frame[4]! * tall;
    m[at + 6] = frame[5]! * tall;
    m[at + 8] = frame[6]! * wide;
    m[at + 9] = frame[7]! * wide;
    m[at + 10] = frame[8]! * wide;
    m[at + 12] = x;
    m[at + 13] = y;
    m[at + 14] = z;
    m[at + 15] = 1;
    this.tone.setHex(colour);
    if (toward && share > 0) this.tone.lerp(toward, share);
    this.tone.toArray(this.mesh.instanceColor!.array, this.count * 3);
    this.count++;
  }

  end(): void {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

const UPRIGHT: readonly number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];

const FRAME: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
let framed: { x: number; y: number; z: number } | null = null;
/** Three axes of one length with the second along `way`: the same array each time, and worked out once for bits that all lie one way. */
function frameAlong(way: { x: number; y: number; z: number }): readonly number[] {
  if (way === framed) return FRAME;
  framed = way;
  const far = Math.hypot(way.x, way.y, way.z) || 1;
  const [ux, uy, uz] = [way.x / far, way.y / far, way.z / far];
  // Square to it and level, or along x where it stands upright.
  const flat = Math.hypot(uz, ux);
  const [sx, sz] = flat > 1e-3 ? [uz / flat, -ux / flat] : [1, 0];
  FRAME[0] = sx;
  FRAME[1] = 0;
  FRAME[2] = sz;
  FRAME[3] = ux;
  FRAME[4] = uy;
  FRAME[5] = uz;
  FRAME[6] = -sz * uy;
  FRAME[7] = sz * ux - sx * uz;
  FRAME[8] = sx * uy;
  return FRAME;
}

/** Inside the depth the view draws to: the pale behind everything, past anything a layout holds near its camera. */
const BEHIND_M = 400;

/** How much a drawing of the effects may hold: the studio's and the clip's, or less for a small picture. */
export interface EffectRoom {
  puffs: number;
  rods: number;
  flakes: number;
  /** How round a puff is: 2 is 180 triangles, 1 is 80. */
  roundness: number;
  /** How much larger a puff is drawn, where there is room for few of them. */
  swell?: number;
}

/** The pools that hold what can be picked, or stand before somebody. A bolt's are its own, since the fog does not hide them. */
const SHAPED = ['puffs', 'rods', 'boltPuffs', 'boltRods'] as const;

/** The studio's own room, and a clip's. */
export const STUDIO_ROOM: EffectRoom = { ...SCENE_PARTICLES, roundness: 2 };

/** What is made only for a scene that has an effect. */
export class EffectBits {
  readonly root = new THREE.Group();
  private readonly puffs: Bits;
  private readonly rods: Bits;
  private readonly boltPuffs: Bits;
  private readonly boltRods: Bits;
  /** Whose the bits are: how many there were as each effect was done, in the order they were drawn. */
  private owners: ({ id: string } & Record<(typeof SHAPED)[number], number>)[] = [];
  private readonly flakes: Bits;
  readonly fog = new THREE.FogExp2(FOG_COLOUR, 0);
  /** Fog hides what is drawn, by its distance, and there is nothing drawn where the background shows. */
  private readonly behind = new THREE.Mesh(
    new THREE.SphereGeometry(BEHIND_M, 24, 12),
    new THREE.MeshBasicMaterial({ color: FOG_COLOUR, side: THREE.BackSide, transparent: true, depthWrite: false, fog: false, toneMapped: false }),
  );

  constructor(private readonly room: EffectRoom = STUDIO_ROOM) {
    const plain = (fog = true) => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog });
    this.puffs = new Bits(joined(shaded(new THREE.IcosahedronGeometry(1, room.roundness))), plain(), room.puffs);
    this.rods = new Bits(shaded(new THREE.CylinderGeometry(1, 1, 2, 10, 1)), plain(), room.rods);
    this.boltPuffs = new Bits(this.puffs.mesh.geometry, plain(false), room.puffs);
    this.boltRods = new Bits(this.rods.mesh.geometry, plain(false), room.rods);
    this.flakes = new Bits(joined(new THREE.OctahedronGeometry(1, 0)), new THREE.MeshBasicMaterial({ toneMapped: false }), room.flakes);
    this.root.name = SCENE_EFFECTS_NAME;
    this.behind.frustumCulled = false;
    this.behind.raycast = () => {};
    this.behind.renderOrder = -1;
    // Round whichever camera is drawing: the shot's, or the free view's.
    this.behind.onBeforeRender = (_renderer, _scene, camera) => {
      this.behind.matrixWorld.copyPosition(camera.matrixWorld);
    };
    this.root.add(this.puffs.mesh, this.rods.mesh, this.flakes.mesh, this.boltPuffs.mesh, this.boltRods.mesh, this.behind);
  }

  set fogColour(colour: THREE.Color) {
    this.fog.color.copy(colour);
    (this.behind.material as THREE.MeshBasicMaterial).color.copy(colour);
  }

  /** Draws the scene's effects at t, and says how thick its fog is. */
  draw(effects: readonly LayoutEffect[], t: number, camera: THREE.Vector3, hostOf: EffectHosts, density = fogOf(effects, t)): number {
    const pools = { puff: this.puffs, rod: this.rods, flake: this.flakes };
    const bolts = { puff: this.boltPuffs, rod: this.boltRods, flake: this.flakes };
    for (const pool of [...Object.values(pools), this.boltPuffs, this.boltRods]) pool.begin();
    this.owners = [];
    const { swell = 1 } = this.room;
    putSceneEffects(
      effects,
      t,
      { camera, hostOf },
      (kind, x, y, z, wide, tall, colour, along, bolt) => {
        const frame = along ? frameAlong(along) : UPRIGHT;
        if (!bolt) {
          const large = kind === 'puff' ? swell : 1;
          return pools[kind].put(x, y, z, wide * large, tall * large, colour, frame);
        }
        const clear = density > 0 ? fogClarity(density, Math.hypot(x - camera.x, y - camera.y, z - camera.z)) : 1;
        bolts[kind].put(x, y, z, wide, tall, colour, frame, this.fog.color, (1 - BOLT_IN_FOG) * (1 - clear));
      },
      (id) => this.owners.push({ id, puffs: this.puffs.count, rods: this.rods.count, boltPuffs: this.boltPuffs.count, boltRods: this.boltRods.count }),
      this.room,
    );
    for (const pool of [...Object.values(pools), this.boltPuffs, this.boltRods]) pool.end();
    this.behind.visible = density > 0;
    (this.behind.material as THREE.MeshBasicMaterial).opacity = 1 - fogClarity(density, FOG_HORIZON_M);
    return density;
  }

  /** Whose each puff and each bar is, as they were last drawn: each effect's end before `upTo`. Flakes are too small to hide anybody. */
  parts(): { mesh: THREE.InstancedMesh; parts: { id: string; upTo: number }[] }[] {
    return SHAPED.map((pool) => ({ mesh: this[pool].mesh, parts: this.owners.map((owner) => ({ id: owner.id, upTo: owner[pool] })) }));
  }

  /** The nearest effect under a ray, by its shape. Weather is everywhere, so it is not picked here. */
  pick(ray: THREE.Raycaster): { effectId: string; distance: number } | null {
    let nearest: { effectId: string; distance: number } | null = null;
    for (const upTo of SHAPED) {
      const pool = this[upTo];
      if (pool.count === 0) continue;
      // three.js keeps the bounds it first worked out, and the bits have moved since.
      pool.mesh.boundingSphere = null;
      const hits: THREE.Intersection[] = [];
      THREE.InstancedMesh.prototype.raycast.call(pool.mesh, ray, hits);
      for (const hit of hits) {
        const owner = this.owners.find((one) => (hit.instanceId ?? 0) < one[upTo]);
        if (owner && (!nearest || hit.distance < nearest.distance)) nearest = { effectId: owner.id, distance: hit.distance };
      }
    }
    return nearest;
  }

  dispose(): void {
    for (const pool of SHAPED) this[pool].dispose();
    this.flakes.dispose();
    this.behind.geometry.dispose();
    (this.behind.material as THREE.Material).dispose();
  }
}

/** How thick the fog of a scene's fog effects is at t, all together. */
export const fogOf = (effects: readonly LayoutEffect[], t: number): number =>
  fogsTogether(effects.filter((effect) => effect.kind === 'fog').map((effect) => effectBoundsAt(effect, t, () => null).fogDensity));

/** Where everybody is for the effects at t: at another time where the shot has them then, and now where the view has them, which may be in a hand. */
export const hostsAt = (t: number, entities: ReadonlyMap<string, LayoutEntity>, past: EffectHosts | null, rootOf: RootOf): EffectHosts => (id, at): EffectHost | null => {
  if (at !== undefined && Math.abs(at - t) > 1e-6) return past?.(id, at) ?? null;
  const entity = entities.get(id);
  const root = rootOf(id);
  return entity && root ? { entity, position: root.position, heading: root.rotation.y, posed: () => past?.(id, t)?.posed?.() ?? null } : null;
};

/** What a light of the studio does to a fog. */
export interface FogLight {
  /** How strong the light from everywhere is, and the sun or the moon. */
  ambient: number;
  sun: number;
  /** What is behind everything. */
  background: number;
}
/** How light a fog is in it: 1 by day and indoors, and a sixth or so by the light of the moon. */
const lightLevel = ({ ambient, sun }: FogLight): number => Math.min(1, (ambient + sun / 4) / 1.35) ** 2;
const WHITE_FOG = new THREE.Color(FOG_COLOUR);

export class LayoutTimedLayer {
  private fades: SubjectFades | null = null;
  private bits: EffectBits | null = null;
  private effects: readonly LayoutEffect[] = [];
  private duration = 0;
  private past: EffectHosts | null = null;
  private entities = new Map<string, LayoutEntity>();
  /** Everyone who comes and goes, and those who did, until they have been made whole again. */
  private timed = new Set<string>();
  private readonly there = new Map<string, number>();
  private sceneFog: THREE.Scene['fog'] = null;
  private readonly litFog = new THREE.Color(FOG_COLOUR);
  /** Never drawn: the room the chosen effect takes, for the selection's box and the gizmo to hold on to. */
  private readonly room = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  private chosen: string | null = null;
  /** Whether it was put round the chosen one: not round one that is never there in this shot. */
  private roomFits = false;
  private heldFrom: THREE.Vector3 | null = null;

  constructor(private readonly scene: THREE.Scene) {
    this.room.visible = false;
    this.room.raycast = () => {};
  }

  /** The layout changed. */
  sync(layoutScene: LayoutScene | null, shot: LayoutShot | null): void {
    const entities = layoutScene && shot ? entitiesInShot(layoutScene, shot) : (layoutScene?.entities ?? []);
    this.entities = new Map(entities.map((entity) => [entity.id, entity]));
    this.effects = layoutScene?.effects ?? [];
    this.duration = shot?.duration ?? 0;
    this.past = layoutScene && shot && this.effects.length > 0 ? sceneHosts(layoutScene, shot) : null;
    for (const entity of this.entities.values()) if (entity.presence) this.timed.add(entity.id);
    if (this.effects.length > 0 && !this.bits) {
      this.bits = new EffectBits();
      this.scene.add(this.bits.root);
      this.bits.root.add(this.room);
    }
  }

  /**
   * The fog the scene's own environment asks for, which an effect's fog stands in front of, and the
   * light an effect's fog is seen in: as dark as the night in the studio's own light. A clip is
   * evenly lit, and its fog is white.
   */
  setSceneFog(fog: THREE.Scene['fog'], light?: FogLight): void {
    this.sceneFog = fog;
    if (light) this.litFog.set(FOG_COLOUR).lerp(new THREE.Color(light.background), 1 - lightLevel(light));
    if (this.scene.fog !== this.bits?.fog || !this.bits) this.scene.fog = fog;
  }

  /** Puts everything of its own as it is at t. The subjects stand where they are at t already. */
  apply(t: number, camera: THREE.Vector3, rootOf: RootOf): void {
    for (const id of this.timed) {
      const presence = this.entities.get(id)?.presence;
      const amount = presenceAt(presence, t);
      this.there.set(id, amount);
      const root = rootOf(id);
      if (root) (this.fades ??= this.beginFades()).set(root, amount);
      if (!presence) {
        this.timed.delete(id);
        this.there.delete(id);
      }
    }
    if (!this.bits) return;
    const hostOf = hostsAt(t, this.entities, this.past, rootOf);
    const effects = this.heldFrom ? this.effects.map((effect) => (effect.id === this.chosen ? this.dragged(effect) : effect)) : this.effects;
    this.bits.fogColour = this.scene.userData[FLAT_LOOK_KEY] ? WHITE_FOG : this.litFog;
    const density = this.bits.draw(effects, t, camera, hostOf);
    if (!this.heldFrom) this.fitRoom(t, hostOf);
    this.bits.fog.density = density;
    if (density > 0) this.scene.fog = this.bits.fog;
    else if (this.scene.fog === this.bits.fog) this.scene.fog = this.sceneFog;
  }

  /** Only whoever draws knows its camera, and whoever fades is drawn in the order that camera has them. */
  private beginFades(): SubjectFades {
    const fades = new SubjectFades();
    this.scene.onBeforeRender = (_renderer, _scene, camera) => fades.putInOrder(this.scene, camera);
    this.scene.onAfterRender = () => fades.putBack();
    return fades;
  }

  /** The effect that is selected, or null. Its room is fitted the next time everything is put in its place. */
  choose(effectId: string | null): void {
    this.chosen = effectId;
    this.heldFrom = null;
    this.roomFits = false;
  }

  /** What stands for the chosen effect, or null for weather, which has no place. */
  get chosenRoom(): THREE.Object3D | null {
    return this.bits && this.roomFits && this.effects.some((effect) => effect.id === this.chosen && effect.at) ? this.room : null;
  }

  /** Whether the chosen effect has a place of its own to be dragged from: one that follows somebody goes where they go. */
  get chosenMoves(): boolean {
    return this.effects.some((effect) => effect.id === this.chosen && effect.at && !effectFollows(effect));
  }

  hold(): void {
    this.heldFrom = this.room.position.clone();
  }

  /** Lets go of the chosen effect, and says how far it was taken. */
  letGo(): { effectId: string; by: THREE.Vector3 } | null {
    const from = this.heldFrom;
    this.heldFrom = null;
    return from && this.chosen !== null ? { effectId: this.chosen, by: this.room.position.clone().sub(from) } : null;
  }

  pick(ray: THREE.Raycaster): { effectId: string; distance: number } | null {
    return this.bits?.pick(ray) ?? null;
  }

  private dragged(effect: LayoutEffect): LayoutEffect {
    if (!effect.at || 'entityId' in effect.at || !this.heldFrom) return effect;
    const by = this.room.position.clone().sub(this.heldFrom);
    return { ...effect, at: { x: effect.at.x + by.x, y: Math.max(0, effect.at.y + by.y), z: effect.at.z + by.z } };
  }

  private fitRoom(t: number, hostOf: EffectHosts): void {
    const effect = this.effects.find((candidate) => candidate.id === this.chosen);
    if (!effect?.at) return;
    // One that is not playing now, or whose host is away, is shown with the room it takes once it is there.
    const there = effectTimes(effect, this.duration, (id) => this.entities.get(id)?.presence);
    const box = effectBoundsAt(effect, t, hostOf).box ?? (there ? effectBoundsAt(effect, there.from + Math.min(1, (there.to - there.from) / 2), hostOf).box : null);
    this.roomFits = box !== null;
    if (!box) return;
    this.room.position.set(box.x, box.y, box.z);
    this.room.scale.set(box.halfWidth * 2, box.halfHeight * 2, (box.halfDepth ?? box.halfWidth) * 2);
    this.room.updateMatrixWorld();
  }

  /** Whether anything of a subject is there to be seen, or pressed. */
  shows(entityId: string): boolean {
    return (this.there.get(entityId) ?? 1) > GONE;
  }

  /** For a pass that is not a picture (depth, normals), which has no place for effects. Returns the undo. */
  standAside(): () => void {
    const root = this.bits?.root;
    if (!root) return () => {};
    root.visible = false;
    return () => {
      root.visible = true;
    };
  }

  dispose(): void {
    this.room.geometry.dispose();
    (this.room.material as THREE.Material).dispose();
    this.fades?.dispose();
    this.bits?.dispose();
    freeFlatLook(this.scene);
  }
}
