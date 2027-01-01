/**
 * The sculpted head of a stand-in with a face: a grey head whose mouth, brows and lids move.
 *
 * It is drawn by code, as every stand-in is: rings stacked from the base of the neck to the crown,
 * each ring a rounded outline, with the nose, brows, sockets, lips and chin as swellings and dips
 * on top. The mouth is a real slit (its line is two rows of points that part), with teeth, a
 * tongue and a dark inside behind it. Nothing is loaded and nothing is random, so a frame is a
 * pure function of the channels and the time, which is what an export needs.
 *
 * Units are metres. The origin is the base of the neck, +Y is up and the face looks down -Z, the
 * way the mannequin's own parts are built. The channels are `layout-face.ts`'s.
 */

import * as THREE from 'three';
import { FACE_CHANNELS, hasFace, type FaceChannel } from '@/lib/layout-face';
import { BEFORE_DRAWN_KEY, FLAT_ACCENT_KEY, THERE_KEY, type BeforeDrawn, type FlatAccent } from '@/lib/layout-view-looks';
import type { Entity } from '@/vendor/blockout/engine/types';

const DEG = Math.PI / 180;
const SKIN = 0x94949c;
const SKIN_DARK = 0x8a8a92;
const WIRE = 0x34343c;
const BROW_AND_LIP = 0x55555d;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const bell = (x: number, centre: number, width: number) => Math.exp(-(((x - centre) / width) ** 2));
const smooth = (from: number, to: number, x: number) => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/* ------------------------------------------- the shape ------------------------------------------- */

/**
 * The outline of the head at a height. `u` runs from 0 at the bottom of the chin to 1 at the crown,
 * and below 0 down the neck. `a` is the half-width, `f` how far the outline reaches forward of the
 * neck's axis and `k` how far back, all as shares of the head's height. `n` rounds the outline: 2
 * is an ellipse, less is more pointed (a chin), more is squarer (a skull).
 */
const RING_U = [-0.26, -0.14, -0.04, 0.0, 0.04, 0.1, 0.2, 0.3, 0.4, 0.5, 0.58, 0.68];
const RING_A = [0.275, 0.245, 0.248, 0.25, 0.256, 0.276, 0.306, 0.332, 0.35, 0.35, 0.348, 0.352];
const RING_F = [0.215, 0.185, 0.2, 0.3, 0.375, 0.395, 0.41, 0.418, 0.42, 0.412, 0.424, 0.42];
const RING_K = [0.29, 0.27, 0.275, 0.28, 0.29, 0.3, 0.325, 0.365, 0.4, 0.425, 0.435, 0.44];
const RING_N = [2.0, 2.0, 2.0, 1.5, 1.38, 1.5, 1.72, 1.86, 1.96, 2.08, 2.15, 2.2];
const CROWN_FROM = 0.68;

/** A smooth curve through a table's points (Catmull-Rom on uneven knots). */
function tabled(knots: readonly number[], values: readonly number[], u: number): number {
  const last = knots.length - 1;
  if (u <= knots[0]) return values[0];
  if (u >= knots[last]) return values[last];
  let i = 0;
  while (i < last - 1 && u > knots[i + 1]) i += 1;
  const u0 = knots[i];
  const u1 = knots[i + 1];
  const slope = (index: number) => {
    const before = Math.max(0, index - 1);
    const after = Math.min(last, index + 1);
    return (values[after] - values[before]) / (knots[after] - knots[before]);
  };
  const span = u1 - u0;
  const t = (u - u0) / span;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * values[i] +
    (t3 - 2 * t2 + t) * span * slope(i) +
    (-2 * t3 + 3 * t2) * values[i + 1] +
    (t3 - t2) * span * slope(i + 1)
  );
}

/** How far in the neck's lowest ring is drawn: it is under the shoulders, and a tilt that lifts it out must not show the neck from inside. */
const TUCKED_IN = 0.72;

function ringAt(u: number): { a: number; f: number; k: number; n: number } {
  if (u < RING_U[0]) return { a: RING_A[0] * TUCKED_IN, f: RING_F[0] * TUCKED_IN, k: RING_K[0] * TUCKED_IN, n: RING_N[0] };
  if (u <= CROWN_FROM) {
    return {
      a: tabled(RING_U, RING_A, u),
      f: tabled(RING_U, RING_F, u),
      k: tabled(RING_U, RING_K, u),
      n: tabled(RING_U, RING_N, u),
    };
  }
  // The skull closes as the top of an egg.
  const dome = Math.sqrt(Math.max(0, 1 - ((u - CROWN_FROM) / (1 - CROWN_FROM)) ** 2));
  const last = RING_U.length - 1;
  return { a: RING_A[last] * dome, f: RING_F[last] * dome, k: RING_K[last] * dome, n: 2.2 };
}

const MOUTH_U = 0.2;
/** The mouth's corners, as columns either side of the middle one. */
const MOUTH_HALF_COLUMNS = 5;
const COLUMNS = 72;
const FRONT = COLUMNS / 2;

