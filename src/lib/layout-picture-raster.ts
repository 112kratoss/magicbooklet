/**
 * Draws a three.js scene into bytes with no GPU: what makes a picture of a layout possible on the
 * server. three.js builds the models and turns them; only its renderer needs WebGL, and this is a
 * renderer of ours in its place: every triangle, nearest surface first, at a few samples a pixel.
 *
 * It draws what the studio's clip look is made of, and is held to that by a browser test which
 * compares the two pixel by pixel: Lambert surfaces under a hemisphere light of one colour and
 * directional lights, white all of them, unlit surfaces, neutral tone mapping, sRGB out. Lines,
 * points, instances, see-through and glowing materials are drawn too, so that what is added to the
 * studio appears here without a change. Not drawn: textures, shadows, sprites (a sprite is a
 * label's), a scene's own fog, and a shader's own effect, for which its surface is drawn in its colour or a grey.
 *
 * Two things of three.js are not here, since no model of the studio's has them: a mirrored model's
 * faces the right way out, and the other light on the back of a double-sided surface.
 *
 * It also says how much of each subject is in the frame and what is in front of it, which nothing
 * that reads the document alone can tell.
 *
 * What a picture costs is added up before a sample of it is drawn, so whoever asks can say how much
 * it may cost (`budget`). Over that it is drawn coarser, and past the coarsest it is refused. Work
 * is counted and never timed: the same picture is the same bytes on a slow machine and a busy one.
 */
import * as THREE from 'three';

import { BEFORE_DRAWN_KEY, awayFrom, shapesOf, type BeforeDrawn } from './layout-view-looks';

/** Something in the scene that is named in a picture: every mesh under `root` is its. */
export interface PictureSubject {
  id: string;
  root: THREE.Object3D;
}

/**
 * Copies of one shape that hide what is behind them and are no subject's: what smoke and fire are made
 * of. They are never measured or named, only told of as what stands in front of a subject.
 */
export interface PictureVeil {
  mesh: THREE.InstancedMesh;
  /** Whose the copies are, in the mesh's order: each one's end before `upTo`. */
  parts: readonly { id: string; upTo: number }[];
}

/** A fog by distance, three.js's `FogExp2`, laid over what is drawn. For a perspective camera. */
export interface PictureHaze {
  id: string;
  density: number;
  colour: THREE.Color;
  /** How far off the background counts as, metres: it has no distance of its own. */
  horizonM: number;
  /** Farther than this there is nothing left to see of anybody, metres. */
  losesAtM: number;
  /** Whose shapes it is not laid over: their colours are what it leaves of them already. */
  seenThrough?: ReadonlySet<string>;
}

export interface SubjectCoverage {
  /** The frame's rectangle its whole outline fills, hidden parts too, 0..1 from the top left. */
  box: { left: number; top: number; right: number; bottom: number };
  /** Share of the frame its whole outline fills, 0..1. */
  covers: number;
  /** Share of that outline with something else in front, 0..1. */
  hidden: number;
  /** What is in front of it, the most first, each with its share of the outline. */
  hiddenBy: { id: string; share: number }[];
  /** About how much of the whole of it is inside the frame, 0..1: by its box on the page, 0 where that passes the camera. */
  within: number;
}

/** A picture that would cost more than was allowed for it, however coarsely it is drawn. */
export class PictureOverBudget extends Error {
  constructor(readonly work: number) {
    super(`The picture would take ${Math.round(work)} of work.`);
    this.name = 'PictureOverBudget';
  }
}

export interface PictureFrame {
  width: number;
  height: number;
  /** Three bytes a pixel, top row first. */
  rgb: Uint8Array;
  /** By subject id: every subject any part of which falls in the frame, whatever hides it. Empty where it was not asked for. */
  subjects: Map<string, SubjectCoverage>;
  /** Drawn with fewer samples than were asked for, to stay within its budget. */
  coarse: boolean;
  /** What it cost, in samples visited. */
  work: number;
}

export interface PictureRequest {
  scene: THREE.Scene;
  subjects: readonly PictureSubject[];
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  width: number;
  height: number;
  /** Samples along each side of a pixel. Default 2, which is four a pixel. */
  samples?: number;
  /** Draws the ground at height 0 where nothing else is: a paler sky, a horizon and a line each metre. */
  floor?: boolean;
  /**
   * Leaves out the parts of these subjects that hang wholly above a height, metres: a set seen from
   * above with its ceiling off. A wall reaches the floor, so its top stays and draws the room.
   */
  cutAbove?: { height: number; ids: ReadonlySet<string> };
  /** The most work it may be, in samples visited (`PictureFrame.work`). None by default. */
  budget?: number;
  /** Whether it may be drawn coarser to stay within that. Default true. */
  mayBeCoarse?: boolean;
  /** Only what it would cost (`PictureFrame.work`), for a small part of that: nothing is drawn, and nobody is looked for. */
  measureOnly?: boolean;
  /** Whether to say how much of each subject is seen (`PictureFrame.subjects`). Default true. */
  coverage?: boolean;
  /** Whether there is to be a picture at all. Without, `rgb` is empty and only what is seen of whom is worked out, for about a quarter less. Default true. */
  colours?: boolean;
  veils?: readonly PictureVeil[];
  haze?: PictureHaze | null;
  /**
   * Subjects who are neither whole nor gone, by how much of them is there, 0 to 1. Each is laid over
   * what is behind them as one, so that nobody's far arm shows through their chest.
   */
  fades?: ReadonlyMap<string, number>;
  /** Of a mesh drawn many times over, the copies that are not to be drawn: those at the places where this is 1. */
  leftOut?: ReadonlyMap<THREE.Object3D, Uint8Array>;
}

const SHADES = 256;
const UNKNOWN_SURFACE = new THREE.Color(0x8a8a92);
/** A see-through surface at least this solid hides what is behind it: a cloud does, a window does not. */
const VEIL = 0.7;
/** The coarser grids a picture over its budget is drawn on, as shares of the one asked for. */
const COARSER = [1, 1 / 2, 1 / 4, 1 / 8] as const;
/** A line lies on the surface it outlines: a hair nearer, so it is not lost in it. */
const LINE_NEARER = 1.0005;
/** And what a material's offset paints on a surface, as brows are on a face, a hair nearer than its lines. */
const PAINT_NEARER = 1.001;
/** What a row and a triangle cost beside their samples, in samples. */
const ROW_COST = 4;
const TRIANGLE_COST = 12;
/** The floor aid's three tones, sRGB 0..255. */
const SKY_TONE = 226;
const FLOOR_TONE = 200;
const FLOOR_LINE_TONE = 176;

const toByte = (linear: number): number => {
  const c = Math.min(1, Math.max(0, linear));
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
};

/** three.js's NeutralToneMapping at exposure 1, then sRGB bytes (as fractions, so averaging keeps them). */
function toneToBytes(r: number, g: number, b: number, out: Float32Array, at: number): void {
  const start = 0.8 - 0.04;
  const least = Math.min(r, g, b);
  const offset = least < 0.08 ? least - 6.25 * least * least : 0.04;
  r -= offset;
  g -= offset;
  b -= offset;
  const peak = Math.max(r, g, b);
  if (peak >= start) {
    const d = 1 - start;
    const newPeak = 1 - (d * d) / (peak + d - start);
    const scale = newPeak / peak;
    const mix = 1 - 1 / (0.15 * (peak - newPeak) + 1);
    r = r * scale + (newPeak - r * scale) * mix;
    g = g * scale + (newPeak - g * scale) * mix;
    b = b * scale + (newPeak - b * scale) * mix;
  }
  out[at] = toByte(r);
  out[at + 1] = toByte(g);
  out[at + 2] = toByte(b);
}

