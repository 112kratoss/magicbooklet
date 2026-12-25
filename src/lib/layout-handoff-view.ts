/**
 * What a shot shows, in the words a prompt uses: who is where in the picture, how much of them, and
 * from which side. The numbers are the shot report's own projection; this adds only the words.
 * Read by the handoff (layout-handoff.ts) and by every module that adds moments to it
 * (layout-handoff-moments.ts), so that all of them say a place the same way.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { ActorMark, CameraState, Entity, EntityState, ShotState, V3 } from '@/vendor/blockout/engine/types';

import { LAYOUT_KIT_IDS, type LayoutDoc, type LayoutScene, type LayoutShot } from './layout-doc-limits';
import { crowdOf } from './layout-crowd';
import { liesAt } from './layout-fight';
import { entitiesInShot, isPresentAt } from './layout-presence';
import { crowdDoes, crowdFacesOneWay, crowdSeen, sizedAcross, sizedCorners, whatItIs, type CrowdSeen } from './layout-handoff-size';
import { projectPoint, sizeFromFill } from './layout-shot-report';
import { nearestSeen } from './layout-view-range';

const DEGREES = 180 / Math.PI;

export interface LayoutSubjectSeen {
  /** Whether the middle of any part of it is in the picture. */
  inFrame: boolean;
  /** Where its middle stands across the picture: 0 the left edge, 1 the right. */
  across: number;
  /** Its height as a share of the picture's. Over 1, it is taller than the picture. */
  tall: number;
  /** Whether nothing of it is cut by an edge. */
  whole: boolean;
  /** The edge that cuts it, where one does. */
  cutBy: 'left' | 'right' | 'top' | 'bottom' | null;
  topIn: boolean;
  bottomIn: boolean;
  /** Which way it is turned, seen from the camera. */
  facing: 'front' | 'back' | 'left' | 'right';
  metresAway: number;
  /** How far ahead of the camera the nearest of it is. */
  metresAhead: number;
  /** Of a crowd: who of it is in the picture. */
  crowd?: CrowdSeen;
}

export interface LayoutShotView {
  scene: LayoutScene;
  shot: LayoutShot;
  /** The subjects a prompt speaks of: those with a label, any person, animal or vehicle, and any thing whose marks take it somewhere. */
  subjects: readonly Entity[];
  /** Everything at a moment, as the engine plays it. */
  at(time: number): ShotState;
  stateOf(entityId: string, time: number): EntityState | undefined;
  /** How a subject looks from the camera at a moment. Undefined where it is not in the scene. */
  seen(entityId: string, time: number): LayoutSubjectSeen | undefined;
  /** What the prompt calls it: its label, or "the sedan", told apart from others of its kind. */
  nameOf(entityId: string): string;
}

/** Somebody or something that goes about: a person, an animal, a vehicle. */
export const isMover = (entity: Entity): boolean => ['people', 'animals', 'vehicles'].includes(assetSpec(entity.assetId).category);

/** Nearer than this to where it was is the same place, metres. */
export const SAME_PLACE_M = 0.4;

export const marksOf = (scene: LayoutScene, entityId: string): readonly ActorMark[] => scene.blocking[0]?.tracks.find((track) => track.entityId === entityId)?.marks ?? [];

function goesSomewhere(scene: LayoutScene, entity: Entity): boolean {
  const marks = marksOf(scene, entity.id);
  return marks.some(({ position: { x, y, z }, via }) => Boolean(via?.length) || Math.hypot(x - marks[0]!.position.x, y - marks[0]!.position.y, z - marks[0]!.position.z) >= SAME_PLACE_M);
}

function corners(entity: Entity, position: V3, heading: number): V3[] {
  const sized = sizedCorners(entity, position, heading);
  if (sized) return sized;
  const spec = assetSpec(entity.assetId);
  const height = entityHeight(entity.assetId, entity.transform.scale, entity.params);
  if (spec.category === 'people') return [position, { ...position, y: position.y + height }];
  const long = spec.footprint * entity.transform.scale;
  const wide = ['wheeled', 'rail', 'flying', 'quadruped'].includes(spec.motion) ? Math.max(0.25, long * 0.4) : long;
  const forward = { x: -Math.sin(heading), z: -Math.cos(heading) };
  return [0, height].flatMap((y) =>
    [1, -1].flatMap((along) =>
      [1, -1].map((across) => ({
        x: position.x + forward.x * long * along - forward.z * wide * across,
        y: position.y + y,
        z: position.z + forward.z * long * along + forward.x * wide * across,
      })),
    ),
  );
}

