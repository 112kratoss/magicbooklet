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
 * label's), fog, and a shader's own effect, for which its surface is drawn in its colour or a grey.
 *
 * It also says how much of each subject is in the frame and what is in front of it, which nothing
 * that reads the document alone can tell.
 */
import * as THREE from 'three';

/** Something in the scene that is named in a picture: every mesh under `root` is its. */
export interface PictureSubject {
  id: string;
  root: THREE.Object3D;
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
}

export interface PictureFrame {
  width: number;
  height: number;
  /** Three bytes a pixel, top row first. */
  rgb: Uint8Array;
  /** By subject id: every subject any part of which falls in the frame, whatever hides it. */
  subjects: Map<string, SubjectCoverage>;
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
}

const SHADES = 256;
const UNKNOWN_SURFACE = new THREE.Color(0x8a8a92);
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

/** A colour with how it takes light, resolved to bytes a shade at a time as shades are met. */
class Palette {
  private readonly byKey = new Map<string, number>();
  private readonly colours: { r: number; g: number; b: number; lit: boolean; glow: number[] }[] = [];
  private table = new Float32Array(0);

  constructor(private readonly most: number) {}

  of(colour: THREE.Color, lit: boolean, glow: THREE.Color | null): number {
    const glows = glow ? [glow.r, glow.g, glow.b] : [0, 0, 0];
    const key = `${colour.r},${colour.g},${colour.b},${lit},${glows.join()}`;
    const known = this.byKey.get(key);
    if (known !== undefined) return known;
    const index = this.colours.length;
    this.colours.push({ r: colour.r, g: colour.g, b: colour.b, lit, glow: glows });
    this.byKey.set(key, index);
    const table = new Float32Array(this.colours.length * SHADES * 3);
    table.set(this.table);
    for (let shade = 0; shade < SHADES; shade++) {
      // Lambert: a surface gives back its colour over pi of the light that falls on it.
      const level = lit ? ((shade / (SHADES - 1)) * this.most) / Math.PI : 1;
      toneToBytes(colour.r * level + glows[0]!, colour.g * level + glows[1]!, colour.b * level + glows[2]!, table, (index * SHADES + shade) * 3);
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

  constructor(
    camera: PictureRequest['camera'],
    private readonly wide: number,
    private readonly high: number,
    private readonly samples: number,
    private readonly light: Light,
    private readonly palette: Palette,
  ) {
    this.viewAll = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewAll);
    this.perspective = (camera as THREE.PerspectiveCamera).isPerspectiveCamera === true;
  }

  add(object: Drawable, owner: number, cut: number | null): void {
    const geometry = object.geometry as THREE.BufferGeometry;
    const positions = geometry.getAttribute('position');
    if (!positions || positions.count === 0) return;
    const instanced = object as unknown as THREE.InstancedMesh;
    if (instanced.isInstancedMesh === true) {
      const tint = new THREE.Color();
      for (let index = 0; index < instanced.count; index++) {
        instanced.getMatrixAt(index, this.model);
        this.model.premultiply(object.matrixWorld);
        if (instanced.instanceColor) instanced.getColorAt(index, tint);
        this.addPlaced(object, geometry, owner, cut, instanced.instanceColor ? tint : null);
      }
      return;
    }
    this.model.copy(object.matrixWorld);
    this.addPlaced(object, geometry, owner, cut, null);
  }

  private addPlaced(object: Drawable, geometry: THREE.BufferGeometry, owner: number, cut: number | null, tint: THREE.Color | null): void {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    if (geometry.boundingSphere) {
      this.sphere.copy(geometry.boundingSphere).applyMatrix4(this.model);
      if (!this.frustum.intersectsSphere(this.sphere)) return;
    }
    if (cut !== null) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (geometry.boundingBox && this.bounds.copy(geometry.boundingBox).applyMatrix4(this.model).min.y > cut) return;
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
    const lit = !isUnlit(material);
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
          seen[vertex * FIELDS + 4] = this.lightOn(this.normal);
        }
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
        for (let corner = 0; corner < 3; corner++) seen[(at + corner) * FIELDS + 4] = level;
      }
    }

    const own = surfaceColour(material).clone();
    if (tint) own.multiply(tint);
    const glow = lit ? this.glowOf(material) : null;
    const vertexColours = (material as THREE.MeshLambertMaterial).vertexColors ? geometry.getAttribute('color') : undefined;
    const flatColour = vertexColours ? -1 : this.palette.of(own, lit, glow);
    const mixed = new THREE.Color();
    const colourOf = (...vertex: number[]): number => {
      if (!vertexColours) return flatColour;
      // One colour a primitive, in 32 steps a channel: enough to tell parts apart, and a bounded palette.
      const mean = (read: (at: number) => number): number => Math.round((vertex.reduce((sum, at) => sum + read(at), 0) / vertex.length) * 31) / 31;
      mixed.setRGB(mean((at) => vertexColours.getX(at)), mean((at) => vertexColours.getY(at)), mean((at) => vertexColours.getZ(at)));
      return this.palette.of(mixed.multiply(own), lit, glow);
    };

    const corners: number[] = [];
    const order: number[] = [];
    const colours: number[] = [];
    let farthest = Infinity;
    /** A corner on the page. What is behind the near plane never gets here. */
    const keep = (x: number, y: number, z: number, w: number, level: number): number => {
      const over = 1 / w;
      const nearness = this.perspective ? over : 1 - z * over;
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
      const colour = colourOf(...local.map((vertex) => (shared ? vertex : vertexOf(first + vertex))));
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
    const through = material.transparent && (material.opacity < 1 || material.blending === THREE.AdditiveBlending);
    this.runs.push({
      kind,
      owner,
      corners: new Float32Array(corners),
      order: new Uint32Array(order),
      colours: vertexColours ? new Uint16Array(colours) : flatColour,
      side: material.side,
      opacity: through ? material.opacity : 1,
      adds: material.transparent && material.blending === THREE.AdditiveBlending,
      hides: !through,
      size: Math.max(1, (material as THREE.PointsMaterial).isPointsMaterial ? this.samples * 2 : this.samples),
      far: farthest,
      rank: object.renderOrder,
    });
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
 * Calls `at` for every sample a run covers, with how near it is there and its shade. The rule for a
 * sample on an edge is not the GPU's own, which is of no matter at several samples a pixel.
 */
function eachSample(run: Run, wide: number, high: number, at: (sample: number, nearness: number, shade: number, primitive: number) => void): void {
  const { corners, order } = run;
  if (run.kind !== 'triangles') {
    const half = Math.floor(run.size / 2);
    const dot = (x: number, y: number, nearness: number, primitive: number): void => {
      const left = Math.floor(x) - half;
      const top = Math.floor(y) - half;
      for (let row = Math.max(0, top); row < Math.min(high, top + run.size); row++) {
        for (let column = Math.max(0, left); column < Math.min(wide, left + run.size); column++) at(row * wide + column, nearness, 0, primitive);
      }
    };
    const span = run.kind === 'lines' ? 2 : 1;
    for (let first = 0; first < order.length; first += span) {
      const a = order[first]! * FIELDS;
      const b = order[first + span - 1]! * FIELDS;
      const [x, y, nearness] = [corners[a]!, corners[a + 1]!, corners[a + 2]!];
      const across = corners[b]! - x;
      const down = corners[b + 1]! - y;
      const long = Math.max(Math.abs(across), Math.abs(down));
      // The part of the line on the page: a line kilometres long is not walked end to end.
      const steps = Math.min(4 * (wide + high), Math.max(1, Math.ceil(long)));
      for (let step = 0; step <= (span === 1 ? 0 : steps); step++) {
        const share = step / steps;
        // A line lies on the surface it outlines: a hair nearer, so it is not lost in it.
        dot(x + across * share, y + down * share, (nearness + (corners[b + 2]! - nearness) * share) * 1.0005, first / span);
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
    const an = corners[a + 2]!, bn = corners[b + 2]!, cn = corners[c + 2]!;
    const as = corners[a + 3]!, bs = corners[b + 3]!, cs = corners[c + 3]!;
    const aw = corners[a + 4]!, bw = corners[b + 4]!, cw = corners[c + 4]!;
    for (let row = top; row <= bottom; row++) {
      const y = row + 0.5;
      const x = left + 0.5;
      let shareA = ((bx - x) * (cy - y) - (by - y) * (cx - x)) * over;
      let shareB = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) * over;
      for (let column = left; column <= right; column++, shareA += stepA, shareB += stepB) {
        const shareC = 1 - shareA - shareB;
        if (shareA < 0 || shareB < 0 || shareC < 0) continue;
        at(row * wide + column, shareA * an + shareB * bn + shareC * cn, (shareA * as + shareB * bs + shareC * cs) / (shareA * aw + shareB * bw + shareC * cw), first / 3);
      }
    }
  }
}

/** The floor aid: what is behind everything, a sample at a time, by where its line of sight meets the ground. */
function drawFloor(camera: PictureRequest['camera'], colour: Float32Array, wide: number, high: number, samples: number): void {
  const near = new THREE.Vector3();
  const far = new THREE.Vector3();
  const corner = (x: number, y: number, z: number, into: THREE.Vector3) => into.set((2 * x) / wide - 1, 1 - (2 * y) / high, z).unproject(camera);
  // Both ends of a line of sight change evenly across the page, so three corners give all of them.
  const ends = ([-1, 0.5] as const).map((z, end) => {
    const origin = corner(0, 0, z, end ? far : near).clone();
    return { origin, right: corner(1, 0, z, near).clone().sub(origin), down: corner(0, 1, z, near).clone().sub(origin) };
  });
  const [from, to] = ends as [(typeof ends)[0], (typeof ends)[0]];
  const at = (end: typeof from, axis: 'x' | 'y' | 'z', x: number, y: number): number => end.origin[axis] + end.right[axis] * x + end.down[axis] * y;
  /** Where each line of sight of a row meets the ground, x then z; NaN where it does not. */
  const meets = (row: number): Float64Array => {
    const found = new Float64Array((wide + 1) * 2).fill(Number.NaN);
    for (let column = 0; column <= wide; column++) {
      const x = column + 0.5;
      const y = row + 0.5;
      const height = at(from, 'y', x, y);
      const falls = at(to, 'y', x, y) - height;
      if (height <= 0 || falls >= 0) continue;
      const share = -height / falls;
      const [ax, az] = [at(from, 'x', x, y), at(from, 'z', x, y)];
      found[column * 2] = ax + (at(to, 'x', x, y) - ax) * share;
      found[column * 2 + 1] = az + (at(to, 'z', x, y) - az) * share;
    }
    return found;
  };
  /** How much of a line at the nearest whole metre is on this sample, by how far apart samples are on the ground here. */
  const lineAt = (metre: number, right: number, down: number): number => {
    const apart = Math.abs(right - metre) + Math.abs(down - metre);
    // Lines closer together than a few pixels are a haze, so they fade out before that.
    const shows = 1.4 - 2.4 * apart * samples;
    return Math.abs(metre - Math.round(metre)) < Math.max(0.012, (apart * samples) / 2) ? Math.min(1, Math.max(0, shows)) : 0;
  };
  let next = meets(0);
  for (let row = 0; row < high; row++) {
    const here = next;
    next = meets(row + 1);
    for (let column = 0; column < wide; column++) {
      const x = here[column * 2]!;
      const z = here[column * 2 + 1]!;
      let tone = SKY_TONE;
      if (!Number.isNaN(x)) {
        const line = Math.max(lineAt(x, here[column * 2 + 2]!, next[column * 2]!), lineAt(z, here[column * 2 + 3]!, next[column * 2 + 1]!));
        tone = FLOOR_TONE - (line > 0 ? line * (FLOOR_TONE - FLOOR_LINE_TONE) : 0);
      }
      const into = (row * wide + column) * 3;
      colour[into] = tone;
      colour[into + 1] = tone + 1;
      colour[into + 2] = tone + 4;
    }
  }
}

/** Draws the scene as it stands. Whoever poses it has done so, and the camera is where it looks from. */
export function drawPicture({ scene, subjects, camera, width, height, samples = 2, floor = false, cutAbove }: PictureRequest): PictureFrame {
  const wide = width * samples;
  const high = height * samples;
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

  const light = lightOf(scene);
  const palette = new Palette(light.most);
  const maker = new RunMaker(camera, wide, high, samples, light, palette);
  const ownerOf = new Map<THREE.Object3D, number>(subjects.map((subject, index) => [subject.root, index + 1]));
  const gather = (object: THREE.Object3D, owner: number): void => {
    if (!object.visible) return;
    const mine = ownerOf.get(object) ?? owner;
    if (isDrawable(object)) maker.add(object, mine, cutAbove && mine > 0 && cutAbove.ids.has(subjects[mine - 1]!.id) ? cutAbove.height : null);
    for (const child of object.children) gather(child, mine);
  };
  gather(scene, 0);

  const count = wide * high;
  const colour = new Float32Array(count * 3);
  if (floor) drawFloor(camera, colour, wide, high, samples);
  else if (scene.background instanceof THREE.Color) {
    const background = scene.background;
    const tone = [toByte(background.r), toByte(background.g), toByte(background.b)];
    for (let index = 0; index < colour.length; index++) colour[index] = tone[index % 3]!;
  }

  const nearest = new Float32Array(count);
  const front = new Uint16Array(count);
  const solid = maker.runs.filter((run) => run.hides);
  const through = maker.runs.filter((run) => !run.hides).sort((a, b) => a.rank - b.rank || a.far - b.far);
  const bytes = palette.bytes;
  for (const run of solid) {
    const one = typeof run.colours === 'number' ? run.colours : -1;
    eachSample(run, wide, high, (sample, nearness, shade, primitive) => {
      if (nearness <= nearest[sample]!) return;
      nearest[sample] = nearness;
      front[sample] = run.owner;
      const tone = palette.at(one >= 0 ? one : (run.colours as Uint16Array)[primitive]!, Math.min(SHADES - 1, Math.max(0, Math.round(shade * (SHADES - 1)))));
      colour[sample * 3] = bytes[tone]!;
      colour[sample * 3 + 1] = bytes[tone + 1]!;
      colour[sample * 3 + 2] = bytes[tone + 2]!;
    });
  }
  for (const run of through) {
    const one = typeof run.colours === 'number' ? run.colours : -1;
    eachSample(run, wide, high, (sample, nearness, shade, primitive) => {
      if (nearness < nearest[sample]!) return;
      const tone = palette.at(one >= 0 ? one : (run.colours as Uint16Array)[primitive]!, Math.min(SHADES - 1, Math.max(0, Math.round(shade * (SHADES - 1)))));
      for (let channel = 0; channel < 3; channel++) {
        const under = colour[sample * 3 + channel]!;
        const over = bytes[tone + channel]!;
        colour[sample * 3 + channel] = run.adds ? Math.min(255, under + over * run.opacity) : under + (over - under) * run.opacity;
      }
    });
  }

  const rgb = new Uint8Array(width * height * 3);
  const each = 1 / (samples * samples);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let channel = 0; channel < 3; channel++) {
        let sum = 0;
        for (let down = 0; down < samples; down++) {
          const row = ((y * samples + down) * wide + x * samples) * 3 + channel;
          for (let across = 0; across < samples; across++) sum += colour[row + across * 3]!;
        }
        rgb[(y * width + x) * 3 + channel] = Math.round(sum * each);
      }
    }
  }
  return { width, height, rgb, subjects: coverageOf(subjects, maker.runs, front, wide, high) };
}