/** The angle of a column round the head: 0 at the front, with more columns across the face than behind. */
function columnAngle(column: number): number {
  const t = (column / COLUMNS) * 2 - 1;
  return Math.PI * (0.55 * t + 0.45 * Math.sign(t) * Math.abs(t) ** 2.2);
}

const CORNER_ANGLE = Math.abs(columnAngle(FRONT + MOUTH_HALF_COLUMNS));

/** Whether the skin at a height and an angle from the front is brow. One even band: a thicker end toward the nose looks cross whatever the face does. */
const isBrow = (u: number, angle: number): boolean => angle > 9 * DEG && angle < 38 * DEG && u > 0.575 && u < 0.6;
/** And whether it is lip: full in the middle, thin at the corners. */
const isLip = (u: number, angle: number): boolean => angle < CORNER_ANGLE && Math.abs(u - MOUTH_U) < (angle < CORNER_ANGLE * 0.62 ? 0.021 : 0.01);

/** How far the features stand out of, or sink into, the outline, as a share of the head's height. */
function features(phi: number, u: number): number {
  const side = Math.abs(phi);
  const lips = Math.exp(-((side / (CORNER_ANGLE * 0.98)) ** 6));
  let out = 0;
  // Nose: a ridge from between the eyes down to a tip, cut off under the tip.
  const noseWidth = (10.5 - 5.5 * smooth(0.31, 0.5, u)) * DEG;
  const nose = (0.078 * bell(u, 0.335, 0.04) + 0.04 * bell(u, 0.43, 0.08)) * smooth(0.262, 0.325, u);
  out += nose * Math.exp(-((side / noseWidth) ** 2));
  out += 0.022 * bell(u, 0.318, 0.022) * bell(side, 9 * DEG, 4.5 * DEG);
  // Brow ridge and the sockets under it.
  out += 0.014 * bell(u, 0.585, 0.03) * bell(side, 30 * DEG, 24 * DEG);
  out -= 0.05 * bell(u, 0.495, 0.05) * bell(side, 21 * DEG, 13 * DEG);
  out += 0.012 * bell(u, 0.28, 0.07) * bell(side, 36 * DEG, 16 * DEG);
  // Cheekbones, temples, the corner of the jaw.
  out += 0.02 * bell(u, 0.4, 0.07) * bell(side, 48 * DEG, 18 * DEG);
  out -= 0.012 * bell(u, 0.56, 0.06) * bell(side, 72 * DEG, 14 * DEG);
  out += 0.012 * bell(u, 0.1, 0.05) * bell(side, 85 * DEG, 16 * DEG);
  // The mouth: the muzzle it sits on, two lips and the line between them.
  out += 0.022 * bell(u, 0.215, 0.075) * Math.exp(-((side / (26 * DEG)) ** 2));
  out += 0.013 * bell(u, 0.222, 0.014) * lips;
  out += 0.019 * bell(u, 0.174, 0.02) * lips;
  out -= 0.01 * bell(u, MOUTH_U, 0.007) * lips;
  out -= 0.006 * bell(u, 0.255, 0.02) * bell(side, 0, 5 * DEG);
  // Chin, and the dip between it and the lower lip.
  out += 0.028 * bell(u, 0.055, 0.05) * Math.exp(-((side / (22 * DEG)) ** 2));
  out -= 0.014 * bell(u, 0.125, 0.022) * Math.exp(-((side / (18 * DEG)) ** 2));
  // The back of the skull, and the nape under it.
  out += 0.02 * bell(u, 0.55, 0.15) * bell(side, 180 * DEG, 40 * DEG);
  out -= 0.02 * bell(u, 0.08, 0.1) * bell(side, 180 * DEG, 50 * DEG);
  return out;
}


const ROWS: readonly number[] = [
  // The neck runs on under the shoulders' slope, so a tilted head never shows where it ends.
  ...[-0.36, -0.26, -0.19, -0.12, -0.06],
  ...[-0.02, 0.01, 0.04, 0.07, 0.1, 0.13],
  ...[0.155, 0.175, 0.19, MOUTH_U, 0.212, 0.226, 0.245],
  ...[0.27, 0.3, 0.33, 0.36, 0.39, 0.42, 0.445],
  ...[0.465, 0.482, 0.5, 0.518, 0.536, 0.555],
  ...[0.575, 0.6, 0.63, 0.66, 0.69],
  ...[0.735, 0.785, 0.83, 0.872, 0.91, 0.942, 0.967, 0.985],
];
const MOUTH_ROW = ROWS.indexOf(MOUTH_U);

interface HeadMesh {
  geometry: THREE.BufferGeometry;
  /** The brows and the lips: faces of the same surface, over the same moving points. */
  brows: THREE.BufferGeometry;
  lips: THREE.BufferGeometry;
  wire: THREE.BufferGeometry;
  /** Positions at rest, three numbers a point. */
  rest: Float32Array;
  /** The surface's triangles, three points each. */
  faces: Uint16Array;
  /** How far each channel moves each point at full strength. */
  moves: Partial<Record<FaceChannel, Float32Array>>;
  /** How much of the jaw's swing each point takes. */
  jaw: Float32Array;
  hinge: { y: number; z: number };
  mouth: { y: number; z: number };
  eyes: { x: number; y: number; z: number };
}