/** The edge most of what is outside the picture is past. */
function edgeOf(points: ReadonlyArray<{ x: number; y: number }>): LayoutSubjectSeen['cutBy'] {
  const past = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const { x, y } of points) {
    past.left = Math.max(past.left, -x);
    past.right = Math.max(past.right, x - 1);
    past.top = Math.max(past.top, -y);
    past.bottom = Math.max(past.bottom, y - 1);
  }
  const [edge, by] = (Object.entries(past) as Array<[NonNullable<LayoutSubjectSeen['cutBy']>, number]>).reduce((most, one) => (one[1] > most[1] ? one : most));
  return by > 0 ? edge : null;
}

function see(camera: CameraState, aspect: number, entity: Entity, position: V3, heading: number): LayoutSubjectSeen {
  const height = entityHeight(entity.assetId, entity.transform.scale, entity.params);
  const near = nearestSeen(entity);
  const points = Array.from({ length: 13 }, (_, step) => projectPoint(camera, aspect, { ...position, y: position.y + (height * step) / 12 }));
  const ahead = points.filter((point) => point.depth >= near);
  const within = ahead.filter((point) => point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1);
  const middle = within.length > 0 ? within : ahead;
  // A crowd is its people, and a wide thing more than its middle line.
  const crowd = crowdSeen(camera, aspect, entity, position, heading);
  const sized = within.length > 0 ? null : sizedAcross(camera, aspect, entity, position, heading);
  const box = corners(entity, position, heading).map((point) => projectPoint(camera, aspect, point));
  const [bottom, top] = [points[0]!, points[points.length - 1]!];
  const inPicture = (point: { depth: number; x: number; y: number }) => point.depth >= near && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
  // The angle from where it faces to the camera, seen from above: + is the camera on its left.
  const forward = { x: -Math.sin(heading), z: -Math.cos(heading) };
  const to = { x: camera.position.x - position.x, z: camera.position.z - position.z };
  const turned = -Math.atan2(forward.x * to.z - forward.z * to.x, forward.x * to.x + forward.z * to.z) * DEGREES;
  return {
    inFrame: crowd ? crowd.shown > 0 : within.length > 0 || sized !== null,
    across: crowd?.across ?? sized ?? (middle.length > 0 ? middle.reduce((sum, point) => sum + point.x, 0) / middle.length : 0.5),
    tall: crowd?.tall ?? (ahead.length > 1 ? Math.abs(ahead[0]!.y - ahead[ahead.length - 1]!.y) : 0),
    whole: crowd ? crowd.shown === crowd.of : box.every(inPicture),
    ...(crowd ? { crowd } : {}),
    cutBy: edgeOf(box.filter((point) => point.depth >= near)),
    topIn: inPicture(top),
    bottomIn: inPicture(bottom),
    facing: Math.abs(turned) < 50 ? 'front' : Math.abs(turned) > 130 ? 'back' : turned > 0 ? 'left' : 'right',
    metresAway: Math.hypot(to.x, camera.position.y - position.y - height / 2, to.z),
    metresAhead: Math.max(NEAR, Math.min(...box.map((point) => point.depth))),
  };
}

/** The time between two looks at a shot. */
export const STEP_S = 0.1;

/** When a shot is looked at: a tenth of a second apart, its two ends among them. Always the same moments, since the view works each out once. */
export function timesOf({ shot }: LayoutShotView): number[] {
  const steps = Math.max(1, Math.round(shot.duration / STEP_S));
  return Array.from({ length: steps + 1 }, (_, step) => (shot.duration * step) / steps);
}

const ORDER = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

function namesOf(subjects: readonly Entity[]): Map<string, string> {
  const base = (entity: Entity) => entity.label?.text ?? assetSpec(entity.assetId).promptNoun.replace(/^an? /u, '');
  const names = new Map<string, string>();
  for (const entity of subjects) {
    const alike = subjects.filter((other) => base(other) === base(entity));
    const place = alike.indexOf(entity);
    const word = ORDER[place] ?? `${place + 1}th`;
    if (entity.label) names.set(entity.id, alike.length > 1 ? `${base(entity)} (the ${word})` : base(entity));
    else names.set(entity.id, alike.length > 1 ? `the ${word} ${base(entity)}` : `the ${base(entity)}`);
  }
  return names;
}

