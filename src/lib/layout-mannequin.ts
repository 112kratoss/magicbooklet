/**
 * The mannequin's skeleton as numbers: where its hands, feet and head are for a given pose, and the
 * pose that puts a hand or a foot at a given place.
 *
 * The drawing code (src/vendor/blockout/viewport/builders.ts, `buildPerson` and `animatePerson`)
 * is the only thing that knows these proportions, and it needs three.js. A fight is worked out on
 * the server and in the browser alike, so the same skeleton is written here as plain maths;
 * `layout-mannequin.test.ts` holds the two together for every person in the catalogue.
 *
 * A body frame is the drawing code's: metres, y up from the ground, the body faces -z and its right
 * is +x. A pose is a mark's `joints`. Which way a joint turns is the renderer's, not the one the
 * motion library's notes give: a positive shoulder or hip swings the arm or leg to the FRONT, a
 * negative elbow bends the forearm to the front, a positive knee folds the shin back, and a
 * negative torsoX leans forward.
 */

import { assetSpec } from '@/vendor/blockout/engine/assets';
import type { Entity, EntityState, V3 } from '@/vendor/blockout/engine/types';

import { hasFace } from './layout-face';

export type Joints = Record<string, number>;
export type Side = 'L' | 'R';

export interface MannequinRig {
  /** Proportions against the 1.78 m reference person. */
  s: number;
  legLen: number;
  headR: number;
  torsoLen: number;
  bodyW: number;
  shoulderX: number;
  shoulderY: number;
  hipX: number;
  upperArm: number;
  lowerArm: number;
  upperLeg: number;
  lowerLeg: number;
  /** A constant forward lean the drawing code gives some people. */
  baseLean: number;
}

/** Those drawn with the proportions below. One drawn otherwise needs lengths of its own here first, or their blows end beside whoever they are aimed at. */
const DRAWN_ALIKE: ReadonlySet<string> = new Set(['person.man', 'person.woman', 'person.child', 'person.elderly', 'person.actor']);

/** Whether a person's lengths are known. One kept from a version with more people may have none here. */
export const hasMannequinRig = (assetId: string): boolean => DRAWN_ALIKE.has(assetId);

/** The skeleton of a person of the catalogue, at scale 1. */
export function mannequinRig(assetId: string): MannequinRig {
  if (!DRAWN_ALIKE.has(assetId)) throw new Error(`no skeleton is known for "${assetId}": give mannequinRig its lengths, as builders.ts draws it`);
  const height = assetSpec(assetId).height;
  const s = height / 1.78;
  const legLen = height * 0.47;
  const headR = height * 0.065;
  // The stand-in with a face has a shorter torso, so that its crown is at its catalogue height.
  const torsoLen = height - legLen - headR * 2 - (hasFace(assetId) ? 0.14 * s : 0);
  const bodyW = 0.34 * s;
  return {
    s,
    legLen,
    headR,
    torsoLen,
    bodyW,
    shoulderX: bodyW * 0.55,
    shoulderY: torsoLen * 0.92,
    hipX: bodyW * 0.28,
    upperArm: torsoLen * 0.5,
    lowerArm: torsoLen * 0.48,
    upperLeg: legLen * 0.52,
    lowerLeg: legLen * 0.48,
    baseLean: assetId === 'person.elderly' ? -0.18 : 0,
  };
}

/** An older person's back as it was drawn, and their blows aimed, until 2026-12-25: a fight saved before that keeps its marks. */
export const asOnceDrawn = (rig: MannequinRig): MannequinRig => (rig.baseLean === 0 ? rig : { ...rig, baseLean: -rig.baseLean });

/* ----------------------------------------- vectors ----------------------------------------- */

export const v3 = (x: number, y: number, z: number): V3 => ({ x, y, z });
export const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const times = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
export const mix = (a: V3, b: V3, u: number): V3 => add(a, times(sub(b, a), u));
export const lengthOf = (a: V3): number => Math.hypot(a.x, a.y, a.z);

const rotX = (p: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: p.x, y: p.y * c - p.z * s, z: p.y * s + p.z * c };
};
const rotY = (p: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c };
};
const rotZ = (p: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c, z: p.z };
};
/** The renderer's rotation, three.js 'XYZ': about z first, then y, then x. */
const turn = (p: V3, x: number, y: number, z: number): V3 => rotX(rotY(rotZ(p, z), y), x);
const unturn = (p: V3, x: number, y: number, z: number): V3 => rotZ(rotY(rotX(p, -x), -y), -z);

/* ------------------------------------- pose to places -------------------------------------- */

export interface BodyPoints {
  pelvis: V3;
  /** The front of a body blow is measured from here: the middle of the torso. */
  chest: V3;
  /** The middle of the head. */
  head: V3;
  shoulder: Record<Side, V3>;
  elbow: Record<Side, V3>;
  hand: Record<Side, V3>;
  hip: Record<Side, V3>;
  knee: Record<Side, V3>;
  foot: Record<Side, V3>;
}