/** The scene's lights as this draws them: one even level, and keys from a direction. */
interface Light {
  even: number;
  keys: { direction: THREE.Vector3; level: number }[];
  /** The most light a surface can have: what the shade levels are spread over. */
  most: number;
}

function lightOf(scene: THREE.Scene): Light {
  const light: Light = { even: 0, keys: [], most: 0 };
  scene.traverseVisible((object) => {
    if (object instanceof THREE.HemisphereLight || object instanceof THREE.AmbientLight) light.even += object.intensity;
    if (object instanceof THREE.DirectionalLight && object.intensity > 0) {
      const from = new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);
      const to = new THREE.Vector3().setFromMatrixPosition(object.target.matrixWorld);
      light.keys.push({ direction: from.sub(to).normalize(), level: object.intensity });
    }
  });
  light.most = Math.max(1e-6, light.keys.reduce((sum, key) => sum + key.level, light.even));
  return light;
}

/** What the shade of a surface is: the light on it, a grey of its own that changes from corner to corner, or none, for one that is one colour all over. */
type Shading = 'light' | 'grey' | 'none';

/** A colour with how it takes light, resolved to bytes a shade at a time as shades are met. */
class Palette {
  private readonly byKey = new Map<string, number>();
  private size = 0;
  private table = new Float32Array(0);

  constructor(private readonly most: number) {}

  /** `toned`: whether it goes through the page's tone mapping, as all does but what says it does not. */
  of(colour: THREE.Color, shading: Shading, glow: THREE.Color | null, toned: boolean): number {
    const glows = glow ? [glow.r, glow.g, glow.b] : [0, 0, 0];
    const key = `${colour.r},${colour.g},${colour.b},${shading},${toned},${glows.join()}`;
    const known = this.byKey.get(key);
    if (known !== undefined) return known;
    const index = this.size++;
    this.byKey.set(key, index);
    const table = new Float32Array(this.size * SHADES * 3);
    table.set(this.table);
    for (let shade = 0; shade < SHADES; shade++) {
      // Lambert: a surface gives back its colour over pi of the light that falls on it.
      const share = shade / (SHADES - 1);
      const level = shading === 'light' ? (share * this.most) / Math.PI : shading === 'grey' ? share : 1;
      const [r, g, b] = [colour.r * level + glows[0]!, colour.g * level + glows[1]!, colour.b * level + glows[2]!];
      const at = (index * SHADES + shade) * 3;
      if (toned) toneToBytes(r, g, b, table, at);
      else table.set([toByte(r), toByte(g), toByte(b)], at);
    }
    this.table = table;
    return index;
  }

  /** Where in `bytes` a surface of this colour at this shade has its three values. */
  at(index: number, shade: number): number {
    return (index * SHADES + shade) * 3;
  }

  get bytes(): Float32Array {
    return this.table;
  }
}

/** What is drawn in one go: a run of one object's triangles, lines or points in one material. */
interface Run {
  kind: 'triangles' | 'lines' | 'points';
  /** 0 for what is nobody's, else one more than the subject's place in the list. */
  owner: number;
  /** Corners as x and y in samples, nearness (larger is nearer), and shade 0..1 over w and 1 over w. */
  corners: Float32Array;
  /** Vertex numbers, three a triangle, two a line, one a point. */
  order: Uint32Array;
  /** A palette entry a primitive, or one for all of them. */
  colours: Uint16Array | number;
  side: THREE.Side;
  opacity: number;
  adds: boolean;
  hides: boolean;
  /** Solid enough to count as in front of what is behind it. */
  covers: boolean;
  /** For points: how wide, in samples. */
  size: number;
  /** For see-through things: the farthest is drawn first. */
  far: number;
  rank: number;
}

/** Numbers kept for a corner, both before it is put on the page and after. */
const FIELDS = 5;

type Drawable = THREE.Mesh | THREE.Line | THREE.Points;

const isDrawable = (object: THREE.Object3D): object is Drawable =>
  (object as THREE.Mesh).isMesh === true || (object as THREE.Line).isLine === true || (object as THREE.Points).isPoints === true;

/** The colour a material that is not one of the plain ones is drawn in: one it names, or a grey. */
function surfaceColour(material: THREE.Material): THREE.Color {
  const own = (material as THREE.MeshLambertMaterial).color;
  if (own instanceof THREE.Color) return own;
  const uniforms = (material as THREE.ShaderMaterial).uniforms ?? {};
  for (const uniform of Object.values(uniforms)) if (uniform?.value instanceof THREE.Color) return uniform.value;
  return UNKNOWN_SURFACE;
}

/** Whether a material is drawn at its own colour whatever the light. */
const isUnlit = (material: THREE.Material): boolean =>
  material instanceof THREE.MeshBasicMaterial ||
  material instanceof THREE.LineBasicMaterial ||
  material instanceof THREE.PointsMaterial ||
  material instanceof THREE.ShaderMaterial;