export function viewLayoutShot(doc: LayoutDoc, shotId: string): LayoutShotView {
  const stored = doc.scenes.find((candidate) => candidate.shots.some((shot) => shot.id === shotId));
  if (!stored) throw new Error(`no shot "${shotId}"`);
  const shot = stored.shots.find((candidate) => candidate.id === shotId)!;
  const entities = entitiesInShot(stored, shot);
  const scene: LayoutScene = entities === stored.entities ? stored : { ...stored, entities };
  const evaluator = new ShotEvaluator(scene, shot);
  const aspect = ASPECT_RATIOS[shot.aspect];
  const byId = new Map(scene.entities.map((entity) => [entity.id, entity]));
  const subjects = scene.entities.filter((entity) => !LAYOUT_KIT_IDS.has(entity.assetId) && (entity.label !== undefined || isMover(entity) || goesSomewhere(scene, entity)));
  const names = namesOf(subjects);
  // The same few moments are asked for again and again: by each subject, and by each lane's moments.
  const played = new Map<number, ShotState>();
  const at = (time: number): ShotState => {
    const known = played.get(time);
    if (known) return known;
    const state = evaluator.evaluate(time);
    played.set(time, state);
    return state;
  };
  const stateOf = (entityId: string, time: number) => at(time).entities.find((state) => state.entityId === entityId);
  return {
    scene,
    shot,
    subjects,
    at,
    stateOf,
    seen(entityId, time) {
      const entity = byId.get(entityId);
      const state = stateOf(entityId, time);
      if (!entity || !state) return undefined;
      const seen = see(at(time).camera, aspect, entity, state.position, state.heading);
      // Who has not appeared yet, or is gone, is in no part of the picture.
      return isPresentAt(entity.presence, time) ? seen : { ...seen, inFrame: false };
    },
    nameOf(entityId) {
      const entity = byId.get(entityId);
      return names.get(entityId) ?? (entity ? `the ${assetSpec(entity.assetId).promptNoun.replace(/^an? /u, '')}` : entityId);
    },
  };
}

/* ------------------------------------------ words ------------------------------------------ */

/** A place across the picture: "on the left". */
export function acrossWords(share: number): string {
  // Judged as it is printed, so 54% is never "in the centre" in one line and "right of centre" in the next.
  const across = Math.round(share * 100) / 100;
  if (across < 0.12) return 'at the left edge';
  if (across < 0.38) return 'on the left';
  if (across < 0.46) return 'left of centre';
  if (across <= 0.54) return 'in the centre';
  if (across <= 0.62) return 'right of centre';
  if (across <= 0.88) return 'on the right';
  return 'at the right edge';
}

/** The same with its number, for a model that is not shown the clip: "on the left (29% across)". */
export const placeWords = (across: number, withNumbers: boolean): string =>
  withNumbers ? `${acrossWords(across)} (${Math.round(across * 100)}% across)` : acrossWords(across);

const SHARES: ReadonlyArray<readonly [number, string]> = [
  [0.1, 'a tenth of'],
  [0.2, 'a fifth of'],
  [0.25, 'a quarter of'],
  [0.33, 'a third of'],
  [0.5, 'half'],
  [0.67, 'two thirds of'],
  [0.75, 'three quarters of'],
];

/** How tall something stands in the picture: "about half the frame's height". */
export function tallWords(tall: number): string {
  if (tall > 1.05) return 'taller than the frame';
  if (tall < 0.07) return 'tiny in the frame';
  if (tall > 0.85) return "nearly the frame's height";
  const [, words] = SHARES.reduce((best, share) => (Math.abs(share[0] - tall) < Math.abs(best[0] - tall) ? share : best));
  return `about ${words} the frame's height`;
}

/** Whether somebody lies: told to, or knocked down, which tips the whole body and leaves the gait as it was. */
export const isLying = (state: EntityState | undefined): boolean => state !== undefined && (state.gait === 'lie' || liesAt(state));

/** Whether a camera looks so steeply down that it sees no side of anybody, nor how tall they are. */
export const looksStraightDown = ({ tilt }: CameraState): boolean => tilt * DEGREES <= -75;