const of = (joints: Joints, key: string): number => joints[key] ?? 0;
const mirrored = (side: Side): number => (side === 'L' ? 1 : -1);
const outward = (side: Side): number => (side === 'L' ? -1 : 1);

/** `bodyPitch` tips the whole body about the ground it stands on (positive: onto its back); `bodyLift` raises it, metres. */
const fromRoot = (joints: Joints, p: V3): V3 => add(rotX(p, of(joints, 'bodyPitch')), v3(0, of(joints, 'bodyLift'), 0));
const toRoot = (joints: Joints, p: V3): V3 => rotX(sub(p, v3(0, of(joints, 'bodyLift'), 0)), -of(joints, 'bodyPitch'));

const torsoAngles = (rig: MannequinRig, joints: Joints): [number, number, number] => [
  rig.baseLean * Math.max(0, Math.cos(of(joints, 'bodyPitch'))) + of(joints, 'torsoX'),
  of(joints, 'torsoY'),
  -of(joints, 'torsoZ'),
];
const torsoBase = (rig: MannequinRig): V3 => v3(0, rig.legLen + 0.08 * rig.s, 0);

/** Where the parts of a person standing in this pose are, in its body frame. */
export function bodyPoints(rig: MannequinRig, joints: Joints): BodyPoints {
  const base = torsoBase(rig);
  const torso = torsoAngles(rig, joints);
  const onTorso = (p: V3): V3 => add(base, turn(p, ...torso));
  const world = (p: V3): V3 => fromRoot(joints, p);
  const headPivot = v3(0, rig.torsoLen, 0);
  const headCentre = turn(v3(0, rig.headR + 0.06 * rig.s, 0), of(joints, 'headX'), of(joints, 'headY'), -of(joints, 'headZ'));

  const arm = (side: Side) => {
    const x = of(joints, `shoulder${side}X`);
    const z = mirrored(side) * of(joints, `shoulder${side}Z`);
    const shoulder = v3(outward(side) * rig.shoulderX, rig.shoulderY, 0);
    const elbow = add(shoulder, turn(v3(0, -rig.upperArm, 0), x, 0, z));
    const hand = add(elbow, turn(rotX(v3(0, -rig.lowerArm, 0), -of(joints, `elbow${side}`)), x, 0, z));
    return [shoulder, elbow, hand].map((p) => world(onTorso(p))) as [V3, V3, V3];
  };
  const leg = (side: Side) => {
    const x = of(joints, `hip${side}X`);
    const z = mirrored(side) * of(joints, `hip${side}Z`);
    const hip = v3(outward(side) * rig.hipX, rig.legLen, 0);
    const knee = add(hip, turn(v3(0, -rig.upperLeg, 0), x, 0, z));
    const foot = add(knee, turn(rotX(v3(0, -rig.lowerLeg, 0), -of(joints, `knee${side}`)), x, 0, z));
    return [hip, knee, foot].map(world) as [V3, V3, V3];
  };
  const [shoulderL, elbowL, handL] = arm('L');
  const [shoulderR, elbowR, handR] = arm('R');
  const [hipL, kneeL, footL] = leg('L');
  const [hipR, kneeR, footR] = leg('R');
  return {
    pelvis: world(v3(0, rig.legLen, 0)),
    chest: world(onTorso(v3(0, rig.torsoLen * 0.55, 0))),
    head: world(onTorso(add(headPivot, headCentre))),
    shoulder: { L: shoulderL, R: shoulderR },
    elbow: { L: elbowL, R: elbowR },
    hand: { L: handL, R: handR },
    hip: { L: hipL, R: hipR },
    knee: { L: kneeL, R: kneeR },
    foot: { L: footL, R: footR },
  };
}

/** What is drawn round the bones, for the 1.78 m reference person: how thick each limb is, and the boxes of the hips and a foot, by halves (builders.ts, `buildPerson`). */
const DRAWN = { thigh: 0.075, shin: 0.064, upperArm: 0.055, forearm: 0.0495, torso: 0.17, hips: { up: 0.02, y: 0.09, z: 0.1 }, foot: { up: 0.03, ahead: 0.05, x: 0.075, y: 0.03, z: 0.11 } } as const;
/** A limb is a capsule of 0.7 of its bone, in the middle of it. */
const CAPSULE_ENDS = [0.15, 0.85] as const;