const greys = new WeakMap<object, Float32Array | null>();
/** The colours of a shape's corners where every one of them is a grey, 0 to 1: a shade like the light's, that changes evenly from corner to corner. Null for any other. */
function greysOf(colours: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array | null {
  let found = greys.get(colours);
  if (found === undefined) {
    found = Float32Array.from({ length: colours.count }, (_, at) => colours.getX(at));
    if (found.some((grey, at) => grey < 0 || grey > 1 || colours.getY(at) !== grey || colours.getZ(at) !== grey)) found = null;
    greys.set(colours, found);
  }
  return found;
}

class RunMaker {
  readonly runs: Run[] = [];
  private readonly toClip = new THREE.Matrix4();
  private readonly model = new THREE.Matrix4();
  private readonly turn = new THREE.Matrix3();
  private readonly point = new THREE.Vector4();
  private readonly normal = new THREE.Vector3();
  private readonly viewAll: THREE.Matrix4;
  private readonly frustum = new THREE.Frustum();
  private readonly sphere = new THREE.Sphere();
  private readonly bounds = new THREE.Box3();
  private readonly perspective: boolean;
  /** What each primitive of a shape with colours of its own is in the palette, by the shape and what it is tinted: many copies share both. */
  private readonly tones = new Map<string, Map<number, number>>();
  /** By owner, the rectangle its whole box fills on the page, -1..1 across what is in the frame; null once any of it is behind the camera. */
  readonly reach = new Map<number, { left: number; right: number; bottom: number; top: number } | null>();

  constructor(
    camera: PictureRequest['camera'],
    private readonly wide: number,
    private readonly high: number,
    private readonly samples: number,
    private readonly light: Light,
    private readonly palette: Palette,
    private readonly coloured: boolean,
    /** Whose each copy of these is, where it is not the owner its mesh hangs under. */
    private readonly ownerOfCopy: ReadonlyMap<THREE.Object3D, (index: number) => number>,
    private readonly leftOut: PictureRequest['leftOut'],
  ) {
    this.viewAll = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewAll);
    this.perspective = (camera as THREE.PerspectiveCamera).isPerspectiveCamera === true;
  }

  /**
   * The least an object's triangles cost, before a corner of one is made: those of the parts that are
   * in the frame and wholly in front of the camera, every one of which is drawn. Making the corners of
   * a scene that is then refused takes longer than drawing one that is not.
   */
  leastCost(object: Drawable): number {
    if (!(object as THREE.Mesh).isMesh) return 0;
    const geometry = object.geometry as THREE.BufferGeometry;
    const positions = geometry.getAttribute('position');
    if (!positions || positions.count === 0 || Array.isArray(object.material) || !object.material.visible || object.material.opacity <= 0) return 0;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const instanced = object as unknown as THREE.InstancedMesh;
    const near = this.frustum.planes[5]!;
    const leftOut = this.leftOut?.get(object);
    let whole = 0;
    for (let index = 0; index < (instanced.isInstancedMesh ? instanced.count : 1); index++) {
      if (leftOut?.[index]) continue;
      if (instanced.isInstancedMesh) instanced.getMatrixAt(index, this.model);
      else this.model.identity();
      this.sphere.copy(geometry.boundingSphere!).applyMatrix4(this.model.premultiply(object.matrixWorld));
      if (this.frustum.intersectsSphere(this.sphere) && near.distanceToPoint(this.sphere.center) >= this.sphere.radius) whole++;
    }
    const { start, count } = geometry.drawRange;
    const corners = Math.min(geometry.getIndex()?.count ?? positions.count, start + count) - Math.max(0, start);
    return whole * Math.max(0, Math.floor(corners / 3)) * TRIANGLE_COST;
  }

  add(object: Drawable, owner: number, cut: number | null): void {
    const geometry = object.geometry as THREE.BufferGeometry;
    const positions = geometry.getAttribute('position');
    if (!positions || positions.count === 0) return;
    const instanced = object as unknown as THREE.InstancedMesh;
    if (instanced.isInstancedMesh === true) {
      const tint = new THREE.Color();
      const whose = this.ownerOfCopy.get(object);
      const leftOut = this.leftOut?.get(object);
      for (let index = 0; index < instanced.count; index++) {
        if (leftOut?.[index]) continue;
        instanced.getMatrixAt(index, this.model);
        this.model.premultiply(object.matrixWorld);
        if (instanced.instanceColor) instanced.getColorAt(index, tint);
        this.addPlaced(object, geometry, whose ? whose(index) : owner, cut, instanced.instanceColor ? tint : null);
      }
      return;
    }
    this.model.copy(object.matrixWorld);
    this.addPlaced(object, geometry, owner, cut, null);
  }

  private addPlaced(object: Drawable, geometry: THREE.BufferGeometry, owner: number, cut: number | null, tint: THREE.Color | null): void {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (cut !== null && geometry.boundingBox && this.bounds.copy(geometry.boundingBox).applyMatrix4(this.model).min.y > cut) return;
    if (owner > 0 && geometry.boundingBox) this.reachOf(owner, geometry.boundingBox);
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    if (geometry.boundingSphere) {
      this.sphere.copy(geometry.boundingSphere).applyMatrix4(this.model);
      if (!this.frustum.intersectsSphere(this.sphere)) return;
    }
    const kind = (object as THREE.Mesh).isMesh ? 'triangles' : (object as THREE.Line).isLine ? 'lines' : 'points';
    const index = geometry.getIndex();
    const count = index ? index.count : geometry.getAttribute('position').count;
    const from = Math.max(0, geometry.drawRange.start);
    const to = Math.min(count, geometry.drawRange.start + geometry.drawRange.count);
    const materials = Array.isArray(object.material) ? object.material : null;
    const parts = materials && geometry.groups.length > 0 ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
    for (const part of parts) {
      const material = materials ? materials[part.materialIndex ?? 0] : (object.material as THREE.Material);
      if (!material || !material.visible || material.opacity <= 0) continue;
      const first = Math.max(from, part.start);
      const last = Math.min(to, part.start + part.count);
      if (last > first) this.addPart(object, geometry, kind, material, first, last, owner, tint);
    }
  }

  /** Widens an owner's rectangle by one of its parts, the ones outside the frame too. */
  private reachOf(owner: number, box: THREE.Box3): void {
    let known = this.reach.get(owner);
    if (known === null) return;
    this.toClip.multiplyMatrices(this.viewAll, this.model);
    for (let corner = 0; corner < 8; corner++) {
      this.point.set(corner & 1 ? box.max.x : box.min.x, corner & 2 ? box.max.y : box.min.y, corner & 4 ? box.max.z : box.min.z, 1).applyMatrix4(this.toClip);
      if (this.point.w <= 1e-6) {
        this.reach.set(owner, null);
        return;
      }
      const x = this.point.x / this.point.w;
      const y = this.point.y / this.point.w;
      if (!known) this.reach.set(owner, (known = { left: x, right: x, bottom: y, top: y }));
      known.left = Math.min(known.left, x);
      known.right = Math.max(known.right, x);
      known.bottom = Math.min(known.bottom, y);
      known.top = Math.max(known.top, y);
    }
  }

  private addPart(
    object: Drawable,
    geometry: THREE.BufferGeometry,
    kind: Run['kind'],
    material: THREE.Material,
    first: number,
    last: number,
    owner: number,
    tint: THREE.Color | null,
  ): void {
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const index = geometry.getIndex();
    const lit = this.coloured && !isUnlit(material);
    const ofCorners = this.coloured && (material as THREE.MeshLambertMaterial).vertexColors ? geometry.getAttribute('color') : undefined;
    const grey = ofCorners ? greysOf(ofCorners) : null;
    const eachFlat = kind === 'triangles' && lit && (!normals || (material as THREE.MeshLambertMaterial).flatShading === true);
    this.toClip.multiplyMatrices(this.viewAll, this.model);
    this.turn.getNormalMatrix(this.model);
    const clip = this.toClip.elements;

    // A triangle's normal is its own where the geometry has none, so its corners are its own too.
    const vertexOf = (place: number): number => (index ? index.getX(place) : place);
    const shared = !eachFlat;
    const vertices = shared ? positions.count : last - first;
    // Clip space (x, y, z, w) and the light on it, 0..1.
    const seen = new Float32Array(vertices * FIELDS);
    const place = (into: number, vertex: number): void => {
      const x = positions.getX(vertex);
      const y = positions.getY(vertex);
      const z = positions.getZ(vertex);
      const at = into * FIELDS;
      seen[at] = clip[0]! * x + clip[4]! * y + clip[8]! * z + clip[12]!;
      seen[at + 1] = clip[1]! * x + clip[5]! * y + clip[9]! * z + clip[13]!;
      seen[at + 2] = clip[2]! * x + clip[6]! * y + clip[10]! * z + clip[14]!;
      seen[at + 3] = clip[3]! * x + clip[7]! * y + clip[11]! * z + clip[15]!;
    };
    if (shared) {
      for (let vertex = 0; vertex < vertices; vertex++) {
        place(vertex, vertex);
        if (lit && normals) {
          this.normal.fromBufferAttribute(normals, vertex).applyMatrix3(this.turn).normalize();
          seen[vertex * FIELDS + 4] = this.lightOn(this.normal) * (grey ? grey[vertex]! : 1);
        } else if (grey) seen[vertex * FIELDS + 4] = grey[vertex]!;
      }
    } else {
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const c = new THREE.Vector3();
      for (let at = 0; at + 2 < vertices; at += 3) {
        const [i, j, k] = [vertexOf(first + at), vertexOf(first + at + 1), vertexOf(first + at + 2)];
        place(at, i);
        place(at + 1, j);
        place(at + 2, k);
        a.fromBufferAttribute(positions, i).applyMatrix4(this.model);
        b.fromBufferAttribute(positions, j).applyMatrix4(this.model);
        c.fromBufferAttribute(positions, k).applyMatrix4(this.model);
        this.normal.crossVectors(c.sub(b), a.sub(b)).normalize();
        const level = this.lightOn(this.normal);
        [i, j, k].forEach((vertex, corner) => {
          seen[(at + corner) * FIELDS + 4] = level * (grey ? grey[vertex]! : 1);
        });
      }
    }

    const own = surfaceColour(material).clone();
    if (tint) own.multiply(tint);
    const glow = lit ? this.glowOf(material) : null;
    const toned = material.toneMapped !== false;
    const shading: Shading = lit ? 'light' : grey ? 'grey' : 'none';
    const vertexColours = grey ? undefined : ofCorners;
    const flatColour = vertexColours ? -1 : this.coloured ? this.palette.of(own, shading, glow, toned) : 0;
    const mixed = new THREE.Color();
    const toneKey = vertexColours ? `${geometry.id},${own.r},${own.g},${own.b},${lit},${toned},${glow?.getHex()}` : '';
    const tones = this.tones.get(toneKey) ?? new Map<number, number>();
    if (vertexColours) this.tones.set(toneKey, tones);
    const colourOf = (at: number, vertex: () => number[]): number => {
      if (!vertexColours) return flatColour;
      let tone = tones.get(at);
      if (tone === undefined) tones.set(at, (tone = blendOf(vertexColours, vertex())));
      return tone;
    };
    const blendOf = (vertexColours: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, vertex: number[]): number => {
      // One colour a primitive, in 32 steps a channel: enough to tell parts apart, and a bounded palette.
      const mean = (read: (at: number) => number): number => Math.round((vertex.reduce((sum, at) => sum + read(at), 0) / vertex.length) * 31) / 31;
      mixed.setRGB(mean((at) => vertexColours.getX(at)), mean((at) => vertexColours.getY(at)), mean((at) => vertexColours.getZ(at)));
      return this.palette.of(mixed.multiply(own), shading, glow, toned);
    };

    const offset = material.polygonOffset && kind === 'triangles' ? Math.sign(material.polygonOffsetFactor + material.polygonOffsetUnits) : 0;
    const nearer = offset < 0 ? PAINT_NEARER : offset > 0 ? 1 / PAINT_NEARER : 1;
    let farthest = Infinity;
    const through = material.transparent && (material.opacity < 1 || material.blending === THREE.AdditiveBlending);
    const drawn = (corners: Float32Array, order: Uint32Array, colours: Uint16Array | number): void => {
      this.runs.push({
        kind,
        owner,
        corners,
        order,
        colours,
        side: material.side,
        opacity: through ? material.opacity : 1,
        adds: material.transparent && material.blending === THREE.AdditiveBlending,
        hides: !through,
        covers: !through || (material.opacity >= VEIL && material.blending !== THREE.AdditiveBlending),
        size: Math.max(1, (material as THREE.PointsMaterial).isPointsMaterial ? this.samples * 2 : this.samples),
        far: farthest,
        rank: object.renderOrder,
      });
    };

    // Nearly everything is a whole shape wholly in front of the camera: its corners are the page's as they come.
    if (kind === 'triangles' && shared && first === 0 && last === (index ? index.count : positions.count) && last % 3 === 0 && this.allInFront(seen)) {
      const page = new Float32Array(seen.length);
      for (let at = 0; at < seen.length; at += FIELDS) {
        const over = 1 / seen[at + 3]!;
        const nearness = (this.perspective ? over : 1 - seen[at + 2]! * over) * nearer;
        farthest = Math.min(farthest, nearness);
        page[at] = ((seen[at]! * over + 1) / 2) * this.wide;
        page[at + 1] = ((1 - seen[at + 1]! * over) / 2) * this.high;
        page[at + 2] = nearness;
        page[at + 3] = seen[at + 4]! * over;
        page[at + 4] = over;
      }
      const order = new Uint32Array(last);
      for (let at = 0; at < last; at++) order[at] = vertexOf(at);
      if (!vertexColours) return drawn(page, order, flatColour);
      const colours = new Uint16Array(last / 3);
      for (let at = 0; at < last; at += 3) colours[at / 3] = colourOf(at, () => [order[at]!, order[at + 1]!, order[at + 2]!]);
      return drawn(page, order, colours);
    }

    const corners: number[] = [];
    const order: number[] = [];
    const colours: number[] = [];
    /** A corner on the page. What is behind the near plane never gets here. */
    const keep = (x: number, y: number, z: number, w: number, level: number): number => {
      const over = 1 / w;
      const nearness = (this.perspective ? over : 1 - z * over) * nearer;
      farthest = Math.min(farthest, nearness);
      corners.push(((x * over + 1) / 2) * this.wide, ((1 - y * over) / 2) * this.high, nearness, level * over, over);
      return corners.length / FIELDS - 1;
    };
    const step = kind === 'triangles' ? 3 : kind === 'points' ? 1 : (object as THREE.LineSegments).isLineSegments ? 2 : 1;
    const span = kind === 'triangles' ? 3 : kind === 'points' ? 1 : 2;
    const loops = (object as THREE.LineLoop).isLineLoop === true;
    const local: number[] = [];
    const cache = shared ? new Int32Array(vertices).fill(-1) : null;
    for (let at = first; at < last; at += step) {
      if (at + span > last && !(loops && at === last - 1)) break;
      local.length = 0;
      for (let corner = 0; corner < span; corner++) {
        const position = at + corner < last ? at + corner : first;
        local.push(shared ? vertexOf(position) : position - first);
      }
      const whole = local.every((vertex) => this.inFront(seen, vertex));
      const colour = !vertexColours ? flatColour : colourOf(at, () => local.map((vertex) => (shared ? vertex : vertexOf(first + vertex))));
      if (whole) {
        for (const vertex of local) {
          let kept = cache ? cache[vertex]! : -1;
          if (kept < 0) {
            const base = vertex * FIELDS;
            kept = keep(seen[base]!, seen[base + 1]!, seen[base + 2]!, seen[base + 3]!, seen[base + 4]!);
            if (cache) cache[vertex] = kept;
          }
          order.push(kept);
        }
        colours.push(colour);
        continue;
      }
      // Cut at the near plane, a corner between each pair that straddles it.
      const cutCorners: number[][] = [];
      for (let corner = 0; corner < span; corner++) {
        const here = local[corner]! * FIELDS;
        const next = local[(corner + 1) % span]! * FIELDS;
        const hereIn = this.nearSide(seen, here);
        const nextIn = this.nearSide(seen, next);
        if (hereIn >= 0) cutCorners.push([0, 1, 2, 3, 4].map((field) => seen[here + field]!));
        if (span > 1 && hereIn >= 0 !== nextIn >= 0 && !(span === 2 && corner === 1)) {
          const share = hereIn / (hereIn - nextIn);
          cutCorners.push([0, 1, 2, 3, 4].map((field) => seen[here + field]! + (seen[next + field]! - seen[here + field]!) * share));
        }
      }
      if (cutCorners.length < span) continue;
      const kept = cutCorners.map(([x, y, z, w, level]) => keep(x!, y!, z!, Math.max(w!, 1e-9), level!));
      if (span < 3) {
        order.push(...kept.slice(0, span));
        colours.push(colour);
      } else {
        for (let fan = 1; fan + 1 < kept.length; fan++) {
          order.push(kept[0]!, kept[fan]!, kept[fan + 1]!);
          colours.push(colour);
        }
      }
    }
    if (order.length === 0) return;
    drawn(new Float32Array(corners), new Uint32Array(order), vertexColours ? new Uint16Array(colours) : flatColour);
  }

  private allInFront(seen: Float32Array): boolean {
    for (let base = 0; base < seen.length; base += FIELDS) if (this.nearSide(seen, base) < 0) return false;
    return true;
  }

  private nearSide(seen: Float32Array, base: number): number {
    // Inside the near plane in clip space: z >= -w. A hair is kept, so nothing divides by nothing.
    return seen[base + 2]! + seen[base + 3]! - 1e-7;
  }

  private inFront(seen: Float32Array, vertex: number): boolean {
    return this.nearSide(seen, vertex * FIELDS) >= 0;
  }

  /** The light on a surface that faces this way, as a share of the most there can be. */
  private lightOn(normal: THREE.Vector3): number {
    let level = this.light.even;
    for (const key of this.light.keys) level += key.level * Math.max(0, normal.dot(key.direction));
    return level / this.light.most;
  }

  private glowOf(material: THREE.Material): THREE.Color | null {
    const { emissive, emissiveIntensity = 1 } = material as THREE.MeshLambertMaterial;
    if (!(emissive instanceof THREE.Color) || emissive.getHex() === 0) return null;
    return emissive.clone().multiplyScalar(emissiveIntensity);
  }
}