/** How much of the frame each subject's outline fills, and what stands in front of it. */
function coverageOf(subjects: readonly PictureSubject[], runs: readonly Run[], front: Uint16Array, wide: number, high: number): Map<string, SubjectCoverage> {
  const found = new Map<string, SubjectCoverage>();
  const met = new Uint16Array(front.length);
  const byOwner = new Map<number, Run[]>();
  for (const run of runs) if (run.owner > 0) byOwner.set(run.owner, [...(byOwner.get(run.owner) ?? []), run]);
  for (const [owner, own] of byOwner) {
    let left = wide, top = high, right = -1, bottom = -1, total = 0;
    const others = new Map<number, number>();
    for (const run of own) {
      eachSample(run, wide, high, (sample) => {
        if (met[sample] === owner) return;
        met[sample] = owner;
        total++;
        const column = sample % wide;
        const row = (sample - column) / wide;
        if (column < left) left = column;
        if (column > right) right = column;
        if (row < top) top = row;
        if (row > bottom) bottom = row;
        const before = front[sample]!;
        // Nothing solid at all is there, or it is the subject's own: it is seen.
        if (before !== owner && before !== 0) others.set(before, (others.get(before) ?? 0) + 1);
      });
    }
    if (total === 0) continue;
    const hidden = [...others.values()].reduce((sum, samples) => sum + samples, 0);
    // A see-through subject has nothing of its own in front, and is not hidden by what is behind it.
    const solid = own.some((run) => run.hides);
    found.set(subjects[owner - 1]!.id, {
      box: { left: left / wide, top: top / high, right: (right + 1) / wide, bottom: (bottom + 1) / high },
      covers: total / front.length,
      hidden: solid ? hidden / total : 0,
      hiddenBy: solid
        ? [...others].sort((a, b) => b[1] - a[1]).map(([other, samples]) => ({ id: subjects[other - 1]!.id, share: samples / total }))
        : [],
    });
  }
  return found;
}