/**
 * What is worked out once for every head of a size: a layout may hold forty of them, and a sheet of
 * its shots builds each again for every shot. Only plain arrays are shared. The attributes over them
 * are each head's own, since three.js frees an attribute with the first geometry that is thrown away.
 */
const kept = new Map<string, unknown>();
function once<Value>(name: string, size: readonly number[], make: () => Value): Value {
  const key = `${name} ${size.join(' ')}`;
  if (!kept.has(key)) kept.set(key, make());
  return kept.get(key) as Value;
}

/** A geometry that never changes, over arrays every head of the size shares. */
function sameFor(name: string, size: readonly number[], make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  const first = once(name, size, make);
  const own = new THREE.BufferGeometry();
  for (const [attribute, { array, itemSize }] of Object.entries(first.attributes as Record<string, THREE.BufferAttribute>)) {
    own.setAttribute(attribute, new THREE.BufferAttribute(array, itemSize));
  }
  if (first.index) own.setIndex(new THREE.BufferAttribute(first.index.array, 1));
  return own;
}

/** The head at rest and what moves it, of which nothing changes as it is posed. */
interface HeadShape extends Omit<HeadMesh, 'geometry' | 'brows' | 'lips' | 'wire'> {
  /** Which way each point faces while the face is still. */
  restNormals: Float32Array;
  browFaces: Uint16Array;
  lipFaces: Uint16Array;
  lines: Uint16Array;
}

/**
 * Which way each point of a surface faces, as `computeVertexNormals` has it: the sum of its
 * triangles' own directions, the larger the more. Written out, since it was most of what a moving
 * face costs: posing one takes half the time this way.
 */
function pointsFace(points: Float32Array, faces: Uint16Array, into: Float32Array): void {
  into.fill(0);
  for (let n = 0; n < faces.length; n += 3) {
    const a = faces[n] * 3;
    const b = faces[n + 1] * 3;
    const c = faces[n + 2] * 3;
    const x1 = points[c] - points[b];
    const y1 = points[c + 1] - points[b + 1];
    const z1 = points[c + 2] - points[b + 2];
    const x2 = points[a] - points[b];
    const y2 = points[a + 1] - points[b + 1];
    const z2 = points[a + 2] - points[b + 2];
    const x = y1 * z2 - z1 * y2;
    const y = z1 * x2 - x1 * z2;
    const z = x1 * y2 - y1 * x2;
    into[a] += x;
    into[a + 1] += y;
    into[a + 2] += z;
    into[b] += x;
    into[b + 1] += y;
    into[b + 2] += z;
    into[c] += x;
    into[c + 1] += y;
    into[c + 2] += z;
  }
  for (let at = 0; at < into.length; at += 3) {
    const length = Math.sqrt(into[at] ** 2 + into[at + 1] ** 2 + into[at + 2] ** 2) || 1;
    into[at] /= length;
    into[at + 1] /= length;
    into[at + 2] /= length;
  }
}

function buildHeadMesh(height: number, chinY: number): HeadMesh {
  const shape = once('head', [height, chinY], () => headShape(height, chinY));
  const position = new THREE.BufferAttribute(new Float32Array(shape.rest), 3).setUsage(THREE.DynamicDrawUsage);
  const normal = new THREE.BufferAttribute(new Float32Array(shape.restNormals), 3).setUsage(THREE.DynamicDrawUsage);
  // The brows, the lips and the lines are parts of one surface, and move with its points.
  const part = (index: Uint16Array, withNormals = true) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', position);
    if (withNormals) geometry.setAttribute('normal', normal);
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    return geometry;
  };
  return { ...shape, geometry: part(shape.faces), brows: part(shape.browFaces), lips: part(shape.lipFaces), wire: part(shape.lines, false) };
}