/** How far a crowd reaches across the picture: "across the whole width", "on the left (0% to 41% across)". */
function spreadWords({ across, from, to }: CrowdSeen, withNumbers: boolean): string {
  if (from < 0.15 && to > 0.85) return 'across the whole width';
  return withNumbers ? `${acrossWords(across)} (${Math.round(from * 100)}% to ${Math.round(to * 100)}% across)` : acrossWords(across);
}

/** How many of a crowd the picture holds, where it is not all of them: "about 150 of them in the frame". */
function shownWords({ shown, of }: CrowdSeen): string[] {
  if (shown === of) return [];
  return [shown < 20 ? `${shown} of them in the frame` : `about ${Math.round(shown / 10) * 10} of them in the frame`];
}

/** Its name with what it is, the first time it is spoken of: "FANS, 200 people in rows,", "TITAN, 60 m tall,". */
export function introducedAs(view: LayoutShotView, entity: Entity): string {
  const what = whatItIs(entity);
  return what ? `${view.nameOf(entity.id)}, ${what},` : view.nameOf(entity.id);
}

/** How a subject reads at a moment: "on the right (77% across), from behind, head to toe, about half the frame's height". */
export function lookWords(view: LayoutShotView, entity: Entity, time: number, withNumbers: boolean): string | null {
  const seen = view.seen(entity.id, time);
  if (!seen?.inFrame) return null;
  const { category } = assetSpec(entity.assetId);
  const words = [seen.crowd ? spreadWords(seen.crowd, withNumbers) : placeWords(seen.across, withNumbers)];
  // Which way they are turned and how tall they stand is of somebody on their feet.
  if (isLying(view.stateOf(entity.id, time))) return [...words, 'lying down'].join(', ');
  const crowd = crowdOf(entity);
  if (['people', 'animals', 'vehicles'].includes(category) && (!crowd || crowdFacesOneWay(crowd)) && !looksStraightDown(view.at(time).camera)) {
    words.push({ front: 'facing us', back: 'from behind', left: 'facing left', right: 'facing right' }[seen.facing]);
  }
  const does = crowdDoes(entity, view.stateOf(entity.id, time));
  if (does === 'kneel') words.push('kneeling');
  if (does === 'sit' || (!crowd && view.stateOf(entity.id, time)?.gait === 'sit')) words.push('sitting');
  return (withNumbers ? [...words, ...sizeWords(view, entity, time)] : words).join(', ');
}

/**
 * How large a subject is and what cuts it, for a model that is not shown the clip: "head to toe",
 * "about half the frame's height"; "about a third of the frame's height", "cut by the left edge".
 */
export function sizeWords(view: LayoutShotView, entity: Entity, time: number): string[] {
  const seen = view.seen(entity.id, time);
  const state = view.stateOf(entity.id, time);
  if (!seen?.inFrame) return [];
  if (isLying(state)) return ['lying down'];
  const isFromAbove = looksStraightDown(view.at(time).camera);
  if (seen.crowd) return [...shownWords(seen.crowd), ...(isFromAbove ? [] : [`the nearest ${tallWords(seen.tall)}`])];
  if (isFromAbove) return [];
  if (assetSpec(entity.assetId).category === 'people' && state?.gait !== 'sit') {
    const body = seen.topIn && seen.bottomIn ? 'head to toe' : bodyWords(seen);
    return seen.tall <= 1.05 ? [body, tallWords(seen.tall)] : [body];
  }
  return [tallWords(seen.tall), ...(seen.cutBy ? [`cut by the ${seen.cutBy} edge`] : [])];
}

/** A person cut by the frame, by the report's own shot sizes. */
function bodyWords({ topIn, tall }: LayoutSubjectSeen): string {
  if (!topIn) return 'their head out of the frame';
  if (tall < 1.4) return 'cut at the legs';
  return { EWS: 'cut at the legs', WS: 'cut at the legs', FS: 'cut at the legs', MS: 'from the waist up', MCU: 'from the chest up', CU: 'head and shoulders', ECU: 'the face filling the frame' }[sizeFromFill(tall)];
}

/** Seconds as a prompt writes them: "5.5", "6". */
export const secondsWords = (time: number): string => String(Math.round(time * 10) / 10);