/** How low what is drawn of somebody in this pose is, metres over the ground they are on: their toes, a shin's thickness and a back too, which their joints say nothing of. */
export function drawnLows(rig: MannequinRig, joints: Joints): { trunk: number; arms: number; legs: Readonly<Record<Side, number>> } {
  const { s } = rig;
  const at = bodyPoints(rig, joints);
  // The way the feet point is where a shin a quarter turn further ahead would go.
  const kicked = bodyPoints(rig, { ...joints, kneeL: of(joints, 'kneeL') - Math.PI / 2, kneeR: of(joints, 'kneeR') - Math.PI / 2 });
  const capsule = (from: V3, to: V3, thick: number): number => Math.min(...CAPSULE_ENDS.map((u) => mix(from, to, u).y)) - thick * s;
  const pitch = of(joints, 'bodyPitch');
  const shoulders = mix(at.shoulder.L, at.shoulder.R, 0.5);
  // The chest is 0.55 of the way up the back and the shoulders 0.92.
  const back = times(sub(shoulders, at.chest), 1 / 0.37);
  const trunk = Math.min(
    at.pelvis.y + (DRAWN.hips.up * Math.cos(pitch) - DRAWN.hips.y * Math.abs(Math.cos(pitch)) - DRAWN.hips.z * Math.abs(Math.sin(pitch))) * s,
    capsule(sub(at.chest, times(back, 0.55)), add(at.chest, times(back, 0.45)), DRAWN.torso),
    at.head.y - rig.headR,
  );
  const arm = (side: Side): number => Math.min(capsule(at.shoulder[side], at.elbow[side], DRAWN.upperArm), capsule(at.elbow[side], at.hand[side], DRAWN.forearm));
  const leg = (side: Side): number => {
    const down = times(sub(at.foot[side], at.knee[side]), 1 / rig.lowerLeg);
    const ahead = times(sub(kicked.foot[side], kicked.knee[side]), 1 / rig.lowerLeg);
    // Only how far each of its edges goes up or down counts, and the third is across the other two.
    const across = down.z * ahead.x - down.x * ahead.z;
    const { foot } = DRAWN;
    return Math.min(
      at.foot[side].y + (-foot.up * down.y + foot.ahead * ahead.y - foot.x * Math.abs(across) - foot.y * Math.abs(down.y) - foot.z * Math.abs(ahead.y)) * s,
      capsule(at.hip[side], at.knee[side], DRAWN.thigh),
      capsule(at.knee[side], at.foot[side], DRAWN.shin),
    );
  };
  return { trunk, arms: Math.min(arm('L'), arm('R')), legs: { L: leg('L'), R: leg('R') } };
}

/** The lowest of all that is drawn of them. */
export function lowestDrawn(rig: MannequinRig, joints: Joints): number {
  const { trunk, arms, legs } = drawnLows(rig, joints);
  return Math.min(trunk, arms, legs.L, legs.R);
}

/* ------------------------------------- places to pose -------------------------------------- */

/** The two-piece limb that hangs down -y and ends at `target`: its swing, its spread and its bend. */
function solveLimb(upper: number, lower: number, target: V3, bend: 1 | -1, near: number) {
  const far = lengthOf(target);
  const reach = Math.min(Math.max(far, Math.abs(upper - lower) + 1e-4), upper + lower - 1e-4);
  const to = far > 1e-6 ? times(target, reach / far) : v3(0, -reach, 0);
  const cosine = (reach * reach - upper * upper - lower * lower) / (2 * upper * lower);
  const fold = bend * Math.acos(Math.min(1, Math.max(-1, cosine)));
  const along = upper + lower * Math.cos(fold);
  const spread = Math.asin(Math.min(1, Math.max(-1, to.x / along)));
  const swing = Math.atan2(to.z, to.y) - Math.atan2(-lower * Math.sin(fold), -Math.cos(spread) * along);
  return { swing: swing - 2 * Math.PI * Math.round((swing - near) / (2 * Math.PI)), spread, fold };
}

/** The pose with one hand at a place of the body frame, as near as the arm is long. */
export function withHandAt(rig: MannequinRig, joints: Joints, side: Side, place: V3): Joints {
  const inTorso = unturn(sub(toRoot(joints, place), torsoBase(rig)), ...torsoAngles(rig, joints));
  const target = sub(inTorso, v3(outward(side) * rig.shoulderX, rig.shoulderY, 0));
  const { swing, spread, fold } = solveLimb(rig.upperArm, rig.lowerArm, target, 1, 1);
  return {
    ...joints,
    [`shoulder${side}X`]: swing,
    [`shoulder${side}Z`]: mirrored(side) * spread,
    [`elbow${side}`]: -fold,
  };
}

/** The pose with one foot at a place of the body frame, as near as the leg is long. */
export function withFootAt(rig: MannequinRig, joints: Joints, side: Side, place: V3): Joints {
  const target = sub(toRoot(joints, place), v3(outward(side) * rig.hipX, rig.legLen, 0));
  const { swing, spread, fold } = solveLimb(rig.upperLeg, rig.lowerLeg, target, -1, 0.3);
  return {
    ...joints,
    [`hip${side}X`]: swing,
    [`hip${side}Z`]: mirrored(side) * spread,
    [`knee${side}`]: -fold,
  };
}