function headShape(height: number, chinY: number): HeadShape {
  const rows = ROWS.length;
  const gridCount = rows * COLUMNS;
  // The lower lip's own copies of the mouth line's points, between the corners.
  const lowerLip = new Map<number, number>();
  let count = gridCount + 1;
  for (let offset = -MOUTH_HALF_COLUMNS + 1; offset <= MOUTH_HALF_COLUMNS - 1; offset += 1) {
    lowerLip.set(FRONT + offset, count);
    count += 1;
  }
  const pole = gridCount;

  const rest = new Float32Array(count * 3);
  const phis = new Float32Array(count);
  const us = new Float32Array(count);
  const lower = new Uint8Array(count);
  const yOf = (u: number) => chinY + u * height;

  const place = (index: number, phi: number, u: number) => {
    const ring = ringAt(u);
    const sin = Math.abs(Math.sin(phi));
    const cos = Math.cos(phi);
    // The face's depth and the skull's meet over a band at the side, so the temple has no crease.
    const depth = ring.f + (ring.k - ring.f) * smooth(60 * DEG, 120 * DEG, Math.abs(phi));
    const radius =
      ring.a <= 1e-6 ? 0 : ((sin / ring.a) ** ring.n + (Math.abs(cos) / depth) ** ring.n) ** (-1 / ring.n);
    const r = (radius + features(phi, u)) * height;
    rest[index * 3] = r * Math.sin(phi);
    rest[index * 3 + 1] = yOf(u);
    rest[index * 3 + 2] = -r * Math.cos(phi);
    phis[index] = phi;
    us[index] = u;
  };

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) place(row * COLUMNS + column, columnAngle(column), ROWS[row]);
  }
  rest[pole * 3] = 0;
  rest[pole * 3 + 1] = yOf(1);
  rest[pole * 3 + 2] = 0;
  us[pole] = 1;
  for (const [column, index] of lowerLip) {
    place(index, columnAngle(column), MOUTH_U);
    lower[index] = 1;
  }

  // Faces. The row of faces under the mouth line hangs from the lower lip's copies.
  const faces: number[] = [];
  const browFaces: number[] = [];
  const lipFaces: number[] = [];
  const lines: number[] = [];
  const at = (row: number, column: number) => row * COLUMNS + (((column % COLUMNS) + COLUMNS) % COLUMNS);
  for (let row = 0; row < rows - 1; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      const next = (column + 1) % COLUMNS;
      let a = at(row, column);
      let d = at(row, next);
      let b = at(row + 1, column);
      let c = at(row + 1, next);
      if (row + 1 === MOUTH_ROW) {
        b = lowerLip.get(column) ?? b;
        c = lowerLip.get(next) ?? c;
      }
      if (row === MOUTH_ROW) {
        // Above the line the upper lip keeps the grid's own points.
        a = at(row, column);
        d = at(row, next);
      }
      faces.push(a, b, c, a, c, d);
      const middle = Math.abs(columnAngle(column + 0.5));
      const u = (ROWS[row] + ROWS[row + 1]) / 2;
      if (isBrow(u, middle)) browFaces.push(a, b, c, a, c, d);
      if (isLip(u, middle)) lipFaces.push(a, b, c, a, c, d);
      // Every other ring and every other column is drawn as a line: drawn all, the lines are so
      // close that a head a few metres off turns dark with them.
      if (row % 2 === 0 || row === MOUTH_ROW) lines.push(a, d);
      if (column % 2 === 0) lines.push(a, b);
    }
  }
  const top = rows - 1;
  for (let column = 0; column < COLUMNS; column += 1) {
    const next = (column + 1) % COLUMNS;
    faces.push(at(top, column), pole, at(top, next));
    if (top % 2 === 0) lines.push(at(top, column), at(top, next));
    if (column % 2 === 0) lines.push(at(top, column), pole);
  }
  // The lower lip's own edge.
  for (let offset = -MOUTH_HALF_COLUMNS; offset < MOUTH_HALF_COLUMNS; offset += 1) {
    const column = FRONT + offset;
    lines.push(lowerLip.get(column) ?? at(MOUTH_ROW, column), lowerLip.get(column + 1) ?? at(MOUTH_ROW, column + 1));
  }

  // What each channel does to each point.
  const moves: Partial<Record<FaceChannel, Float32Array>> = {};
  const moveOf = (channel: FaceChannel) => (moves[channel] ??= new Float32Array(count * 3));
  const jaw = new Float32Array(count);
  const cornerAngle = CORNER_ANGLE;
  for (let index = 0; index < count; index += 1) {
    if (index === pole) continue;
    const phi = phis[index];
    const u = us[index];
    const side = Math.abs(phi);
    const sign = Math.sign(phi);
    const outX = Math.sin(phi);
    const outZ = -Math.cos(phi);
    const below = lower[index] === 1 || u < MOUTH_U - 1e-6;
    const add = (channel: FaceChannel, dx: number, dy: number, dz: number) => {
      const move = moveOf(channel);
      move[index * 3] += dx * height;
      move[index * 3 + 1] += dy * height;
      move[index * 3 + 2] += dz * height;
    };
    const push = (channel: FaceChannel, amount: number, dy = 0) => add(channel, outX * amount, dy, outZ * amount);

    const atCorner = bell(side, cornerAngle, 10 * DEG) * bell(u, MOUTH_U, 0.06);
    const cheek = bell(side, 34 * DEG, 15 * DEG) * bell(u, 0.33, 0.07);
    const between = Math.exp(-((side / (cornerAngle * 0.82)) ** 4));
    const upperLip = between * bell(u, 0.218, 0.03) * (below ? 0 : 1);
    const lowerLipArea = between * bell(u, 0.182, 0.035) * (below ? 1 : 0);

    add('faceSmile', sign * 0.036 * atCorner, 0.042 * atCorner, 0.02 * atCorner);
    push('faceSmile', 0.02 * cheek, 0.014 * cheek);
    add('faceSmile', 0, 0, 0.006 * between * bell(u, MOUTH_U, 0.05));

    const droop = bell(side, cornerAngle, 13 * DEG) * bell(u, MOUTH_U, 0.095);
    add('faceFrown', sign * 0.004 * droop, -0.034 * droop, 0.004 * droop);
    add('faceFrown', 0, 0.003 * between * bell(u, 0.215, 0.03), 0);
    add('faceFrown', 0, 0.012 * bell(u, 0.06, 0.05) * bell(side, 0, 22 * DEG), 0);
    add('faceFrown', 0, 0.006 * lowerLipArea, 0);

    push('facePout', 0.032 * bell(u, 0.174, 0.03) * Math.exp(-((side / (cornerAngle * 0.95)) ** 2)), -0.004 * lowerLipArea);
    push('facePout', 0.014 * bell(u, 0.222, 0.025) * Math.exp(-((side / (cornerAngle * 0.85)) ** 2)));

    add('faceTeeth', 0, 0.024 * upperLip, 0.004 * upperLip);
    add('faceTeeth', 0, -0.018 * lowerLipArea, 0.004 * lowerLipArea);

    const lift = bell(side, 10 * DEG, 7 * DEG) * bell(u, 0.245, 0.035) * (below ? 0 : 1);
    add('faceSnarl', 0, 0.024 * lift, 0);
    add('faceSnarl', 0, 0.012 * bell(side, 9 * DEG, 5 * DEG) * bell(u, 0.318, 0.03), 0);
    add('faceSnarl', 0, 0.012 * upperLip, 0);

    add('faceBrowUp', 0, 0.03 * bell(u, 0.585, 0.045) * bell(side, 30 * DEG, 26 * DEG), 0);
    add('faceBrowDown', -sign * 0.006 * bell(u, 0.575, 0.04) * bell(side, 16 * DEG, 10 * DEG), 0, 0);
    add('faceBrowDown', 0, -0.03 * bell(u, 0.575, 0.04) * bell(side, 14 * DEG, 10 * DEG), 0);
    add('faceBrowDown', 0, -0.012 * bell(u, 0.575, 0.04) * bell(side, 40 * DEG, 16 * DEG), 0);

    // The skin round an eye covers most of the ball, so lids alone cannot make an eye wide.
    const atEye = bell(side, 21 * DEG, 11 * DEG);
    add('faceEyeWide', 0, 0.03 * atEye * bell(u, 0.548, 0.026), 0);
    add('faceEyeWide', 0, -0.016 * atEye * bell(u, 0.452, 0.026), 0);

    // The jaw: everything under the mouth line at the front swings; the cheeks stretch after it,
    // and the neck and the back of the head stay.
    const frontOnly = 1 - smooth(60 * DEG, 110 * DEG, side);
    const notNeck = smooth(-0.12, 0.0, u);
    const inSlit = 1 - smooth(cornerAngle * 0.7, cornerAngle + 10 * DEG, side);
    const cheekShare = 1 - smooth(0.1, 0.3, u);
    const slitShare = below ? 1 : 0;
    jaw[index] = (inSlit * slitShare + (1 - inSlit) * cheekShare) * frontOnly * notNeck;
  }

  const still = new THREE.BufferGeometry();
  still.setAttribute('position', new THREE.BufferAttribute(rest, 3));
  still.setIndex(faces);
  still.computeVertexNormals();

  const mouthIndex = MOUTH_ROW * COLUMNS + FRONT;
  const eyeRing = ringAt(0.5);
  const eyeAngle = 21 * DEG;
  const eyeRadius =
    ((Math.sin(eyeAngle) / eyeRing.a) ** eyeRing.n + (Math.cos(eyeAngle) / eyeRing.f) ** eyeRing.n) ** (-1 / eyeRing.n) +
    features(eyeAngle, 0.5);
  return {
    restNormals: still.getAttribute('normal').array as Float32Array,
    faces: new Uint16Array(faces),
    browFaces: new Uint16Array(browFaces),
    lipFaces: new Uint16Array(lipFaces),
    lines: new Uint16Array(lines),
    rest,
    moves,
    jaw,
    hinge: { y: yOf(0.42), z: 0.03 * height },
    mouth: { y: rest[mouthIndex * 3 + 1], z: rest[mouthIndex * 3 + 2] },
    eyes: { x: eyeRadius * height * Math.sin(eyeAngle), y: yOf(0.5), z: -eyeRadius * height * Math.cos(eyeAngle) },
  };
}