/** Which way round a triangle must be on the page to be drawn: seen from its front, its back, or either. */
const turnedAway = (side: THREE.Side, area: number): boolean =>
  area === 0 || (side === THREE.FrontSide && area > 0) || (side === THREE.BackSide && area < 0);

/**
 * One row of what a primitive covers: samples `from` to `to` of the page, how near the first is and
 * how that changes a sample to the right, and the same of the light over w and of 1 over w.
 */
type Span = (from: number, to: number, nearness: number, nearer: number, light: number, lighter: number, over: number, overer: number, primitive: number) => void;

/**
 * Calls `at` for every row of samples each of a run's primitives covers. The rule for a sample on an
 * edge is not the GPU's own, which is of no matter at several samples a pixel.
 */
function eachSpan(run: Run, wide: number, high: number, at: Span): void {
  const { corners, order } = run;
  if (run.kind !== 'triangles') {
    const half = Math.floor(run.size / 2);
    const dot = (x: number, y: number, across: number, down: number, nearness: number, primitive: number): void => {
      const left = Math.max(0, across === 1 ? x : x - half);
      const right = Math.min(wide, (across === 1 ? x : x - half) + across) - 1;
      const top = down === 1 ? y : y - half;
      if (left > right) return;
      for (let row = Math.max(0, top); row < Math.min(high, top + down); row++) at(row * wide + left, row * wide + right, nearness, 0, 0, 0, 1, 0, primitive);
    };
    if (run.kind === 'points') {
      for (let point = 0; point < order.length; point++) {
        const a = order[point]! * FIELDS;
        dot(Math.floor(corners[a]!), Math.floor(corners[a + 1]!), run.size, run.size, corners[a + 2]! * LINE_NEARER, point);
      }
      return;
    }
    for (let first = 0; first < order.length; first += 2) {
      const a = order[first]! * FIELDS;
      const b = order[first + 1]! * FIELDS;
      const [x, y, nearness] = [corners[a]!, corners[a + 1]!, corners[a + 2]!];
      const across = corners[b]! - x;
      const down = corners[b + 1]! - y;
      const steps = lineSteps(across, down, wide, high);
      // As the GPU does: one stroke across the line for each sample along it, and the last one left
      // to the line that goes on from there, so that no place is drawn over twice.
      const level = Math.abs(across) >= Math.abs(down);
      const last = run.hides ? Number.NaN : Math.floor(level ? x + across : y + down);
      let drawn = Number.NaN;
      for (let step = 0; step <= steps; step++) {
        const share = step / steps;
        const [column, row] = [Math.floor(x + across * share), Math.floor(y + down * share)];
        const along = level ? column : row;
        if (along === drawn || along === last) continue;
        drawn = along;
        dot(column, row, level ? 1 : run.size, level ? run.size : 1, (nearness + (corners[b + 2]! - nearness) * share) * LINE_NEARER, first / 2);
      }
    }
    return;
  }
  for (let first = 0; first < order.length; first += 3) {
    const a = order[first]! * FIELDS;
    const b = order[first + 1]! * FIELDS;
    const c = order[first + 2]! * FIELDS;
    const ax = corners[a]!, ay = corners[a + 1]!, bx = corners[b]!, by = corners[b + 1]!, cx = corners[c]!, cy = corners[c + 1]!;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (turnedAway(run.side, area)) continue;
    const left = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
    const right = Math.min(wide - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    const top = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
    const bottom = Math.min(high - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    if (left > right || top > bottom) continue;
    const over = 1 / area;
    // How much each corner counts, and how that changes a sample to the right.
    const stepA = (by - cy) * over;
    const stepB = (cy - ay) * over;
    const stepC = -stepA - stepB;
    const an = corners[a + 2]!, bn = corners[b + 2]!, cn = corners[c + 2]!;
    const as = corners[a + 3]!, bs = corners[b + 3]!, cs = corners[c + 3]!;
    const aw = corners[a + 4]!, bw = corners[b + 4]!, cw = corners[c + 4]!;
    const nearer = stepA * an + stepB * bn + stepC * cn;
    const lighter = stepA * as + stepB * bs + stepC * cs;
    const overer = stepA * aw + stepB * bw + stepC * cw;
    for (let row = top; row <= bottom; row++) {
      const y = row + 0.5;
      const x = left + 0.5;
      const firstA = ((bx - x) * (cy - y) - (by - y) * (cx - x)) * over;
      const firstB = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) * over;
      const firstC = 1 - firstA - firstB;
      // Each corner's share crosses zero once along a row: between the crossings is the triangle.
      let from = 0;
      let to = right - left;
      if (stepA > 0) from = Math.max(from, -firstA / stepA);
      else if (stepA < 0) to = Math.min(to, -firstA / stepA);
      else if (firstA < 0) continue;
      if (stepB > 0) from = Math.max(from, -firstB / stepB);
      else if (stepB < 0) to = Math.min(to, -firstB / stepB);
      else if (firstB < 0) continue;
      if (stepC > 0) from = Math.max(from, -firstC / stepC);
      else if (stepC < 0) to = Math.min(to, -firstC / stepC);
      else if (firstC < 0) continue;
      from = Math.ceil(from);
      to = Math.floor(to);
      if (from > to) continue;
      const shareA = firstA + stepA * from;
      const shareB = firstB + stepB * from;
      const shareC = 1 - shareA - shareB;
      const base = row * wide + left;
      at(base + from, base + to, shareA * an + shareB * bn + shareC * cn, nearer, shareA * as + shareB * bs + shareC * cs, lighter, shareA * aw + shareB * bw + shareC * cw, overer, first / 3);
    }
  }
}

/** How many dots a line is drawn in: one a sample, and of a line kilometres long no more than the page could show. */
const lineSteps = (across: number, down: number, wide: number, high: number): number =>
  Math.min(4 * (wide + high), Math.max(1, Math.ceil(Math.max(Math.abs(across), Math.abs(down)))));

/** What one walk over a run costs, in samples: those that grow with the page's size, its rows, and what does not change. */
function costOf(run: Run, wide: number, high: number): { samples: number; rows: number; fixed: number } {
  const { corners, order } = run;
  const cost = { samples: 0, rows: 0, fixed: 0 };
  if (run.kind !== 'triangles') {
    const span = run.kind === 'lines' ? 2 : 1;
    for (let first = 0; first < order.length; first += span) {
      const a = order[first]! * FIELDS;
      const b = order[first + span - 1]! * FIELDS;
      const [across, down] = [corners[b]! - corners[a]!, corners[b + 1]! - corners[a + 1]!];
      cost.rows += span === 1 ? run.size : lineSteps(across, down, wide, high) * (Math.abs(across) >= Math.abs(down) ? run.size : 1);
      cost.fixed += TRIANGLE_COST;
    }
    return cost;
  }
  for (let first = 0; first < order.length; first += 3) {
    const a = order[first]! * FIELDS;
    const b = order[first + 1]! * FIELDS;
    const c = order[first + 2]! * FIELDS;
    const ax = corners[a]!, ay = corners[a + 1]!, bx = corners[b]!, by = corners[b + 1]!, cx = corners[c]!, cy = corners[c + 1]!;
    cost.fixed += TRIANGLE_COST;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (turnedAway(run.side, area)) continue;
    const across = Math.min(wide, Math.max(ax, bx, cx)) - Math.max(0, Math.min(ax, bx, cx));
    const down = Math.min(high, Math.max(ay, by, cy)) - Math.max(0, Math.min(ay, by, cy));
    if (across <= 0 || down <= 0) continue;
    // Never more than the triangle holds, nor than the part of the page it can reach.
    cost.samples += Math.min(across * down, Math.abs(area) / 2);
    cost.rows += down;
  }
  return cost;
}

/**
 * The floor aid: what is behind everything, by where each pixel's line of sight meets the ground.
 * Worked out a pixel at a time and not a sample: it is a guide, and most of a plain frame is it.
 */
function drawFloor(camera: PictureRequest['camera'], colour: Float32Array, wide: number, high: number, width: number, height: number): void {
  const corner = (x: number, y: number, z: number) => new THREE.Vector3((2 * x) / width - 1, 1 - (2 * y) / height, z).unproject(camera);
  // Both ends of a line of sight change evenly across the page, so three corners give all of them.
  const ends = ([-1, 0.5] as const).map((z) => {
    const origin = corner(0, 0, z);
    return { origin, right: corner(1, 0, z).sub(origin), down: corner(0, 1, z).sub(origin) };
  });
  const [from, to] = ends as [(typeof ends)[0], (typeof ends)[0]];
  /** Where each line of sight of a row meets the ground, x then z; NaN where it does not. */
  const meets = (row: number, found: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer> => {
    const y = row + 0.5;
    const start = (end: typeof from, axis: 'x' | 'y' | 'z') => end.origin[axis] + end.down[axis] * y + end.right[axis] * 0.5;
    let ax = start(from, 'x'), ay = start(from, 'y'), az = start(from, 'z');
    let bx = start(to, 'x'), by = start(to, 'y'), bz = start(to, 'z');
    for (let at = 0; at < found.length; at += 2) {
      const falls = by - ay;
      if (ay > 0 && falls < 0) {
        const share = -ay / falls;
        found[at] = ax + (bx - ax) * share;
        found[at + 1] = az + (bz - az) * share;
      } else found[at] = found[at + 1] = Number.NaN;
      ax += from.right.x;
      ay += from.right.y;
      az += from.right.z;
      bx += to.right.x;
      by += to.right.y;
      bz += to.right.z;
    }
    return found;
  };
  /** How much of a line at the nearest whole metre is on this pixel, by how far apart pixels are on the ground here. */
  const lineAt = (metre: number, right: number, down: number): number => {
    const apart = Math.abs(right - metre) + Math.abs(down - metre);
    // Lines closer together than a few pixels are a haze, so they fade out before that.
    const shows = 1.4 - 2.4 * apart;
    return shows > 0 && Math.abs(metre - Math.round(metre)) < Math.max(0.012, apart / 2) ? Math.min(1, shows) : 0;
  };
  const tones = new Float32Array(width * height);
  let here = new Float64Array((width + 1) * 2);
  let next = meets(0, new Float64Array((width + 1) * 2));
  for (let row = 0; row < height; row++) {
    [here, next] = [next, meets(row + 1, here)];
    for (let column = 0; column < width; column++) {
      const x = here[column * 2]!;
      const z = here[column * 2 + 1]!;
      if (x !== x) {
        tones[row * width + column] = SKY_TONE;
        continue;
      }
      const line = Math.max(lineAt(x, here[column * 2 + 2]!, next[column * 2]!), lineAt(z, here[column * 2 + 3]!, next[column * 2 + 1]!));
      tones[row * width + column] = FLOOR_TONE - (line > 0 ? line * (FLOOR_TONE - FLOOR_LINE_TONE) : 0);
    }
  }
  for (let row = 0, into = 0; row < high; row++) {
    const from = Math.floor(((row + 0.5) * height) / high) * width;
    for (let column = 0; column < wide; column++, into += 3) {
      const tone = tones[from + Math.floor(((column + 0.5) * width) / wide)]!;
      colour[into] = tone;
      colour[into + 1] = tone + 1;
      colour[into + 2] = tone + 4;
    }
  }
}

/** The page's samples put together into its pixels: the mean of each pixel's, or the nearest where there are fewer than pixels. */
function resolve(colour: Float32Array, wide: number, high: number, width: number, height: number): Uint8Array {
  const rgb = new Uint8Array(width * height * 3);
  const samples = Math.max(1, Math.round(wide / width));
  const each = 1 / (samples * samples);
  const whole = wide === width * samples && high === height * samples;
  for (let y = 0, into = 0; y < height; y++) {
    for (let x = 0; x < width; x++, into += 3) {
      if (!whole) {
        const at = (Math.floor(((y + 0.5) * high) / height) * wide + Math.floor(((x + 0.5) * wide) / width)) * 3;
        for (let channel = 0; channel < 3; channel++) rgb[into + channel] = Math.round(colour[at + channel]!);
        continue;
      }
      for (let channel = 0; channel < 3; channel++) {
        let sum = 0;
        for (let down = 0; down < samples; down++) {
          const row = ((y * samples + down) * wide + x * samples) * 3 + channel;
          for (let across = 0; across < samples; across++) sum += colour[row + across * 3]!;
        }
        rgb[into + channel] = Math.round(sum * each);
      }
    }
  }
  return rgb;
}

/** Draws the scene as it stands. Whoever poses it has done so, and the camera is where it looks from. */
export function drawPicture({
  scene, subjects, camera, width, height, samples = 2, floor = false, cutAbove, budget = Infinity, mayBeCoarse = true, measureOnly = false, coverage = true, colours = true, veils = [], haze = null, fades, leftOut,
}: PictureRequest): PictureFrame {
  let wide = width * samples;
  let high = height * samples;
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

  const light = lightOf(scene);
  const palette = new Palette(light.most);
  // The subjects are numbered first, then whatever else can stand in front of one.
  const owners = [...new Set([...subjects.map((subject) => subject.id), ...veils.flatMap((veil) => veil.parts.map((part) => part.id)), ...(haze ? [haze.id] : [])])];
  const numberOf = new Map(owners.map((id, index) => [id, index + 1]));
  const copies = new Map<THREE.Object3D, (index: number) => number>(
    veils.map(({ mesh, parts }) => [mesh, (index) => numberOf.get(parts.find((part) => index < part.upTo)?.id ?? '') ?? 0]),
  );
  const maker = new RunMaker(camera, wide, high, samples, light, palette, colours, copies, leftOut);
  const ownerOf = new Map<THREE.Object3D, number>(subjects.map((subject, index) => [subject.root, index + 1]));
  const found: { object: Drawable; owner: number; cut: number | null }[] = [];
  /** The shape each run is of, where somebody fades: the order goes by it. */
  const shapeOf = new Map<Run, THREE.Object3D>();
  const gather = (object: THREE.Object3D, owner: number): void => {
    // First, since it may say whether the part is drawn at all.
    (object.userData[BEFORE_DRAWN_KEY] as BeforeDrawn | undefined)?.(camera, height);
    if (!object.visible) return;
    const mine = ownerOf.get(object) ?? owner;
    if (isDrawable(object)) found.push({ object, owner: mine, cut: cutAbove && mine > 0 && cutAbove.ids.has(subjects[mine - 1]!.id) ? cutAbove.height : null });
    for (const child of object.children) gather(child, mine);
  };
  gather(scene, 0);
  const fadeOf = new Map([...(fades ?? [])].map(([id, amount]) => [numberOf.get(id) ?? 0, amount]));
  // A subject's own runs are walked twice, and those of one who fades once more.
  const walksOf = (owner: number): number => (coverage && owner > 0 && owner <= subjects.length ? 2 : 1) + (fadeOf.has(owner) ? 1 : 0);
  const least = found.reduce((sum, { object, owner, cut }) => sum + (cut === null ? maker.leastCost(object) * walksOf(owner) : 0), 0);
  if (least > budget) throw new PictureOverBudget(least);
  for (const { object, owner, cut } of found) {
    const before = maker.runs.length;
    maker.add(object, owner, cut);
    if (fades?.size) for (const run of maker.runs.slice(before)) shapeOf.set(run, object);
  }

  // What it would cost, known before a sample is drawn.
  let [grows, rows, fixed] = [(haze ? 4 : 2) * wide * high, 0, 0];
  for (const run of maker.runs) {
    const cost = costOf(run, wide, high);
    const walks = walksOf(run.owner);
    grows += cost.samples * walks;
    rows += cost.rows * walks * ROW_COST;
    fixed += cost.fixed * walks;
  }
  const workAt = (share: number): number => grows * share * share + rows * share + fixed;
  if (measureOnly) return { width, height, rgb: new Uint8Array(0), subjects: new Map(), coarse: false, work: workAt(1) };
  const share = COARSER.find((one) => (one === 1 || mayBeCoarse) && workAt(one) <= budget);
  if (share === undefined) throw new PictureOverBudget(workAt(1));
  if (share < 1) {
    const [across, down] = [Math.max(1, Math.round(wide * share)) / wide, Math.max(1, Math.round(high * share)) / high];
    wide = Math.round(wide * across);
    high = Math.round(high * down);
    for (const run of maker.runs) {
      for (let at = 0; at < run.corners.length; at += FIELDS) {
        run.corners[at]! *= across;
        run.corners[at + 1]! *= down;
      }
      run.size = Math.max(1, Math.round(run.size * share));
    }
  }

  const count = wide * high;
  const colour = new Float32Array(colours ? count * 3 : 0);
  // With no colours there is nothing to paint on.
  if (floor && colours) drawFloor(camera, colour, wide, high, width, height);
  else if (scene.background instanceof THREE.Color) {
    const background = scene.background;
    const tone = [toByte(background.r), toByte(background.g), toByte(background.b)];
    for (let index = 0; index < colour.length; index++) colour[index] = tone[index % 3]!;
  }

  // Nothing past the camera's far plane is drawn, as in the studio.
  const farthest = (camera as THREE.PerspectiveCamera).isPerspectiveCamera ? 1 / camera.far : 0;
  const nearest = new Float32Array(count).fill(farthest);
  const front = new Uint16Array(count);
  const solid = maker.runs.filter((run) => run.hides && !fadeOf.has(run.owner));
  const bytes = palette.bytes;
  const toneOf = (run: Run, primitive: number): number => (typeof run.colours === 'number' ? run.colours : run.colours[primitive]!);
  const shadeOf = (light: number, over: number): number => Math.min(SHADES - 1, Math.max(0, Math.round((light / over) * (SHADES - 1))));
  for (const run of solid) {
    eachSpan(run, wide, high, (from, to, nearness, nearer, light, lighter, over, overer, primitive) => {
      const tone = toneOf(run, primitive);
      for (let sample = from; sample <= to; sample++, nearness += nearer, light += lighter, over += overer) {
        // Kept as the page keeps it, so that of two surfaces in one place the first drawn is the one seen.
        const near = Math.fround(nearness);
        if (near <= nearest[sample]!) continue;
        nearest[sample] = near;
        front[sample] = run.owner;
        if (!colours) continue;
        const at = palette.at(tone, shadeOf(light, over));
        colour[sample * 3] = bytes[at]!;
        colour[sample * 3 + 1] = bytes[at + 1]!;
        colour[sample * 3 + 2] = bytes[at + 2]!;
      }
    });
  }

  /** How near whatever `front` names is, where somebody fades: what is behind them may still be named there. */
  const frontAt = fadeOf.size > 0 ? nearest.slice() : null;

  // Over what is solid, before anything is laid over that: each of those is as far off as it is.
  const clear = new Set([...(haze?.seenThrough ?? [])].map((id) => numberOf.get(id)));
  if (haze && colours) {
    layHaze(haze, colour, nearest, farthest, wide, high, floor ? groundNearness(camera) : null, clear.size > 0 ? (sample) => clear.has(front[sample]!) : null);
  }
  const pale = haze ? [toByte(haze.colour.r), toByte(haze.colour.g), toByte(haze.colour.b)] : [];
  /** Lays a surface over a sample: the three bytes at `at`, this near, at this opacity, as pale as the haze before it makes it. */
  const lay = (sample: number, at: number, nearness: number, opacity: number, adds: boolean, owner: number): void => {
    const left = haze && !clear.has(owner) ? Math.exp(-((haze.density / nearness) ** 2)) : 1;
    for (let channel = 0; channel < 3; channel++) {
      const under = colour[sample * 3 + channel]!;
      const bare = bytes[at + channel]!;
      const own = left === 1 ? bare : adds ? bare * left : pale[channel]! + (bare - pale[channel]!) * left;
      colour[sample * 3 + channel] = adds ? Math.min(255, under + own * opacity) : under + (own - under) * opacity;
    }
  };
  const drawThrough = (run: Run): void => {
    const opacity = run.opacity * (fadeOf.get(run.owner) ?? 1);
    eachSpan(run, wide, high, (from, to, nearness, nearer, light, lighter, over, overer, primitive) => {
      const tone = toneOf(run, primitive);
      for (let sample = from; sample <= to; sample++, nearness += nearer, light += lighter, over += overer) {
        if (Math.fround(nearness) < nearest[sample]!) continue;
        if (run.covers) {
          front[sample] = run.owner;
          if (frontAt) frontAt[sample] = nearness;
        }
        if (colours) lay(sample, palette.at(tone, shadeOf(light, over)), nearness, opacity, run.adds, run.owner);
      }
    });
  };

  // Whoever fades is made up apart, nearest surface by nearest surface, and then laid over the rest.
  const own = fadeOf.size > 0 ? { nearness: new Float32Array(count), at: new Uint32Array(count) } : null;
  const drawFading = (owner: number, runs: readonly Run[]): void => {
    const amount = fadeOf.get(owner)!;
    let [top, bottom] = [high, -1];
    for (const run of runs) {
      eachSpan(run, wide, high, (from, to, nearness, nearer, light, lighter, over, overer, primitive) => {
        const tone = toneOf(run, primitive);
        const row = Math.floor(from / wide);
        top = Math.min(top, row);
        bottom = Math.max(bottom, row);
        for (let sample = from; sample <= to; sample++, nearness += nearer, light += lighter, over += overer) {
          const near = Math.fround(nearness);
          if (near <= nearest[sample]! || near <= own!.nearness[sample]!) continue;
          own!.nearness[sample] = near;
          if (colours) own!.at[sample] = palette.at(tone, shadeOf(light, over));
        }
      });
    }
    for (let sample = top * wide; sample < (bottom + 1) * wide; sample++) {
      const near = own!.nearness[sample]!;
      if (near === 0) continue;
      own!.nearness[sample] = 0;
      nearest[sample] = near;
      if (amount >= VEIL) {
        front[sample] = owner;
        frontAt![sample] = near;
      }
      if (colours) lay(sample, own!.at[sample]!, near, amount, false, owner);
    }
  };

  const through = maker.runs.filter((run) => !run.hides);
  if (fadeOf.size === 0) for (const run of through.sort((a, b) => a.rank - b.rank || a.far - b.far)) drawThrough(run);
  else {
    // As the studio lays them (`awayFrom`): the farthest first, whoever fades among the glass, and their own glass on them.
    const layers = through.filter((run) => run.rank !== 0 || !fadeOf.has(run.owner)).map((run) => ({ rank: run.rank, away: awayFrom(camera, [shapeOf.get(run)!]), draw: () => drawThrough(run) }));
    for (const owner of fadeOf.keys()) {
      const runs = maker.runs.filter((run) => run.owner === owner);
      if (runs.length === 0) continue;
      const glass = runs.filter((run) => !run.hides && run.rank === 0).sort((a, b) => a.far - b.far);
      layers.push({
        rank: 0,
        away: awayFrom(camera, shapesOf(subjects[owner - 1]!.root)),
        draw: () => {
          drawFading(owner, runs.filter((run) => run.hides));
          glass.forEach(drawThrough);
        },
      });
    }
    for (const layer of layers.sort((a, b) => a.rank - b.rank || b.away - a.away)) layer.draw();
  }

  return {
    width,
    height,
    rgb: colours ? resolve(colour, wide, high, width, height) : new Uint8Array(0),
    subjects: coverage ? coverageOf(subjects, owners, maker, front, frontAt, farthest, wide, high, haze) : new Map(),
    coarse: share < 1,
    work: workAt(share),
  };
}

/** One over how far off the ground at height 0 is, by place on the page from -1 to 1, right and up: a flat thing's is even across a page. */
function groundNearness(camera: THREE.Camera): (across: number, up: number) => number {
  const { elements: world } = camera.matrixWorld;
  const { elements: lens } = camera.projectionMatrix;
  const height = world[13]!;
  if (!(height > 0)) return () => 0;
  return (across, up) => (world[9]! - (world[1]! * (across + lens[8]!)) / lens[0]! - (world[5]! * (up + lens[9]!)) / lens[5]!) / height;
}

/** Lays a fog over the page by how far off each sample is, as three.js does: over the finished colour. */
function layHaze(
  { density, colour: tint, horizonM }: PictureHaze, colour: Float32Array, nearest: Float32Array, farthest: number,
  wide: number, high: number, ground: ((across: number, up: number) => number) | null, isClear: ((sample: number) => boolean) | null,
): void {
  const pale = [toByte(tint.r), toByte(tint.g), toByte(tint.b)];
  // Nothing was drawn there, as the page keeps it: that may be a hair nearer than the number it was given.
  const nothing = Math.fround(farthest);
  for (let sample = 0; sample < nearest.length; sample++) {
    if (isClear?.(sample)) continue;
    let nearness = nearest[sample]!;
    if (nearness <= nothing) {
      const row = Math.floor(sample / wide);
      nearness = Math.max(1 / horizonM, ground ? ground(((sample - row * wide + 0.5) / wide) * 2 - 1, 1 - ((row + 0.5) / high) * 2) : 0);
    }
    const left = Math.exp(-((density / nearness) ** 2));
    for (let channel = 0; channel < 3; channel++) colour[sample * 3 + channel] = pale[channel]! + (colour[sample * 3 + channel]! - pale[channel]!) * left;
  }
}

/** The share of an owner's rectangle that is on the page. */
function withinOf(reach: { left: number; right: number; bottom: number; top: number } | null | undefined): number {
  if (!reach) return 0;
  const inside = (low: number, high: number): number => Math.max(0, Math.min(1, high) - Math.max(-1, low)) / Math.max(1e-9, high - low);
  return inside(reach.left, reach.right) * inside(reach.bottom, reach.top);
}

/** How much of the frame each subject's outline fills, and what stands in front of it. */
function coverageOf(subjects: readonly PictureSubject[], owners: readonly string[], { runs, reach }: RunMaker, front: Uint16Array, frontAt: Float32Array | null, farthest: number, wide: number, high: number, haze: PictureHaze | null): Map<string, SubjectCoverage> {
  const found = new Map<string, SubjectCoverage>();
  const met = new Uint16Array(front.length);
  const byOwner = new Map<number, Run[]>();
  for (const run of runs) {
    if (run.owner === 0 || run.owner > subjects.length) continue;
    const own = byOwner.get(run.owner);
    if (own) own.push(run);
    else byOwner.set(run.owner, [run]);
  }
  // What is this far off, or farther, is lost in the haze whatever stands before it.
  const lost = haze ? 1 / haze.losesAtM : 0;
  const hazeOwner = haze ? owners.indexOf(haze.id) + 1 : 0;
  for (const [owner, own] of byOwner) {
    let left = wide, top = high, right = -1, bottom = -1, total = 0;
    const others = new Map<number, number>();
    for (const run of own) {
      eachSpan(run, wide, high, (from, to, nearness, nearer) => {
        const row = Math.floor(from / wide);
        for (let sample = from; sample <= to; sample++, nearness += nearer) {
          if (met[sample] === owner || nearness < farthest) continue;
          met[sample] = owner;
          total++;
          const column = sample - row * wide;
          if (column < left) left = column;
          if (column > right) right = column;
          if (row < top) top = row;
          if (row > bottom) bottom = row;
          const before = front[sample]!;
          // Nothing solid at all is there, it is the subject's own, or it is behind one who fades: it is seen.
          if (before !== owner && before !== 0 && (!frontAt || frontAt[sample]! > nearness)) others.set(before, (others.get(before) ?? 0) + 1);
          else if (nearness < lost) others.set(hazeOwner, (others.get(hazeOwner) ?? 0) + 1);
        }
      });
    }
    if (total === 0) continue;
    const hidden = [...others.values()].reduce((sum, samples) => sum + samples, 0);
    // A see-through subject has nothing of its own in front, and is not hidden by what is behind it.
    const solid = own.some((run) => run.covers);
    found.set(subjects[owner - 1]!.id, {
      box: { left: left / wide, top: top / high, right: (right + 1) / wide, bottom: (bottom + 1) / high },
      covers: total / front.length,
      hidden: solid ? hidden / total : 0,
      hiddenBy: solid
        ? [...others].sort((a, b) => b[1] - a[1]).map(([other, samples]) => ({ id: owners[other - 1]!, share: samples / total }))
        : [],
      within: withinOf(reach.get(owner)),
    });
  }
  return found;
}