/** The pose with an elbow or a knee pointed at a place, the forearm or shin folded by `fold`. */
export function withJointToward(rig: MannequinRig, joints: Joints, part: 'elbow' | 'knee', side: Side, place: V3, fold: number): Joints {
  const arm = part === 'elbow';
  const to = arm
    ? sub(unturn(sub(toRoot(joints, place), torsoBase(rig)), ...torsoAngles(rig, joints)), v3(outward(side) * rig.shoulderX, rig.shoulderY, 0))
    : sub(toRoot(joints, place), v3(outward(side) * rig.hipX, rig.legLen, 0));
  const spread = Math.asin(Math.min(1, Math.max(-1, to.x / Math.max(1e-6, lengthOf(to)))));
  const swing = Math.atan2(-to.z, -to.y);
  const root = arm ? 'shoulder' : 'hip';
  return { ...joints, [`${root}${side}X`]: swing, [`${root}${side}Z`]: mirrored(side) * spread, [`${part}${side}`]: arm ? -fold : fold };
}

/* --------------------------------------- in the scene --------------------------------------- */

export interface Stand {
  x: number;
  y: number;
  z: number;
  heading: number;
  scale: number;
}

/** A place of the body frame, in the scene. */
export const toScene = (stand: Stand, p: V3): V3 =>
  add(rotY(times(p, stand.scale), stand.heading), v3(stand.x, stand.y, stand.z));
/** A place of the scene, in the body frame. */
export const toBody = (stand: Stand, p: V3): V3 =>
  times(rotY(sub(p, v3(stand.x, stand.y, stand.z)), -stand.heading), 1 / stand.scale);

/* ---------------------------------- a person at a moment ---------------------------------- */

/** What a gait does with the hips and the back, which is not in anybody's joints (`animatePerson` in builders.ts). */
function gaitBody(gait: EntityState['gait'], rig: MannequinRig): { joints: Joints; behind: number } {
  switch (gait) {
    case 'run':
      return { joints: { torsoX: -0.15 }, behind: 0 };
    case 'crouch':
      return { joints: { bodyLift: -0.3 * rig.legLen, torsoX: -0.3 }, behind: 0 };
    case 'sit':
      return { joints: { bodyLift: 0.45 * rig.s - rig.legLen }, behind: 0 };
    case 'lie':
      return { joints: { bodyPitch: -Math.PI / 2, bodyLift: 0.18 * rig.s }, behind: 0.5 * rig.legLen };
    case 'fall':
      return { joints: { bodyPitch: 1.4, bodyLift: 0.25 * rig.s }, behind: -0.3 * rig.legLen };
    default:
      return { joints: {}, behind: 0 };
  }
}

export interface StagedBody {
  rig: MannequinRig;
  stand: Stand;
  joints: Joints;
}

/** A person as they are drawn at a moment: their trunk and head, not what a gait does with the limbs. */
export function stagedBody({ assetId, transform }: Pick<Entity, 'assetId' | 'transform'>, state: Pick<EntityState, 'position' | 'heading' | 'gait' | 'joints'>): StagedBody {
  const rig = mannequinRig(assetId);
  const own = gaitBody(state.gait, rig);
  const joints: Joints = { ...state.joints };
  for (const [key, value] of Object.entries(own.joints)) joints[key] = of(joints, key) + value;
  const behind = own.behind * transform.scale;
  const { x, y, z } = state.position;
  return { rig, joints, stand: { x: x + Math.sin(state.heading) * behind, y, z: z + Math.cos(state.heading) * behind, heading: state.heading, scale: transform.scale } };
}

/**
 * How high the crown of a person who stands straight is, at scale 1. The plain ones are drawn 8 in a
 * hundred taller than their catalogue height, and what frames them has to go by what is drawn.
 */
export function crownOf(assetId: string): number {
  const rig = mannequinRig(assetId);
  return bodyPoints({ ...rig, baseLean: 0 }, {}).head.y + rig.headR;
}

/** The middle of a head, in the scene. */
export const headOf = ({ rig, joints, stand }: StagedBody): V3 => toScene(stand, bodyPoints(rig, joints).head);

/** A place of the scene as the head has it: from its middle, y toward the crown, -z the way the face looks. */
export function fromHead({ rig, joints, stand }: StagedBody, place: V3): V3 {
  const onTorso = unturn(sub(toRoot(joints, toBody(stand, place)), torsoBase(rig)), ...torsoAngles(rig, joints));
  return sub(unturn(sub(onTorso, v3(0, rig.torsoLen, 0)), of(joints, 'headX'), of(joints, 'headY'), -of(joints, 'headZ')), v3(0, rig.headR + 0.06 * rig.s, 0));
}