/* -------------------------------------------- the head -------------------------------------------- */

export interface FaceHead {
  /** The head and neck: goes under the mannequin's head joint, at the base of the neck. */
  head: THREE.Group;
  /** The slope from the neck to the shoulders, and what is in the neck: goes on the torso, at the same place. */
  yoke: THREE.Mesh;
  /** Pose the face. `pose` is a body's joints with the face over them, of which only the face's channels are read, and `who` whose it is: no two people blink together. */
  setPose(pose: Record<string, number> | undefined, time: number, who?: string): void;
}

export interface FaceHeadOptions {
  /** Chin to crown, metres. */
  height: number;
  /** The chin's height above the base of the neck, metres. */
  chinY: number;
  /** The width across the shoulders the yoke widens to, metres. */
  shoulderWidth: number;
  /** Draw the mesh's lines over the surface. */
  wire?: boolean;
}

/** How strong the lines over the head are where they are clear of each other. */
const WIRE_OPACITY = 0.32;
/** A head this many pixels tall has them whole, and one of the second none: a line is a pixel wide however small the head, so they would blacken it. */
const WIRE_FROM_PX = 90;
const WIRE_GONE_PX = 30;

const JAW_SWING = 0.4;
const BLINK_EVERY_S = 3.7;
const BLINK_FOR_S = 0.16;

/**
 * How long before a shot starts somebody last blinked, seconds, by who they are: a shot never opens
 * on a blink, and two people blink apart. The same in the studio, its clip and the server's pictures.
 */
function blinkedBefore(who: string): number {
  let hash = 2166136261;
  for (let index = 0; index < who.length; index += 1) hash = Math.imul(hash ^ who.charCodeAt(index), 16777619);
  const share = ((hash >>> 0) % 997) / 997;
  return BLINK_FOR_S * 2 + share * (BLINK_EVERY_S - BLINK_FOR_S * 5);
}

function tintable<T extends THREE.Mesh>(mesh: T, color: number): T {
  // The viewport's tint walks meshes that carry their first colour (`builders.ts`, `makeSetTint`).
  mesh.userData.origColor = color;
  return mesh;
}

/** Marks a part that must stay lighter or darker than the head when the export paints a subject one colour. */
function accent<T extends THREE.Mesh>(mesh: T, kind: FlatAccent): T {
  mesh.userData[FLAT_ACCENT_KEY] = kind;
  return mesh;
}

function skin(color = SKIN): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
}

function yokeShape(height: number, shoulderWidth: number): THREE.BufferGeometry {
  // Rings from the neck's base out and down to the shoulders: height below the neck, half-width, half-depth.
  // Above them a dome inside the neck, a little narrower than it: the neck is stiff and turns with the
  // head, so thrown back its front comes off the shoulders, and through there one would see the sky.
  const rings: [number, number, number][] = [
    [0.205 * height, 0, 0],
    [0.19 * height, 0.09 * height, 0.08 * height],
    [0.15 * height, 0.16 * height, 0.145 * height],
    [0.1 * height, 0.205 * height, 0.187 * height],
    [0.05 * height, 0.228 * height, 0.208 * height],
    [0.0, 0.235 * height, 0.215 * height],
    [0.0, 0.255 * height, 0.24 * height],
    [-0.018, 0.36 * height, 0.27 * height],
    [-0.04, shoulderWidth * 0.36, 0.34 * height],
    [-0.065, shoulderWidth * 0.5, 0.4 * height],
    [-0.11, shoulderWidth * 0.53, 0.44 * height],
    [-0.19, shoulderWidth * 0.5, 0.44 * height],
  ];
  const around = 28;
  const positions: number[] = [];
  const index: number[] = [];
  for (const [y, halfWidth, halfDepth] of rings) {
    for (let step = 0; step < around; step += 1) {
      const angle = (step / around) * Math.PI * 2;
      positions.push(Math.sin(angle) * halfWidth, y, -Math.cos(angle) * halfDepth + 0.04 * height);
    }
  }
  for (let ring = 0; ring < rings.length - 1; ring += 1) {
    for (let step = 0; step < around; step += 1) {
      const next = (step + 1) % around;
      const a = (ring + 1) * around + step;
      const b = ring * around + step;
      const c = ring * around + next;
      const d = (ring + 1) * around + next;
      index.push(a, b, c, a, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function buildYoke(height: number, shoulderWidth: number): THREE.Mesh {
  const geometry = sameFor('yoke', [height, shoulderWidth], () => yokeShape(height, shoulderWidth));
  const yoke = tintable(new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color: SKIN_DARK })), SKIN_DARK);
  yoke.name = 'face-yoke';
  return yoke;
}

const FACE_HEAD_NAME = 'face-head';

/**
 * Whether a camera is inside a head, or so close that its near plane cuts the skin open: from there
 * the picture is of the backs of the eyes and the dark of the mouth.
 */
function isInside(camera: THREE.Camera, head: THREE.Object3D, { height, chinY }: Pick<FaceHeadOptions, 'height' | 'chinY'>): boolean {
  const eye = head.worldToLocal(new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld));
  const near = (1.2 * ((camera as THREE.PerspectiveCamera).near ?? 0)) / Math.max(1e-6, head.matrixWorld.getMaxScaleOnAxis());
  // The head's half-widths (`RING_A`, `RING_F`, `RING_K`), and down to the base of the neck.
  const across = eye.x / (0.36 * height + near);
  const along = eye.z / ((eye.z < 0 ? 0.43 : 0.45) * height + near);
  const up = (eye.y - chinY - 0.42 * height) / (0.66 * height + near);
  return across * across + along * along + up * up < 1;
}

/**
 * Before a page is drawn by three.js, which has no such step for a group: each head in or out of the
 * picture, by where this camera is. The server's pictures ask each part themselves.
 */
export function beforeHeadsAreDrawn(people: Iterable<{ entity: Pick<Entity, 'assetId'>; root: THREE.Object3D }>, camera: THREE.Camera): void {
  for (const { entity, root } of people) {
    if (!hasFace(entity.assetId)) continue;
    const head = root.getObjectByName(FACE_HEAD_NAME);
    (head?.userData[BEFORE_DRAWN_KEY] as BeforeDrawn | undefined)?.(camera, 0);
  }
}

export function buildFaceHead(options: FaceHeadOptions): FaceHead {
  const { height, chinY } = options;
  const mesh = buildHeadMesh(height, chinY);
  const head = new THREE.Group();
  head.name = FACE_HEAD_NAME;
  head.userData[BEFORE_DRAWN_KEY] = ((camera) => {
    head.visible = !isInside(camera, head, options);
  }) satisfies BeforeDrawn;

  const surface = tintable(new THREE.Mesh(mesh.geometry, skin()), SKIN);
  head.add(surface);
  // Brows and lips are darker than the skin. Lit, the shape of a face says what it does; in the look
  // an export has, one colour under even light, only these say a smile from a frown.
  for (const part of [mesh.brows, mesh.lips]) {
    const material = new THREE.MeshLambertMaterial({ color: BROW_AND_LIP, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    head.add(accent(tintable(new THREE.Mesh(part, material), BROW_AND_LIP), 'shade'));
  }
  if (options.wire !== false) {
    const lines = new THREE.LineSegments(
      mesh.wire,
      new THREE.LineBasicMaterial({ color: WIRE, transparent: true, opacity: WIRE_OPACITY }),
    );
    lines.raycast = () => {};
    const place = new THREE.Vector3();
    const fade: BeforeDrawn = (camera, pixelsHigh) => {
      place.set(0, chinY + height / 2, 0).applyMatrix4(lines.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      const away = (camera as THREE.PerspectiveCamera).isPerspectiveCamera ? Math.max(1e-6, -place.z) : 1;
      const tall = (height * lines.matrixWorld.getMaxScaleOnAxis() * camera.projectionMatrix.elements[5]! * pixelsHigh) / (2 * away);
      lines.material.opacity = WIRE_OPACITY * ((lines.userData[THERE_KEY] as number | undefined) ?? 1) * Math.min(1, Math.max(0, (tall - WIRE_GONE_PX) / (WIRE_FROM_PX - WIRE_GONE_PX)));
    };
    const page = new THREE.Vector4();
    lines.onBeforeRender = (renderer, _scene, camera) => fade(camera, renderer.getCurrentViewport(page).w);
    lines.userData[BEFORE_DRAWN_KEY] = fade;
    head.add(lines);
  }

  // Ears.
  const earRing = ringAt(0.45);
  for (const side of [-1, 1]) {
    const ear = tintable(new THREE.Mesh(sameFor('ear', [], () => new THREE.SphereGeometry(1, 12, 10)), skin(SKIN_DARK)), SKIN_DARK);
    ear.scale.set(0.022 * height, 0.085 * height, 0.05 * height);
    ear.position.set(side * (earRing.a + 0.006) * height, chinY + 0.44 * height, 0.035 * height);
    ear.rotation.y = side * 0.35;
    head.add(ear);
  }

  // Eyes: a ball in each socket, an iris to show where it looks, and two lids.
  const eyeRadius = 0.066 * height;
  const lids: { upper: THREE.Mesh; lower: THREE.Mesh }[] = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.Group();
    eye.position.set(side * mesh.eyes.x, mesh.eyes.y, mesh.eyes.z + eyeRadius * 0.84);
    const ball = accent(new THREE.Mesh(sameFor('eye', [eyeRadius], () => new THREE.SphereGeometry(eyeRadius, 16, 12)), new THREE.MeshLambertMaterial({ color: 0xececf0 })), 'light');
    const iris = accent(new THREE.Mesh(sameFor('iris', [eyeRadius], () => new THREE.SphereGeometry(eyeRadius * 1.02, 18, 5, 0, Math.PI * 2, 0, 0.41)), new THREE.MeshLambertMaterial({ color: 0x2c2c32 })), 'dark');
    // A cap on the ball and not a flat disc, whose rim would stand out through a lid that is shut.
    iris.rotation.x = -Math.PI / 2;
    const upper = tintable(
      new THREE.Mesh(sameFor('upper lid', [eyeRadius], () => new THREE.SphereGeometry(eyeRadius * 1.07, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), skin()),
      SKIN,
    );
    const lower = tintable(
      new THREE.Mesh(sameFor('lower lid', [eyeRadius], () => new THREE.SphereGeometry(eyeRadius * 1.06, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)), skin()),
      SKIN,
    );
    eye.add(ball, iris, upper, lower);
    head.add(eye);
    lids.push({ upper, lower });
  }

  const ball = () => sameFor('ball', [], () => new THREE.SphereGeometry(1, 14, 10));
  // Inside the mouth. The upper teeth stay with the skull; the rest swings with the jaw.
  const dark = new THREE.MeshLambertMaterial({ color: 0x242428 });
  const tooth = new THREE.MeshLambertMaterial({ color: 0xe4e4e8, side: THREE.DoubleSide });
  const cavity = accent(new THREE.Mesh(ball(), dark), 'dark');
  cavity.scale.set(0.14 * height, 0.11 * height, 0.1 * height);
  cavity.position.set(0, mesh.mouth.y, mesh.mouth.z + 0.175 * height);
  head.add(cavity);
  const arc = (radius: number, tall: number) =>
    sameFor('teeth', [radius * height, tall * height], () => new THREE.CylinderGeometry(radius * height, radius * height, tall * height, 16, 1, true, Math.PI - 1.1, 2.2));
  const upperTeeth = accent(new THREE.Mesh(arc(0.1, 0.034), tooth), 'light');
  upperTeeth.position.set(0, mesh.mouth.y + 0.012 * height, mesh.mouth.z + 0.126 * height);
  head.add(upperTeeth);

  const jawPivot = new THREE.Group();
  jawPivot.position.set(0, mesh.hinge.y, mesh.hinge.z);
  head.add(jawPivot);
  const inJaw = (object: THREE.Object3D, x: number, y: number, z: number) => {
    object.position.set(x, y - mesh.hinge.y, z - mesh.hinge.z);
    jawPivot.add(object);
  };
  const floor = accent(new THREE.Mesh(ball(), dark), 'dark');
  floor.scale.set(0.11 * height, 0.04 * height, 0.09 * height);
  inJaw(floor, 0, mesh.mouth.y - 0.045 * height, mesh.mouth.z + 0.16 * height);
  const lowerTeeth = accent(new THREE.Mesh(arc(0.09, 0.026), tooth), 'light');
  inJaw(lowerTeeth, 0, mesh.mouth.y - 0.013 * height, mesh.mouth.z + 0.115 * height);
  const tongue = new THREE.Mesh(ball(), new THREE.MeshLambertMaterial({ color: 0x8f7a80 }));
  tongue.scale.set(0.058 * height, 0.017 * height, 0.085 * height);
  const tongueRest = { y: mesh.mouth.y - 0.024 * height, z: mesh.mouth.z + 0.135 * height };
  inJaw(tongue, 0, tongueRest.y, tongueRest.z);

  const yoke = buildYoke(height, options.shoulderWidth);

  // Every other part of a stand-in casts and takes the editor's shadows (`builders.ts`). Without
  // this its shadow on the ground has no head.
  for (const part of [head, yoke]) {
    part.traverse((object) => {
      const solid = object as THREE.Mesh;
      if (!solid.isMesh) return;
      solid.castShadow = true;
      solid.receiveShadow = true;
    });
  }

  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const normal = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
  const out = position.array as Float32Array;
  const values = new Float32Array(FACE_CHANNELS.length);
  // As it is built the face is still.
  let drawn = values.join(',');

  const setPose = (pose: Record<string, number> | undefined, time: number, who = '') => {
    for (let index = 0; index < FACE_CHANNELS.length; index += 1) {
      values[index] = clamp01(pose?.[FACE_CHANNELS[index]] ?? 0);
    }
    const value = (channel: FaceChannel) => values[FACE_CHANNELS.indexOf(channel)];
    const swing = value('faceJaw') * JAW_SWING;

    // The surface moves only when a channel has changed since it was last drawn.
    const key = values.join(',');
    if (key !== drawn) {
      drawn = key;
      out.set(mesh.rest);
      for (let index = 0; index < FACE_CHANNELS.length; index += 1) {
        const move = mesh.moves[FACE_CHANNELS[index]];
        const amount = values[index];
        if (!move || amount === 0) continue;
        for (let n = 0; n < out.length; n += 1) out[n] += move[n] * amount;
      }
      if (swing > 0) {
        for (let point = 0; point < mesh.jaw.length; point += 1) {
          const share = mesh.jaw[point];
          if (share === 0) continue;
          const angle = -swing * share;
          const y = out[point * 3 + 1] - mesh.hinge.y;
          const z = out[point * 3 + 2] - mesh.hinge.z;
          out[point * 3 + 1] = mesh.hinge.y + y * Math.cos(angle) - z * Math.sin(angle);
          out[point * 3 + 2] = mesh.hinge.z + y * Math.sin(angle) + z * Math.cos(angle);
        }
      }
      position.needsUpdate = true;
      pointsFace(out, mesh.faces, normal.array as Float32Array);
      normal.needsUpdate = true;
    }

    jawPivot.rotation.x = -swing;
    const out01 = value('faceTongue');
    // Out over the lower lip, then drooping.
    tongue.position.set(0, tongueRest.y - mesh.hinge.y + 0.026 * height * out01, tongueRest.z - mesh.hinge.z - 0.15 * height * out01);
    tongue.rotation.x = -0.4 * out01;

    // Lids. A blink comes by itself every few seconds unless the eyes are held wide or shut.
    const sinceBlink = (((time + blinkedBefore(who)) % BLINK_EVERY_S) + BLINK_EVERY_S) % BLINK_EVERY_S;
    const own = sinceBlink < BLINK_FOR_S ? 1 - Math.abs(sinceBlink / BLINK_FOR_S - 0.5) * 2 : 0;
    const wide = value('faceEyeWide');
    const shut = Math.max(value('faceBlink'), wide > 0.4 ? 0 : own);
    const squint = value('faceSquint');
    for (const lid of lids) {
      // A lid is half a shell round the ball. Turned back it bares the ball; turned forward it covers it.
      lid.upper.rotation.x = 0.26 + 0.42 * wide - 1.5 * shut - 0.14 * squint;
      lid.lower.rotation.x = -0.34 - 0.14 * wide + 0.42 * shut + 0.36 * squint;
    }
  };
  setPose(undefined, 0);

  return { head, yoke, setPose };
}
