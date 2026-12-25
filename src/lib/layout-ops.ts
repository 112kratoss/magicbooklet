/**
 * Applying operations to a layout (plan decision 1).
 *
 * `applyLayoutOps(doc, ops)` is all or nothing, in three steps:
 *   1. every operation is parsed against its schema (layout-op-schemas.ts), and every schema error
 *      comes back with the index of its operation;
 *   2. the operations are applied in order to a copy of the document;
 *   3. the result is held to `validateLayoutDoc`, so a batch that would leave a broken document
 *      (a person at car speed, a forty-first entity) is refused whole.
 * It returns the new document, or the errors. It never returns a half-applied document and never
 * touches the one it was given, which must itself be a valid layout.
 *
 * Nothing here reads a clock or rolls a die: ids come from the caller, a mark's id is derived
 * (layout-doc.ts), and a routine's seed is the operation's own or a hash of the operation. The
 * same operations on the same document give a byte-identical document.
 *
 * Staging a routine, applying a motion or an action preset and applying a camera move follow what
 * Blockout's editor does with the engine's generators (`spawnChoreography`, `choreographEntities`,
 * `applyMotionToEntities`, `applyActionToEntities` in its `src/renderer/store.ts`, and
 * `applyCameraMove` in `src/renderer/viewport/SceneManager.ts`, by Sam Wasserman, Apache-2.0; see
 * docs/third-party-notices.md). Here the subject is named by id where the editor took the
 * selection, and ids and seeds are given or derived where the editor drew them at random.
 */

import { ACTION_PRESETS } from '@/vendor/blockout/engine/action-presets';
import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import { verticalFov } from '@/vendor/blockout/engine/camera';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import {
  buildRoutine,
  choreoEndings,
  choreoStyles,
  type ChoreoEntitySpec,
} from '@/vendor/blockout/engine/choreography';
import { layoutShakesAt, ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { generateSequence } from '@/vendor/blockout/engine/sequences';
import type { ActorMark, CameraMark, CameraState, Entity, EntityState, GaitId, V3 } from '@/vendor/blockout/engine/types';

import {
  LayoutFramingError,
  aimAngles,
  clampCameraHeight,
  focalLengthAt,
  frameSubjectsPose,
} from './layout-camera-framing';
import { moveAtSubjectScale } from './layout-camera-scale';
import { LAYOUT_CAMERA_JUMP_WAY_OUT, layoutCameraJumps, layoutCameraJumpWords, type LayoutCameraJump } from './layout-camera-jumps';
import { cameraMoveInWindow, cameraMoveStart, withListedTravels, withoutSpentTravels, withoutTravel } from './layout-camera-window';
import {
  cloneLayoutData,
  defaultLayoutEnvironment,
  hashLayoutSeed,
  layoutKitId,
  LayoutMarkIdsSpentError,
  layoutTakeId,
  nameActorMarks,
  nameCameraMarks,
  newLayoutScene,
  newLayoutShot,
} from './layout-doc';
import {
  LAYOUT_KIT_IDS,
  LAYOUT_LIMITS as LIMITS,
  layoutFaceBeats,
  layoutMovesByGait,
  type LayoutBlockingTake as BlockingTake,
  type LayoutActorMark,
  type LayoutDoc,
  type LayoutEntity,
  type LayoutFocusPull,
  type LayoutScene as Scene,
  type LayoutShot as Shot,
} from './layout-doc-limits';
import { builtSize, isLayoutShape, LAYOUT_BUILT_ASSET_ID, layoutEntityBox, layoutHeightRange, shapeSize, sizeParams, storedPart } from './layout-entity-size';
import { crowdFault, crowdOf, crowdSize, crowdsFault, CROWD_COUNT, isLayoutCrowd, LAYOUT_CROWD_ASSET_ID, type LayoutCrowd } from './layout-crowd';
import { layoutGround, standsOnGround, type LayoutGround } from './layout-ground';
import { onwardParams } from './layout-set-onward';
import { isLayoutStage, LAYOUT_STAGES, stageFault, stageOf, stageParams, type LayoutStage } from './layout-stages';
import { canChase, planFootChase, type ChasePerformer } from './layout-chase';
import { broughtDown, broughtDownInWords, directFight, fightLevels, fightPace, getsUp, idleRiseEnds, liesAt, LYING_TRAVEL_M, STEP_DOWN_M, type FightMark } from './layout-fight';
import { blowsLostBy } from './layout-fight-reach';
import { crownOf } from './layout-mannequin';
import { FALL_SECONDS, RISE_SECONDS, UP_AND_A_STEP_S } from './layout-fight-moves';
import { planFightRoutine, type FightRoutine } from './layout-fight-routine';
import { libraryPose } from './layout-motion-pose';
import { getsUpFromPose, keptOnTheFloor, motionMarks, risesOffTheFloor, turnedWith } from './layout-motion-play';
import { LAYOUT_CUES, type LayoutCue } from './layout-cues';
import { leanScene } from './layout-lean-scene';
import { isSatOn } from './layout-seats';
import { LAYOUT_LAMP_DEFAULTS, LAYOUT_LAMP_REACH_M, LAYOUT_LAMPS_PER_SCENE, headingOfSide, sunAzimuthFromHeading, type LayoutLamp } from './layout-light';
import { layoutLegSpeed, layoutRunSpeed, validateLayoutDoc, type LayoutDocIssue } from './layout-doc-validator';
import { FACE_ASSET_IDS, faceBeats, hasFace, type FaceBeat } from './layout-face';
import {
  AURA_OVER_HOST,
  EFFECT_KINDS,
  effectFamilies,
  effectFollows,
  effectKind,
  effectReaches,
  type EffectKindSpec,
  type EffectPart,
  type LayoutEffect,
  type LayoutEffectAnchor,
} from './layout-effects';
import { BlowReader, BlowTies, goesOnBlows, landedBlows, type FollowedBlow } from './layout-effects-blows';
import { layoutBlowTimes, isOnBlow } from './layout-fight-blows';
import { applyLayoutFilm, keepFilmSpeedsWithin, layoutFilmUse } from './layout-film-ops';
import {
  LAYOUT_OPS,
  LAYOUT_OP_NAMES,
  type LayoutActorMarkInput,
  type LayoutCameraMarkInput,
  type LayoutOp,
  type LayoutOpName,
  type LayoutOpOf,
} from './layout-op-schemas';
import { presenceFault, type LayoutPresenceSpan } from './layout-presence';

export interface LayoutOpError {
  /**
   * Index of the operation in the batch. -1 for the batch as a whole, and for a problem in a part
   * of the document that no operation of the batch touched.
   */
  index: number;
  op?: string;
  /** The field of the operation at fault; where `inDocument` is set, the place in the document. */
  path?: string;
  message: string;
  /**
   * Set when the operations all applied and the document they left was what was wrong (a mark no
   * one can reach in time, a cap passed). `index` and `op` then name the last operation that wrote
   * the part of the document at fault.
   */
  inDocument?: true;
}

export interface LayoutApplyOptions {
  /**
   * Told of an error that was not a refusal: a bug, here or in the engine. The caller of the batch
   * is told only that the operation could not be applied, never the error's own text.
   */
  onInternalError?: (error: unknown, index: number) => void;
}

export type LayoutApplyResult =
  | {
      ok: true;
      doc: LayoutDoc;
      progress: string[];
      /** What became of effects that were on a blow, where the batch moved or removed any: their words are in `progress` too. */
      followed?: FollowedBlow[];
    }
  | { ok: false; errors: LayoutOpError[] };

class ApplyError extends Error {
  constructor(
    message: string,
    readonly path?: string,
    /** What else is wrong with the same operation, where that is known too. */
    readonly more: readonly { path: string; message: string }[] = [],
  ) {
    super(message);
  }
}

const DEG = Math.PI / 180;
const toRad = (degrees: number): number => degrees * DEG;
/** Two times closer than this are the same time. */
const SAME_TIME = 1e-6;
const DEFAULT_LABEL_COLOR = '#3b82f6';
const ROUTINE_LABEL_COLOR = '#8b8d98';

/* ------------------------------------------ lookups ------------------------------------------ */

function allIds(doc: LayoutDoc): Set<string> {
  const ids = new Set<string>();
  for (const scene of doc.scenes) {
    ids.add(scene.id);
    for (const entity of scene.entities) ids.add(entity.id);
    for (const shot of scene.shots) ids.add(shot.id);
    for (const take of scene.blocking) ids.add(take.id);
    for (const effect of scene.effects ?? []) ids.add(effect.id);
  }
  for (const film of doc.films ?? []) ids.add(film.id);
  return ids;
}

const effectIn = (doc: LayoutDoc, effectId: string): { scene: Scene; effect: LayoutEffect } | null => {
  for (const scene of doc.scenes) {
    const effect = scene.effects?.find((candidate) => candidate.id === effectId);
    if (effect) return { scene, effect };
  }
  return null;
};

/** The shape and the rate a new shot takes: the ones every shot of the layout has, where they agree. */
function sharedShotFormat(doc: LayoutDoc): Partial<Pick<Shot, 'aspect' | 'fps'>> {
  const shots = doc.scenes.flatMap((scene) => scene.shots);
  const { aspect, fps } = shots[0] ?? {};
  return {
    ...(aspect !== undefined && shots.every((shot) => shot.aspect === aspect) ? { aspect } : {}),
    ...(fps !== undefined && shots.every((shot) => shot.fps === fps) ? { fps } : {}),
  };
}

function requireFreeId(doc: LayoutDoc, value: string, path: string): void {
  const held = effectIn(doc, value);
  if (held) throw new ApplyError(`id "${value}" is already used, by the ${effectKind(held.effect.kind).name.toLowerCase()} in scene "${held.scene.id}"; choose another`, path);
  if (allIds(doc).has(value)) throw new ApplyError(`id "${value}" is already used`, path);
}

function findScene(doc: LayoutDoc, sceneId: string): Scene {
  const scene = doc.scenes.find((candidate) => candidate.id === sceneId);
  if (!scene) throw new ApplyError(`no scene "${sceneId}"`, 'sceneId');
  return scene;
}

function takeOf(scene: Scene, shot: Shot): BlockingTake {
  const take = scene.blocking.find((candidate) => candidate.id === shot.blockingTakeId);
  if (!take) throw new ApplyError(`shot "${shot.id}" has no blocking take`, 'shotId');
  return take;
}

function findShot(doc: LayoutDoc, shotId: string): { scene: Scene; shot: Shot; take: BlockingTake } {
  for (const scene of doc.scenes) {
    const shot = scene.shots.find((candidate) => candidate.id === shotId);
    if (shot) return { scene, shot, take: takeOf(scene, shot) };
  }
  throw new ApplyError(`no shot "${shotId}"`, 'shotId');
}

function findEntity(doc: LayoutDoc, entityId: string, path = 'entityId'): { scene: Scene; entity: LayoutEntity } {
  for (const scene of doc.scenes) {
    const entity = scene.entities.find((candidate) => candidate.id === entityId);
    if (entity) return { scene, entity };
  }
  if (effectIn(doc, entityId)) throw new ApplyError(`"${entityId}" is an effect, not an entity: change it with set_effect, or take it away with remove_entity`, path);
  throw new ApplyError(`no entity "${entityId}"`, path);
}

function entityInScene(scene: Scene, entityId: string, path = 'entityId'): Entity {
  const entity = scene.entities.find((candidate) => candidate.id === entityId);
  if (!entity) throw new ApplyError(`no entity "${entityId}" in scene "${scene.id}"`, path);
  return entity;
}

const isKit = (entity: Entity): boolean => LAYOUT_KIT_IDS.has(entity.assetId);

/** An entity that can be given marks, ridden, aimed at or mounted: anything but the environment kit. */
function subjectInScene(scene: Scene, entityId: string, path = 'entityId'): Entity {
  const entity = entityInScene(scene, entityId, path);
  if (isKit(entity)) throw new ApplyError('the environment kit is the set: it is not a subject', path);
  return entity;
}

/**
 * Makes a thing the size an operation asks for in metres. `heightM` keeps its proportions and so is
 * a scale; `size` is a shape's own, kept by axis, with its scale back at 1 so that it is metres.
 */
function resize(entity: Entity, { scale: asked, heightM, size }: { scale?: number; heightM?: number; size?: Partial<V3> }): void {
  if (asked === undefined && heightM === undefined && size === undefined) return;
  const { name } = assetSpec(entity.assetId);
  if (isLayoutCrowd(entity)) {
    // Back to its own size, which is the one it has.
    if (asked === 1) return;
    throw new ApplyError('a crowd is people of an ordinary height: for more room or more people send add_crowd again for its id', size !== undefined ? 'size' : heightM !== undefined ? 'heightM' : 'scale');
  }
  if (heightM !== undefined) {
    const scale = heightM / entityHeight(entity.assetId, 1, entity.params);
    if (scale < LIMITS.scaleMin || scale > LIMITS.scaleMax) {
      const { least, most } = layoutHeightRange(entity);
      throw new ApplyError(`${name} can be ${least} to ${most} m tall`, 'heightM');
    }
    entity.transform.scale = scale;
  }
  if (size !== undefined) {
    if (!isLayoutShape(entity.assetId)) {
      const instead = entity.parts ? 'send heightM, or build_object again with its parts,' : 'send heightM';
      throw new ApplyError(`only a shape has a size by axis: ${instead} for ${name}`, 'size');
    }
    if (size.x === undefined && size.y === undefined && size.z === undefined) throw new ApplyError('give at least one of x, y and z', 'size');
    // A side made thinner than one may be given, by a scale, is as thin as one may be.
    const { x, y, z } = shapeSize(entity);
    entity.params = sizeParams({ x: Math.max(LIMITS.sizeMinM, x), y: Math.max(LIMITS.sizeMinM, y), z: Math.max(LIMITS.sizeMinM, z), ...size });
    entity.transform.scale = 1;
  }
  refuseTooLarge(entity, size !== undefined ? 'size' : heightM !== undefined ? 'heightM' : 'scale');
}

/** How large a thing is by each side: a shape's own in metres, anything else by its scale. */
function sidesOf(entity: Entity): V3 {
  const { scale } = entity.transform;
  return isLayoutShape(entity.assetId) ? shapeSize(entity) : { x: scale, y: scale, z: scale };
}

/**
 * A seat is a place on what is ridden, and goes out and up with it: on a horse made twice as tall the
 * rider is still on its back. `was` and `now` are how large it was and is, by each side.
 */
function growSeats(scene: Scene, ridden: Entity, was: V3, now: V3 = sidesOf(ridden)): void {
  if (now.x === was.x && now.y === was.y && now.z === was.z) return;
  for (const rider of scene.entities) {
    if (rider.attachedTo !== ridden.id || !rider.attachedLocal) continue;
    const { x, y, z, rotY } = rider.attachedLocal;
    rider.attachedLocal = { x: (x * now.x) / was.x, y: (y * now.y) / was.y, z: (z * now.z) / was.z, rotY };
  }
}

/**
 * How large a built thing was and is, for what rides it, when it is built again. By the first part it
 * still has, in the same proportions, whichever way its size was sent: a pole put on a cart lifts
 * nobody. By its whole height where every part is another.
 */
function rebuiltSides(was: Pick<Entity, 'parts' | 'params' | 'transform'>, now: Entity): [was: V3, now: V3] {
  const even = (size: number): V3 => ({ x: size, y: size, z: size });
  const before = was.parts ?? [];
  const kept = before.findIndex((part, index) => {
    const other = now.parts?.[index];
    const by = other ? other.size.y / part.size.y : 0;
    return other?.shape === part.shape && Math.abs(other.size.x / part.size.x / by - 1) < 0.01 && Math.abs(other.size.z / part.size.z / by - 1) < 0.01;
  });
  if (kept >= 0) return [even(before[kept]!.size.y * was.transform.scale), even(now.parts![kept]!.size.y * now.transform.scale)];
  return [even(entityHeight(LAYOUT_BUILT_ASSET_ID, was.transform.scale, was.params)), even(entityHeight(LAYOUT_BUILT_ASSET_ID, now.transform.scale, now.params))];
}

/** A crowd and a built thing are coloured by their label, so a colour sent with none would be lost without a word. */
function refuseLostColour(op: { label?: string; color?: string }, was: Entity | undefined): void {
  if (op.color && !op.label && !was?.label) throw new ApplyError('is the colour of the label: send a label with it', 'color');
}

function refuseTooLarge(entity: Entity, field: string): void {
  const { min, max } = layoutEntityBox(entity);
  if (max.y - Math.min(0, min.y) > LIMITS.sizeMaxTallM + 0.01 || Math.max(max.x - min.x, max.z - min.z) > LIMITS.sizeMaxM + 0.01) {
    throw new ApplyError(`that is too large: at most ${LIMITS.sizeMaxM} m across and ${LIMITS.sizeMaxTallM} m tall`, field);
  }
}

/** A crowd's settings: what is not sent stays as it was, but for the room it takes, which goes with how many stand in it and how. */
function crowdParams(op: Partial<LayoutCrowd>, was: LayoutCrowd | null): Record<string, number | string> {
  const count = op.count ?? was?.count;
  if (count === undefined) throw new ApplyError(`is missing: say how many people, ${CROWD_COUNT.least} to ${CROWD_COUNT.most}`, 'count');
  const arrangement = op.arrangement ?? was?.arrangement ?? 'block';
  const asWas = was && was.count === count && was.arrangement === arrangement;
  const crowd: LayoutCrowd = {
    count,
    arrangement,
    ...crowdSize(count, arrangement, { widthM: op.widthM ?? (asWas ? was.widthM : undefined), depthM: op.depthM ?? (asWas ? was.depthM : undefined) }),
    doing: op.doing ?? was?.doing ?? 'stand',
  };
  const fault = crowdFault({ ...crowd });
  if (fault) throw new ApplyError(fault.message, fault.field);
  return { ...crowd };
}

/**
 * The size, the surface and the backdrop of a stage. On the stage a scene has, what is sent changes
 * and the rest stays; a stage newly chosen starts from its kind's own.
 */
function setStage(scene: Scene, op: Partial<LayoutStage>, was: Entity | undefined): void {
  const given = Object.fromEntries((['widthM', 'depthM', 'heightM', 'surface', 'backdrop'] as const).filter((field) => op[field] !== undefined).map((field) => [field, op[field]]));
  const kit = scene.entities.find(isKit);
  if (!kit || !isLayoutStage(kit.assetId)) {
    const [first] = Object.keys(given);
    if (first) throw new ApplyError(`is for a stage of your own size: send it with kit ${Object.keys(LAYOUT_STAGES).join(', ')}`, first);
    return;
  }
  const from = was?.assetId === kit.assetId ? was : { assetId: kit.assetId };
  const stage = { ...stageOf(from)!, ...given } as LayoutStage;
  const fault = stageFault(kit.assetId, { ...stage });
  if (fault) throw new ApplyError(fault.message, fault.field);
  kit.params = stageParams(stage);
}

/** How high whoever is put at a place stands: as asked, or on what is under them there. */
const heightAt = (ground: LayoutGround | null, at: { x: number; y?: number; z: number }): number => at.y ?? ground?.(at) ?? 0;

/** The ground of whoever stands on it; null for what is as high as it is said to be. */
const groundOf = (scene: Scene, entity: Entity): LayoutGround | null => (standsOnGround(entity) ? layoutGround(scene) : null);

/**
 * How high whoever stood at one place is at another: as far over what is under them there as they were
 * over what was under them here. Whoever stood in a stage, as whoever was given no height did before
 * this, is on it from then on; any other height below what is under them was asked for, and stays.
 */
function heightMoved(ground: LayoutGround, from: V3, to: { x: number; z: number }): number {
  const [under, there] = [ground(from), ground(to)];
  const wasAsked = from.y < under && from.y !== 0;
  if (wasAsked || from.y < 0 || there === Math.min(under, from.y)) return from.y;
  return toMillimetre(there + Math.max(0, from.y - under));
}

/** Said where somebody was given no height and does not stand on the ground. */
const stoodUpWords = (entity: Entity, { y }: { y?: number }): string =>
  y === undefined && entity.transform.position.y > 0 && entity.attachedTo === undefined ? `, ${entity.transform.position.y} m up` : '';

/** Puts an entity somewhere else, or turns it, and its marks with it. */
function moveWithMarks(scene: Scene, entity: Entity, given: { x?: number; y?: number; z?: number; headingDeg?: number }): void {
  const from = entity.transform.position;
  const ground = given.y === undefined && (given.x !== undefined || given.z !== undefined) ? groundOf(scene, entity) : null;
  const there = { x: given.x ?? from.x, z: given.z ?? from.z };
  const to = { ...there, y: given.y ?? (ground ? heightMoved(ground, from, there) : from.y) };
  const by = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  entity.transform.position = to;
  if (given.headingDeg !== undefined) entity.transform.rotationY = toRad(given.headingDeg);
  // Its marks move with it, so "move Kofi a metre left" moves the whole walk.
  if (by.x !== 0 || by.y !== 0 || by.z !== 0) {
    const shifted = (p: V3): V3 => {
      const next = { x: p.x + by.x, z: p.z + by.z };
      return { ...next, y: ground ? heightMoved(ground, p, next) : Math.max(0, p.y + by.y) };
    };
    for (const take of scene.blocking) {
      const track = take.tracks.find((candidate) => candidate.entityId === entity.id);
      if (!track) continue;
      // A new list, as every other writer of a track makes: a refusal of the finished
      // document is traced to the operation that last wrote the list at fault.
      track.marks = track.marks.map((mark) => ({
        ...mark,
        position: shifted(mark.position),
        ...(mark.via ? { via: mark.via.map(shifted) } : {}),
      }));
    }
  }
  // A rider is drawn where its seat is, not where it was placed: moving it moves its seat.
  // Not one with marks of its own. It does not ride while it has them: it is at its marks,
  // its stored place with them, and a move of it is a move of its walk. Its seat is where it
  // goes back to once the marks are gone, and stays as it is: made again from the stored
  // place it would be the way from the vehicle to the walk, and taken along with the walk it
  // went twice when rider and vehicle were moved together.
  if (entity.attachedTo !== undefined && !(entity.attachedLocal && ownMarks(scene, entity.id).length > 0)) {
    const parent = scene.entities.find((candidate) => candidate.id === entity.attachedTo);
    if (parent) entity.attachedLocal = seatOn(scene, parent, entity);
  }
  // What rides it goes with it, seat and all: the batch puts every rider's stored place where
  // its seat is after each operation that can move anything (`applyLayoutOps`).
}

const isPerson = (entity: Entity): boolean => entity.assetId.startsWith('person.');

/* ------------------------------------ the scene's movement ------------------------------------ */

type Placed = { position: V3; heading: number };

const marksIn = (tracks: readonly { marks: readonly unknown[] }[]): number =>
  tracks.reduce((sum, track) => sum + track.marks.length, 0);

/** Operations that change a camera, a shot, a name or a face, and nothing about where an entity is. */
const LEAVES_MOVEMENT_ALONE: ReadonlySet<LayoutOpName> = new Set<LayoutOpName>([
  'create_scene',
  'set_label',
  'give_face',
  'create_shot',
  'update_shot',
  'delete_shot',
  'set_camera',
  'add_camera_mark',
  'update_camera_mark',
  'remove_camera_mark',
  'set_camera_marks',
  'set_camera_options',
  'set_camera_shakes',
  'set_focus',
  'apply_camera_move',
  'aim_lock',
  'frame_subject',
  'set_light',
  'set_cues',
  'set_look',
  'set_presence',
  'set_effect',
  'set_film',
]);

/**
 * Where the scene's entities are, for the operations that have to know: a key aimed at a subject,
 * a camera move that follows one, a framing, a camera that rides a vehicle.
 *
 * Working that out is the one costly thing an operation does. The engine prepares movement by
 * building a path for every leg of every track it is given, and the prototype gave it the whole
 * scene afresh for each key it aimed: 40 aimed keys on the largest scene took a second and a half.
 * Here the engine is given only what the question depends on, the entity asked about and whatever
 * it rides, and what it prepares is kept for the batch until an operation changes what an entity
 * does. What is read is also counted, in marks (`LAYOUT_LIMITS.batchWork`), so no batch the caps
 * allow can keep a server busy: one that would go over is refused at the operation that went over.
 */
class BatchMotion {
  private used = 0;
  private readonly prepared = new Map<Scene, Map<string, { evaluator: ShotEvaluator; marks: number }>>();

  private spend(units: number): void {
    this.used += units;
    if (this.used > LIMITS.batchWork) {
      throw new ApplyError(
        "this batch works out where the scene's entities are more times than one batch may on a scene this full; send it as smaller batches",
      );
    }
  }

  /** After an operation that may have changed what an entity does: what was prepared is stale. */
  forget(): void {
    this.prepared.clear();
  }

  /** The scene with only the movement these entities depend on, and its marks. */
  private lean(scene: Scene, shot: Shot, entityIds: readonly (string | undefined)[]): { scene: Scene; marks: number } {
    const lean = leanScene(scene, takeOf(scene, shot), entityIds);
    return { scene: lean, marks: marksIn(takeOf(lean, shot).tracks) };
  }

  /** One entity at t, as the engine plays it: null for an id the scene does not hold. */
  stateAt(scene: Scene, shot: Shot, entityId: string, t: number): EntityState | null {
    let ofScene = this.prepared.get(scene);
    if (!ofScene) this.prepared.set(scene, (ofScene = new Map()));
    let entry = ofScene.get(entityId);
    if (!entry) {
      const lean = this.lean(scene, shot, [entityId]);
      this.spend(lean.marks + scene.entities.length);
      // Every shot of a scene films the same take, so what any of them prepares serves them all.
      entry = { evaluator: new ShotEvaluator(lean.scene, shot), marks: lean.marks };
      ofScene.set(entityId, entry);
    }
    this.spend(Math.ceil(entry.marks / 200) + 1);
    return entry.evaluator.entitiesAt(t).find((candidate) => candidate.entityId === entityId) ?? null;
  }

  entityAt(scene: Scene, shot: Shot, entityId: string, t: number): Placed | null {
    const state = this.stateAt(scene, shot, entityId, t);
    return state ? { position: state.position, heading: state.heading } : null;
  }

  /**
   * The pan and tilt a lock on an entity has at t, for a camera at `from` in the world: what a key that looks at it is
   * written with. A lock near straight above goes by the pan of the key (`keyPan`), if there is one.
   */
  lookAt(scene: Scene, shot: Shot, entity: Entity, from: V3, t: number, focalLength: number, keyPan?: number): { pan: number; tilt: number } {
    const { position } = this.stateAt(scene, shot, entity.id, t)!;
    const { evaluator, marks } = this.prepared.get(scene)!.get(entity.id)!;
    // It goes by the body at three moments about t, and at three further apart.
    this.spend(6 * (Math.ceil(marks / 200) + 1));
    const camera = { position: from, pan: keyPan ?? aimAngles(from, position).pan, vfov: verticalFov(shot.camera.sensorId, focalLength, shot.aspect) };
    return evaluator.composedLook(entity, position, t, camera, shot);
  }

  /**
   * The shot's camera at t, in the world, as its keys now are. A camera changes with every camera
   * operation, so this is never kept. It depends on the vehicle the camera rides and the subject
   * its aim is locked on, so those are all the engine is given.
   */
  cameraAt(scene: Scene, shot: Shot, t: number): CameraState {
    const lean = this.lean(scene, shot, [shot.camera.mountEntityId, shot.camera.trackEntityId]);
    this.spend(lean.marks + scene.entities.length + Math.ceil(lean.marks / 200) + 1);
    // Where its keys have it: a blow it is shaken by at t is no place to key it, or to frame from.
    return new ShotEvaluator(lean.scene, shot).evaluate(t, false).camera;
  }
}

/* -------------------------------- a camera that rides a vehicle -------------------------------- */

// The engine reads the keys of a camera on the carMount rig as offsets from its vehicle, turned
// with it (evaluate.ts, "Car mount"). So a key means one of two things, and every operation that
// works a key out in the world, or changes what the camera rides, has to say which.

/** The id of the vehicle this shot's camera rides, or null: both the rig and the vehicle make a mount. */
const mountOf = (shot: Shot): string | null =>
  shot.camera.rig === 'carMount' && shot.camera.mountEntityId ? shot.camera.mountEntityId : null;

function mountAt(motion: BatchMotion, scene: Scene, shot: Shot, t: number): Placed | null {
  const mountId = mountOf(shot);
  return mountId === null ? null : motion.entityAt(scene, shot, mountId, t);
}

/** A key as the world sees it, from a key as a camera on this mount stores it. */
function keyInWorld(mount: Placed | null, key: CameraMark): CameraMark {
  if (!mount) return key;
  const cos = Math.cos(mount.heading);
  const sin = Math.sin(mount.heading);
  const { x, y, z } = key.position;
  return {
    ...key,
    position: { x: mount.position.x + x * cos + z * sin, y: mount.position.y + y, z: mount.position.z - x * sin + z * cos },
    pan: key.pan + mount.heading,
  };
}

/** The other way: a key worked out in the world, as a camera on this mount stores it. */
function keyOnMount(mount: Placed | null, key: CameraMark): CameraMark {
  if (!mount) return key;
  const cos = Math.cos(mount.heading);
  const sin = Math.sin(mount.heading);
  const dx = key.position.x - mount.position.x;
  const dz = key.position.z - mount.position.z;
  return {
    ...key,
    position: { x: dx * cos - dz * sin, y: key.position.y - mount.position.y, z: dx * sin + dz * cos },
    pan: key.pan - mount.heading,
  };
}

/**
 * Locks a camera's aim on somebody, or lets go of it. A lock set now composes its picture
 * (`trackComposes`); one that was stored without that aims as it always did, until it is set again.
 */
function lockAim(camera: Shot['camera'], subjectId: string | undefined): void {
  if (subjectId === undefined) {
    delete camera.trackEntityId;
    delete camera.trackComposes;
  } else {
    camera.trackEntityId = subjectId;
    camera.trackComposes = true;
  }
}

/** A key an operation worked out in the world, as this shot's camera stores it at the key's time. */
function storeWorldKey(motion: BatchMotion, scene: Scene, shot: Shot, key: CameraMark): CameraMark {
  const world = { ...key, position: { ...key.position, y: clampCameraHeight(scene, key.position.y) } };
  return keyOnMount(mountAt(motion, scene, shot, key.time), world);
}

/**
 * Change what a shot's camera rides without moving the camera. Its keys are read where they are
 * in the world, the change is made, and they are written for the new arrangement: put on a
 * vehicle, taken off one, moved to another or left behind by one that is removed, the camera
 * stays where it was at each key.
 */
function rehomeCamera(motion: BatchMotion, scene: Scene, shot: Shot, change: () => void): void {
  const before = mountOf(shot);
  const inWorld =
    before === null
      ? shot.camera.marks
      : shot.camera.marks.map((key) => keyInWorld(mountAt(motion, scene, shot, key.time), key));
  change();
  const after = mountOf(shot);
  if (after === before) return;
  const rehomed =
    after === null
      ? inWorld.map((key) => ({ ...key, position: { ...key.position, y: clampCameraHeight(scene, key.position.y) } }))
      : inWorld.map((key) => keyOnMount(mountAt(motion, scene, shot, key.time), key));
  shot.camera.marks = withoutSpentTravels(rehomed, shot.camera.path);
}

/* ------------------------------------------- marks ------------------------------------------- */

/** How long the focus takes from one subject to the next where nobody says. */
const FOCUS_PULL_S = 0.4;

/** A shot whose focus nobody speaks of has no list, not an empty one. */
function setFocus(shot: Shot, pulls: LayoutFocusPull[] | undefined): void {
  // Whoever is first is in focus as the shot opens: the pull that led to them may have gone with somebody.
  if (pulls?.length) shot.camera.focus = pulls.map((pull, index) => (index === 0 && pull.duration > 0 ? { ...pull, duration: 0 } : pull));
  else delete shot.camera.focus;
}

/** The shortest window a camera move can be given, seconds. */
const MOVE_MIN_S = 0.25;

/** How long a shake lasts where nobody says. */
const SHAKE_LASTS_S = { hit: 0.4, rumble: 1.5 } as const;

/** The time of the last mark of a scene's blocking, 0 when nobody moves. Every shot of the scene films it. */
function takeEnd(take: BlockingTake | undefined): number {
  let latest = 0;
  for (const track of take?.tracks ?? []) for (const mark of track.marks) latest = Math.max(latest, mark.time);
  return latest;
}

type NewActorMark = Omit<ActorMark, 'id'>;

/** A mark with no id yet; `nameActorMarks` gives it one. */
const unnamed = (mark: NewActorMark): ActorMark => ({ ...mark, id: '' });

function checkMarkTimes(times: number[], shot: Shot, path: string): void {
  for (const t of times) {
    if (t > shot.duration + 1e-9) {
      throw new ApplyError(
        `a mark at ${t} s lies past the end of shot "${shot.id}" (${shot.duration} s); lengthen the shot with update_shot first`,
        path,
      );
    }
  }
}

/**
 * The first-mark rule: an entity's marks start where the entity stands. When the earliest mark is
 * later than 0 s, a "stand" mark at the entity's placed position is added at 0 s, so the entity
 * waits there and travels to its first mark. Without it the engine has the entity at its first
 * mark from the start of the shot, wherever it was placed.
 */
function withStartMark(entity: Entity, marks: ActorMark[]): ActorMark[] {
  if (marks.length === 0) return marks;
  const earliest = Math.min(...marks.map((mark) => mark.time));
  if (earliest <= SAME_TIME) return marks;
  const start = unnamed({
    time: 0,
    hold: 0,
    easeIn: 0.25,
    easeOut: 0.25,
    position: { ...entity.transform.position },
    gait: 'stand',
  });
  return [start, ...marks];
}

/**
 * The marks somebody gave a person, without what was worked out from them for one who was knocked
 * down (`fallen`): every edit starts from these, and `setTrack` works the rest out again.
 */
function givenMarks(marks: readonly LayoutActorMark[]): LayoutActorMark[] {
  return marks.flatMap((mark, index): LayoutActorMark[] => {
    if (mark.fallen === undefined) return [mark];
    if (mark.fallen === 'rises') return [];
    const given: LayoutActorMark = { ...mark, gait: 'lie' };
    delete given.fallen;
    delete given.joints;
    delete given.keepFacing;
    // The way they lay is theirs from the fall, and not a heading somebody asked for.
    if (given.arriveHeading === (marks[index - 1]?.arriveHeading ?? 0)) delete given.arriveHeading;
    return [given];
  });
}

const marksOf = (take: BlockingTake, entity: Entity): LayoutActorMark[] => givenMarks(take.tracks.find((track) => track.entityId === entity.id)?.marks ?? []);

/** The mark an operation names. One that gets somebody up is nobody's to change: what it follows from is. */
function namedMark(take: BlockingTake, entity: Entity, markId: string): LayoutActorMark {
  const stored = take.tracks.find((track) => track.entityId === entity.id)?.marks ?? [];
  const at = stored.findIndex((mark) => mark.id === markId);
  if (at < 0) throw new ApplyError(`"${entity.id}" has no mark "${markId}"`, 'markId');
  if (stored[at]!.fallen === 'rises') {
    // By who and when, which is what the studio shows of a mark; an agent finds it by its time.
    const next = stored.slice(at).find((mark) => mark.fallen !== 'rises');
    const who = entity.label?.text ?? entity.id;
    throw new ApplyError(`"${who}" is getting up off the ground there${next ? `, in time for their mark at ${next.time} s: change or remove that one instead` : ''}`, 'markId');
  }
  return givenMarks(stored).find((mark) => mark.id === markId)!;
}

const staysDown = (gait: GaitId | undefined): boolean => gait === 'lie' || gait === 'fall';

/** Whether somebody told to lie at a mark lies there as they fell, and not up in the air or by way of somewhere else: for those they get up and go. */
const liesWhereTheyFell = (from: V3, mark: Pick<LayoutActorMark, 'position' | 'via'>, scale: number): boolean =>
  !mark.via && Math.abs(mark.position.y - from.y) <= STEP_DOWN_M && Math.hypot(mark.position.x - from.x, mark.position.y - from.y, mark.position.z - from.z) <= LYING_TRAVEL_M * scale;

/** Marks a refusal names one by one. */
const MARKS_NAMED = 6;

/**
 * A mark that is a part of a fall cannot have them standing: they would be on their feet in the
 * middle of it. The time given is after all of their lying there, and where something has them up
 * before that, or a mark comes too soon to get up for, it is that which is named.
 */
function refuseSpringingUp(take: BlockingTake, entity: Entity, current: LayoutActorMark, shot: Shot): never {
  const stored = take.tracks.find((track) => track.entityId === entity.id)!.marks;
  let at = stored.findIndex((mark) => mark.id === current.id);
  while (stored[at + 1] && stored[at + 1]!.fallen !== 'rises' && liesAt(stored[at + 1]!)) at++;
  const after = stored.slice(at + 1);
  const seconds = (time: number) => Math.round(time * 100) / 100;
  const next = after.find((mark) => mark.fallen !== 'rises');
  const upAfter = (mark: LayoutActorMark) => Math.ceil((mark.time + mark.hold + UP_AND_A_STEP_S) * 10 - 1e-6) / 10;
  // With the marks that come too soon out of the way, one told to lie after them is a part of this too.
  let soonest = after.reduce((time, mark) => (staysDown(mark.gait) && mark.time < time ? Math.max(time, upAfter(mark)) : time), upAfter(stored[at]!));
  while (after.some((mark) => mark.fallen !== 'rises' && Math.abs(mark.time - soonest) <= SAME_TIME)) soonest = Math.round((soonest + 0.1) * 10) / 10;
  const gotUp = after[0]?.fallen === 'rises' || (next && (next.joints || next.keepFacing));
  const up = gotUp && after.find((mark) => mark.fallen !== 'rises' && Math.abs(mark.joints?.bodyPitch ?? 0) < 0.05);
  // A fall's own marks and those that get them up are not among them: nobody can take those away.
  const tooSoon = gotUp ? [] : after.filter((mark) => mark.time < soonest && !staysDown(mark.gait) && !mark.fallen && !mark.joints && !mark.keepFacing);
  // Told all of many, the reader would be cut off before the time to come up at.
  const inTheWay = tooSoon.slice(0, MARKS_NAMED).map((mark) => seconds(mark.time)).join(', ') + (tooSoon.length > MARKS_NAMED ? ` and ${tooSoon.length - MARKS_NAMED} more up to ${seconds(tooSoon.at(-1)!.time)}` : '');
  const instead =
    up && (next!.joints || next!.keepFacing || up.time <= soonest)
      ? `they are on their feet by ${seconds(up.time)} s already, so change what comes after that`
      : tooSoon.length === 1
        ? `to have them on their feet, move their mark at ${seconds(tooSoon[0]!.time)} s to ${soonest} s or later`
        : tooSoon.length > 1
          ? `to have them on their feet, remove their marks at ${inTheWay} s, which come too soon, and add one at ${soonest} s or later with that gait`
          : `to have them on their feet, add a mark at ${soonest} s or later with that gait`;
  const late = soonest > shot.duration && !instead.startsWith('they') ? ` (the shot ends at ${shot.duration} s: lengthen it first)` : '';
  throw new ApplyError(`"${entity.label?.text ?? entity.id}" is lying at ${seconds(current.time)} s: ${instead}${late}`, 'gait');
}

/** Without a fight's own getting-up where they are on their feet before it (`idleRiseEnds`). In order of time. */
function withoutIdleRises(marks: readonly LayoutActorMark[]): LayoutActorMark[] {
  const kept: LayoutActorMark[] = [];
  for (let at = 0; at < marks.length; at++) {
    at = idleRiseEnds(kept.at(-1), marks, at);
    kept.push(marks[at]!);
  }
  return kept;
}

/**
 * With what follows from somebody lying on the ground: the marks that get them up before one that
 * has them on their feet, or, where they are told to lie there, the pose they fell into. All of it
 * says so (`fallen`), and is worked out again whenever the marks are written.
 */
function afterFalls(entity: Entity, given: LayoutActorMark[]): LayoutActorMark[] {
  if (!given.some((mark) => mark.joints)) return given;
  const marks = withoutIdleRises([...given].sort((a, b) => a.time - b.time));
  const { scale } = entity.transform;
  const who = { id: entity.id, assetId: entity.assetId, scale };
  const done: LayoutActorMark[] = [];
  for (const mark of marks) {
    const lying = done.at(-1);
    // A fall and a getting up are written pose by pose: only a mark that is neither is for someone standing.
    const posed = mark.joints && lying && mark.time - lying.time <= RISE_SECONDS;
    if (lying && liesAt(lying) && !liesAt(mark) && !posed) {
      if (staysDown(mark.gait) && !mark.joints && liesWhereTheyFell(lying.position, mark, scale)) {
        done.push({ ...mark, gait: 'stand', arriveHeading: mark.arriveHeading ?? lying.arriveHeading ?? 0, keepFacing: true, joints: { ...lying.joints }, fallen: 'lies' });
        continue;
      }
      const rises = getsUp(who, lying, mark);
      // Off their face it is out of a motion, by the drawn body as the motion is; a fight's own is the fight's.
      const up = lying.joints!.bodyPitch! < 0 ? risesOffTheFloor(who, lying, rises) : rises;
      const stands = up.at(-1);
      if (stands && !layoutLegSpeed(entity.assetId, stands, mark, scale).tooFast) done.push(...up.map((step): LayoutActorMark => ({ ...step, id: '', fallen: 'rises' })));
    }
    else if (lying) {
      // A motion that ends on all fours: up from there, and not through the floor all the way to the next mark.
      const up = getsUpFromPose(who, lying, mark);
      const stands = up.at(-1);
      if (stands && !layoutLegSpeed(entity.assetId, stands, mark, scale).tooFast) done.push(...up.map((step): LayoutActorMark => ({ ...step, id: '', fallen: 'rises' })));
    }
    done.push(mark);
  }
  return done;
}

/**
 * Write an entity's marks: sorted, started at 0 s, the new ones named. An empty list leaves the
 * track in place with no marks, so the numbers it has given out are not given out again; the
 * engine plays an entity with an empty track as it plays one with none, standing where it was put.
 *
 * Shots of a scene share one blocking, so a mark is in every one of them. Marks that make the
 * blocking run longer than it did must end inside every shot of the scene, not only the one the
 * operation named: otherwise a shorter shot is left filming a walk it cannot finish.
 */
function setTrack(scene: Scene, take: BlockingTake, entity: Entity, marks: LayoutActorMark[]): void {
  const track = take.tracks.find((candidate) => candidate.entityId === entity.id);
  if (marks.length === 0 && !track) return;
  // A mark worked out again for the same moment keeps the id it had.
  const had = new Map((track?.marks ?? []).flatMap((mark) => (mark.fallen === 'rises' ? [[mark.time, mark.id] as const] : [])));
  const started = afterFalls(entity, withStartMark(entity, marks)).map((mark) => (mark.fallen === 'rises' ? { ...mark, id: had.get(mark.time) ?? '' } : mark));
  const end = started.reduce((latest, mark) => Math.max(latest, mark.time), 0);
  if (end > takeEnd(take) + SAME_TIME) {
    const short = scene.shots.find((shot) => shot.duration + 1e-9 < end);
    if (short) {
      throw new ApplyError(
        `that puts a mark at ${end} s, past the end of shot "${short.id}" (${short.duration} s), which films the same scene; lengthen that shot with update_shot first`,
        'shotId',
      );
    }
  }
  if (started.length > LIMITS.marksPerTrack) {
    const rising = started.filter((mark) => mark.fallen === 'rises').length;
    throw new ApplyError(
      `"${entity.id}" would have ${started.length} marks${rising > 0 ? `, ${rising} of them to get up off the ground` : ''}; a track holds at most ${LIMITS.marksPerTrack}`,
    );
  }
  if (track) {
    nameActorMarks(track, started);
    return;
  }
  const made = { entityId: entity.id, marks: [], markSeq: 0 };
  nameActorMarks(made, started);
  take.tracks.push(made);
}

/**
 * The gait a mark is stored with. A person or an animal has to be given one. For anything else the
 * field means nothing, and a stored mark always has it, so one left out is the engine's own word
 * for a thing under way ("a car walk just means drive", gaits.ts).
 */
function storedGait(input: LayoutActorMarkInput, entity: Entity, path: string): GaitId {
  if (input.gait !== undefined) return input.gait;
  if (!layoutMovesByGait(entity.assetId)) return 'walk';
  throw new ApplyError(`"${entity.id}" is a person or an animal, and each of its marks needs a gait: how it gets there`, `${path}.gait`);
}

/**
 * Write what a person's face does, beside their marks and never in them: whatever replaces the
 * marks leaves the face, and the other way round. Someone with neither has no track.
 */
function setFace(doc: LayoutDoc, take: BlockingTake, entity: Entity, beats: FaceBeat[]): void {
  let track = take.tracks.find((candidate) => candidate.entityId === entity.id);
  if (beats.length > 0) {
    const set = layoutFaceBeats(doc) - (track?.layers?.face?.length ?? 0) + beats.length;
    if (set > LIMITS.faceBeatsPerDoc) {
      throw new ApplyError(
        `a layout holds at most ${LIMITS.faceBeatsPerDoc} expressions between everybody in it, and this would make ${set}; leave some out, or clear somebody else's`,
        'beats',
      );
    }
    if (!track) take.tracks.push((track = { entityId: entity.id, marks: [], markSeq: 0 }));
    track.layers = { ...track.layers, face: beats };
    return;
  }
  if (!track?.layers) return;
  delete track.layers.face;
  if (Object.keys(track.layers).length === 0) delete track.layers;
  if (!track.layers && track.marks.length === 0 && track.markSeq === 0) take.tracks = take.tracks.filter((other) => other !== track);
}

/**
 * A shot is not cut, or deleted, from under an expression: one past the end of every shot is seen in
 * none, and could not be set again. The shots of a scene film one performance, so the longest holds it.
 */
function keepsFaces(scene: Scene, take: BlockingTake, shot: Shot, durationS: number, path: string): void {
  const filmed = Math.max(durationS, ...scene.shots.map((one) => (one === shot ? 0 : one.duration)));
  for (const { entityId, layers } of take.tracks) {
    // A creator who shortens a shot knows them by the label, and an agent sends the id.
    const label = scene.entities.find(({ id }) => id === entityId)?.label?.text;
    const latest = layers?.face?.at(-1)?.time ?? 0;
    if (latest <= filmed + 1e-9) continue;
    throw new ApplyError(
      `${label ? `${label} ("${entityId}")` : `"${entityId}"`} has an expression at ${latest} s, and no shot of the scene would last that long; take that expression out first, or keep a shot of ${latest} s`,
      path,
    );
  }
}

function toActorMark(input: LayoutActorMarkInput, entity: Entity, path: string, ground: LayoutGround | null): ActorMark {
  const mark = unnamed({
    time: input.time,
    hold: input.holdS ?? 0,
    easeIn: input.easeIn ?? 0.25,
    easeOut: input.easeOut ?? 0.25,
    position: { x: input.x, y: heightAt(ground, input), z: input.z },
    gait: storedGait(input, entity, path),
  });
  if (input.faceHeadingDeg !== undefined) mark.arriveHeading = toRad(input.faceHeadingDeg);
  if (input.via && input.via.length > 0) mark.via = input.via.map((p) => ({ x: p.x, y: heightAt(ground, p), z: p.z }));
  return mark;
}

const toMillimetre = (metres: number): number => Math.round(metres * 1000) / 1000 + 0;

/**
 * What the generators of the engine made for someone, as marks of the document. A pose is the
 * motion library's, given to the mannequin in its own signs and with its feet on the ground
 * (layout-motion-pose.ts).
 */
const fromGenerated = (entity: Entity) => (spec: GeneratedMark): ActorMark => {
  const mark = plainFromGenerated(spec);
  // To a millimetre, as its pose is: thirty dancers store where they stand thousands of times.
  mark.position = { x: toMillimetre(mark.position.x), y: toMillimetre(mark.position.y), z: toMillimetre(mark.position.z) };
  if (mark.joints) {
    const airM = (mark.position.y - entity.transform.position.y) / entity.transform.scale;
    mark.joints = libraryPose(entity.assetId, mark.joints, undefined, airM);
  }
  return mark;
};

interface GeneratedMark {
  time: number;
  hold: number;
  easeIn: number;
  easeOut: number;
  position: V3;
  gait: GaitId;
  arriveHeading?: number;
  joints?: Record<string, number>;
}

function plainFromGenerated(spec: GeneratedMark): ActorMark {
  const mark = unnamed({
    time: spec.time,
    hold: spec.hold,
    easeIn: spec.easeIn,
    easeOut: spec.easeOut,
    position: { ...spec.position },
    gait: spec.gait,
  });
  if (spec.arriveHeading !== undefined) mark.arriveHeading = spec.arriveHeading;
  if (spec.joints) mark.joints = { ...spec.joints };
  return mark;
}

const fighterOf = (entity: Entity) => ({
  id: entity.id,
  assetId: entity.assetId,
  scale: entity.transform.scale,
  position: { ...entity.transform.position },
  heading: entity.transform.rotationY,
});

/** A mark of a chase, as a mark of the document. */
/** Somebody this near and this much ahead of the one who runs is run through, metres and the cosine of the angle. */
const IN_THE_WAY = { m: 8, cos: 0.5 } as const;

/** The way the first of a chase runs: the way they face, unless somebody who is after them stands there. */
function awayFromPursuers([runner, ...pursuers]: readonly Entity[]): number {
  const { position, rotationY } = runner!.transform;
  const from = pursuers.map((one) => ({ x: one.transform.position.x - position.x, z: one.transform.position.z - position.z })).map((way) => ({ ...way, far: Math.hypot(way.x, way.z) }));
  const ahead = ({ x, z, far }: (typeof from)[number]): boolean => far > 0.05 && far < IN_THE_WAY.m * Math.max(1, runner!.transform.scale) && (-x * Math.sin(rotationY) - z * Math.cos(rotationY)) / far > IN_THE_WAY.cos;
  if (!from.some(ahead)) return rotationY;
  const nearest = from.filter((way) => way.far > 0.05).reduce((least, way) => (way.far < least.far ? way : least));
  return Math.atan2(nearest.x, nearest.z);
}

const fromChase = (mark: ChasePerformer['marks'][number]): LayoutActorMark => ({ ...mark, id: '' });

/** A mark of a fight, as a mark of the document. */
const fromFight = (mark: FightMark): LayoutActorMark => ({ ...mark, id: '' });

/** The options of a fight that both ways of staging one take. */
const routineOf = (op: { style?: string; ending?: string; hitsPerSecond?: number; seed?: number }, shot: Shot): Omit<FightRoutine, 'fighters'> => ({
  durationS: shot.duration,
  seed: routineSeed(op),
  mostMarks: LIMITS.marksPerTrack,
  ...given({ style: op.style, ending: op.ending, pace: op.hitsPerSecond }),
});

/** What a fight's progress line says of those it brings down to the others' level. */
function comesDown(people: Iterable<Entity>, marks: ReadonlyMap<string, readonly FightMark[]>): string {
  const words = broughtDownInWords(broughtDown([...people].map((one) => ({ id: one.id, y: one.transform.position.y })), marks));
  return words && `; ${words}`;
}

/** Of the shots that film a fight just written again: the jolts that were on a blow of the one before (`before`) and are on none now. */
function shakesLeftBehind(scene: Scene, shot: Shot, before: readonly number[]): string {
  const now = layoutBlowTimes(scene, shot);
  const left = scene.shots
    .filter((one) => one.blockingTakeId === shot.blockingTakeId)
    .flatMap((one) => (one.camera.shakes ?? []).filter((shake) => shake.feel === 'hit' && isOnBlow(before, shake.time) && !isOnBlow(now, shake.time)).map((shake) => `${Number(shake.time.toFixed(2))}s of ${one.id}`));
  return left.length > 0 ? `; the camera still shakes at ${left.join(', ')}, for ${left.length === 1 ? 'a blow that is' : 'blows that are'} gone: set_camera_shakes moves ${left.length === 1 ? 'it' : 'them'}` : '';
}

/** Writes a ready-made fight, and says so where it is clearly slower than it was asked to be. */
function writeFight(scene: Scene, take: BlockingTake, shot: Shot, routine: FightRoutine, people: readonly Entity[]): string {
  const plan = planFightRoutine(routine);
  if (!plan.ok) {
    if (plan.reason === 'too_many') throw new ApplyError(plan.message, 'hitsPerSecond');
    if (plan.reason === 'unequal') throw new ApplyError(plan.message, 'entityIds');
    throw new ApplyError(`these people have no time to fight before the shot ends at ${shot.duration} s: ${plan.message}`, 'shotId');
  }
  const blows = layoutBlowTimes(scene, shot);
  for (const entity of people) setTrack(scene, take, entity, plan.marks.get(entity.id)!.map(fromFight));
  const slower = plan.slower === undefined ? '' : `: ${plan.slower} moves a second, since moves that did not fit or could not reach were left out`;
  return slower + comesDown(people, plan.marks) + shakesLeftBehind(scene, shot, blows);
}

/** Half of how far apart two start, metres at scale 1; and how far from a hero the others do. */
const FIGHT_HALF_M = 0.6;
const FIGHT_RING_M = 1.9;

/** People made for a fight: two facing each other across the way it faces, or a hero with the others round them. */
function stageFight(
  doc: LayoutDoc,
  scene: Scene,
  take: BlockingTake,
  shot: Shot,
  op: Extract<LayoutOp, { op: 'stage_routine' }>,
  origin: { x: number; z: number; heading: number },
): string {
  const place = (right: number, front: number) => ({
    x: origin.x + right * Math.cos(origin.heading) - front * Math.sin(origin.heading),
    z: origin.z - right * Math.sin(origin.heading) - front * Math.cos(origin.heading),
  });
  const two = op.performers === 2;
  const ground = layoutGround(scene);
  const people = Array.from({ length: op.performers }, (_, i): Entity => {
    const id = `${op.idPrefix}-${i + 1}`;
    if (id.length > LIMITS.idLength) throw new ApplyError(`id "${id}" is too long`, 'idPrefix');
    requireFreeId(doc, id, 'idPrefix');
    const round = ((i - 1) / (op.performers - 1)) * 2 * Math.PI;
    const at = two ? place(i === 0 ? -FIGHT_HALF_M : FIGHT_HALF_M, 0) : i === 0 ? place(0, 0) : place(Math.cos(round) * FIGHT_RING_M, Math.sin(round) * FIGHT_RING_M);
    const faces = two ? place(0, 0) : i === 0 ? place(FIGHT_RING_M, 0) : place(0, 0);
    const own = two ? `Fighter ${'AB'[i]}` : i === 0 ? 'Hero' : `Attacker ${i}`;
    const text = op.labels?.[i] ?? (two || i === 0 ? own.toUpperCase() : undefined);
    const color = i === 0 ? DEFAULT_LABEL_COLOR : two ? '#e5484d' : ROUTINE_LABEL_COLOR;
    return {
      id,
      assetId: (two ? i === 0 : i === 0 || i % 2 === 1) ? 'person.man' : 'person.woman',
      name: own,
      transform: { position: { x: at.x, y: ground(at), z: at.z }, rotationY: Math.atan2(at.x - faces.x, at.z - faces.z), scale: 1 },
      ...(text ? { label: { text: text.slice(0, LIMITS.labelLength), color } } : {}),
    };
  });
  for (const entity of people) addEntityToScene(scene, entity);
  return writeFight(scene, take, shot, { ...routineOf(op, shot), fighters: people.map(fighterOf) }, people);
}

/**
 * People of the scene, given a fight. Those near each other fight where they stand. From farther
 * off they run to the middle of them all, and the fight begins when they are there.
 */
function choreographFight(
  scene: Scene,
  take: BlockingTake,
  shot: Shot,
  op: Extract<LayoutOp, { op: 'choreograph_entities' }>,
  people: readonly Entity[],
): string {
  const at = people.map((entity) => entity.transform.position);
  const middle = { x: at.reduce((sum, p) => sum + p.x, 0) / at.length, z: at.reduce((sum, p) => sum + p.z, 0) / at.length };
  const two = people.length === 2;
  const largest = Math.max(...people.map((entity) => entity.transform.scale));
  const spots = at.map((p, i) => {
    const far = Math.hypot(p.x - middle.x, p.z - middle.z);
    // One who stands on the middle itself has no side of it: they are given one.
    const way = far > 0.05 ? { x: (p.x - middle.x) / far, z: (p.z - middle.z) / far } : { x: Math.cos(i * 2.4), z: Math.sin(i * 2.4) };
    const out = (two ? FIGHT_HALF_M : i === 0 ? 0 : FIGHT_RING_M) * largest;
    return { x: middle.x + way.x * out, z: middle.z + way.z * out };
  });
  // Down from wherever they stand, too: a fight is on one level.
  const levels = fightLevels(at.map((p) => p.y));
  const away = at.map((p, i) => Math.hypot(p.x - spots[i]!.x, p.z - spots[i]!.z, p.y - levels[i]!));
  const farthest = Math.max(...away);
  // Three quarters of a run, and a moment to stop in.
  const startS = farthest <= largest ? 0 : Math.max(...away.map((far, i) => far / (layoutRunSpeed(people[i]!.assetId) * fightPace(people[i]!.transform.scale) * 0.7))) + 0.3;
  if (startS > shot.duration - 1) {
    throw new ApplyError(
      `"${people[away.indexOf(farthest)]!.id}" is too far from the fight (${Math.round(farthest)} m) to reach it before the shot ends at ${shot.duration} s; move it closer or lengthen the shot`,
      'entityIds',
    );
  }
  return writeFight(scene, take, shot, { ...routineOf(op, shot), startS, fighters: people.map((entity, i) => ({ ...fighterOf(entity), spot: spots[i]! })) }, people);
}

/** The marks of a generated performance that fall inside the shot: a generator may run a beat past its end. */
function withinShot(marks: ActorMark[], shot: Shot): ActorMark[] {
  return marks.filter((mark) => mark.time <= shot.duration + SAME_TIME);
}

/**
 * A generated routine fitted to its shot and to what its performer can do.
 *
 * The engine's routine generators write for a whole number of musical phrases or beats, so their
 * last marks can land after the shot ends; those are left out. They also lay pose keyframes over a
 * running path, and on a short shot a keyframe can sit metres from the path mark beside it, which
 * the engine plays as a jump. A mark the performer could not reach from the mark before it, by the
 * rule the validator holds every document to (`layoutLegSpeed`), is left out too. What remains is
 * the routine as far as it can be performed, and it is the same every time for the same input.
 */
function fitRoutine(entity: Entity, marks: ActorMark[], shot: Shot): ActorMark[] {
  const kept: ActorMark[] = [];
  for (const mark of [...withinShot(marks, shot)].sort((a, b) => a.time - b.time)) {
    const previous = kept[kept.length - 1];
    if (previous && mark.time - previous.time <= SAME_TIME) continue;
    if (previous && layoutLegSpeed(entity.assetId, previous, mark, entity.transform.scale).tooFast) continue;
    kept.push(mark);
  }
  return kept;
}

/**
 * A routine for someone who is already in the scene, standing somewhere else.
 *
 * A routine is written around its own spots, and its first mark is at its start or a moment
 * after: a person asked to fight from 25 m away would have to be at the fight at once, or in a
 * fifth of a second. So where the first mark cannot be reached from where the person stands, they
 * run to the routine:
 * one mark at a run to where the routine is when they get there, and the routine from then on.
 * Too far to reach before the shot ends is refused, by name. Where the first mark can be reached,
 * the routine is left exactly as it was.
 */
function joinRoutine(entity: Entity, routine: ActorMark[], shot: Shot, kind: string): ActorMark[] {
  const first = routine[0];
  if (!first) return routine;
  const home = entity.transform.position;
  // By the validator's own rule, which also says how far a first mark at 0 s may be from where
  // the person stands before it is a jump: the few metres a person covers in a quarter second.
  if (!layoutLegSpeed(entity.assetId, { time: 0, hold: 0, position: home }, first, entity.transform.scale).tooFast) return routine;

  // Three quarters of a flat-out run on average: the engine eases into and out of a leg, so the
  // fastest moment of this one is about a run, which the shot report does not call impossible.
  const pace = layoutRunSpeed(entity.assetId, entity.transform.scale) * 0.75;
  const far = (to: V3): number => Math.hypot(to.x - home.x, to.y - home.y, to.z - home.z);
  const secondsTo = (to: V3): number => Math.ceil((far(to) / pace) * 100) / 100;
  // Where the routine is by the time they could be at its start, and how long that spot takes.
  // One they can be at in time, or the next would be a sprint; a routine that never waits is met late.
  const from = secondsTo(first.position) + 0.1;
  const meet = routine.find((mark) => mark.time >= from && mark.time >= secondsTo(mark.position) + 0.1) ?? routine.find((mark) => mark.time >= from) ?? routine[routine.length - 1]!;
  const arrive = Math.max(secondsTo(first.position), secondsTo(meet.position));
  if (arrive > shot.duration + SAME_TIME) {
    throw new ApplyError(
      `"${entity.id}" is too far from the ${kind} (${Math.round(far(first.position))} m) to reach it before the shot ends at ${shot.duration} s; move it closer or lengthen the shot`,
      'entityIds',
    );
  }
  const approach = unnamed({
    time: arrive,
    hold: 0,
    easeIn: 0.25,
    easeOut: 0.25,
    position: { ...meet.position },
    gait: 'run',
  });
  return fitRoutine(entity, [approach, ...routine.filter((mark) => mark.time >= arrive + 0.1)], shot);
}

/** Marks a routine leaves free on a track, for what is done with its people next. */
const ROOM_FOR_MORE = 20;

/** The poses of a dance or a chase, with those between that keep a body on the floor on the way (layout-motion-play.ts). */
const onTheFloor = (entity: Entity, marks: ActorMark[]): ActorMark[] =>
  keptOnTheFloor(marks, { assetId: entity.assetId, scale: entity.transform.scale, floorY: entity.transform.position.y }, LIMITS.marksPerTrack - ROOM_FOR_MORE);

type LookAt = NonNullable<LayoutCameraMarkInput['lookAt']>;

/**
 * The pan and tilt a key needs to look at something from where it is, at its time and through its
 * lens, as the camera stores them. An entity is composed in the picture as a lock on it would have
 * it. A camera that rides a vehicle is aimed from where it is in the world, and its pan is kept as a
 * turn from its vehicle's heading.
 */
function lookAtAngles(
  motion: BatchMotion,
  scene: Scene,
  shot: Shot,
  { position, time, focalLength }: Pick<CameraMark, 'position' | 'time' | 'focalLength'>,
  lookAt: LookAt,
): { pan: number; tilt: number } {
  const mount = mountAt(motion, scene, shot, time);
  const from = keyInWorld(mount, { position, pan: 0 } as CameraMark).position;
  const aim =
    'entityId' in lookAt
      ? motion.lookAt(scene, shot, entityInScene(scene, lookAt.entityId, 'lookAt.entityId'), from, time, focalLength)
      : aimAngles(from, lookAt);
  return { pan: aim.pan - (mount?.heading ?? 0), tilt: aim.tilt };
}

function toCameraMark(
  motion: BatchMotion,
  scene: Scene,
  shot: Shot,
  input: LayoutCameraMarkInput,
  fallbackFocal: number,
): CameraMark {
  const position = { x: input.x, y: input.y, z: input.z };
  const focalLength = input.focalLengthMm ?? fallbackFocal;
  const aim = input.lookAt
    ? lookAtAngles(motion, scene, shot, { position, time: input.time, focalLength }, input.lookAt)
    : { pan: toRad(input.panDeg!), tilt: toRad(input.tiltDeg!) };
  return {
    id: '',
    time: input.time,
    hold: input.holdS ?? 0,
    easeIn: input.easeIn ?? 0.3,
    easeOut: input.easeOut ?? 0.3,
    position,
    pan: aim.pan,
    tilt: aim.tilt,
    roll: toRad(input.rollDeg ?? 0),
    focalLength,
  };
}

function setCameraMarks(shot: Shot, marks: CameraMark[]): void {
  if (marks.length > LIMITS.cameraMarksPerShot) {
    throw new ApplyError(`a shot holds at most ${LIMITS.cameraMarksPerShot} camera keys`);
  }
  nameCameraMarks(shot.id, shot.camera, withoutSpentTravels(marks, shot.camera.path));
}

/** Put a camera key in: at a time that already has one it takes that key's place and keeps its id. */
function placeCameraMark(shot: Shot, mark: CameraMark): void {
  const replaced = shot.camera.marks.find((existing) => Math.abs(existing.time - mark.time) <= SAME_TIME);
  const rest = shot.camera.marks.filter((existing) => existing !== replaced);
  setCameraMarks(shot, [...rest, replaced ? { ...mark, id: replaced.id } : mark]);
}

/* ------------------------------------------ entities ------------------------------------------ */

function addEntityToScene(scene: Scene, entity: Entity): void {
  const placed = scene.entities.filter((existing) => !isKit(existing)).length;
  if (!isKit(entity) && placed + 1 > LIMITS.entitiesPerScene) {
    throw new ApplyError(`a scene holds at most ${LIMITS.entitiesPerScene} entities (not counting the kit)`);
  }
  scene.entities.push(entity);
}

/** A step of a routine that was worked out on level ground, on what is under it. */
function onGround(ground: LayoutGround, mark: ActorMark): ActorMark {
  const up = (p: V3): V3 => ({ ...p, y: toMillimetre(p.y + ground(p)) });
  return { ...mark, position: up(mark.position), ...(mark.via ? { via: mark.via.map(up) } : {}) };
}

function materializeRoutine(
  doc: LayoutDoc,
  scene: Scene,
  take: BlockingTake,
  specs: Omit<ChoreoEntitySpec, 'marks'>[],
  idPrefix: string,
  labels: string[] | undefined,
  marksOf: (entity: Entity, index: number) => ActorMark[],
): void {
  const ground = layoutGround(scene);
  specs.forEach((spec, i) => {
    const entityId = `${idPrefix}-${i + 1}`;
    if (entityId.length > LIMITS.idLength) throw new ApplyError(`id "${entityId}" is too long`, 'idPrefix');
    requireFreeId(doc, entityId, 'idPrefix');
    const entity: Entity = {
      id: entityId,
      assetId: spec.assetId,
      name: spec.name.slice(0, LIMITS.nameLength),
      transform: { position: { ...spec.position }, rotationY: spec.rotationY, scale: 1 },
    };
    const labelText = labels?.[i] ?? spec.label?.text;
    if (labelText) {
      entity.label = { text: labelText.slice(0, LIMITS.labelLength), color: spec.label?.color ?? ROUTINE_LABEL_COLOR };
    }
    addEntityToScene(scene, entity);
    // The routine is worked out on level ground, and each step of it is set down on what is there.
    const marks = marksOf(entity, i);
    entity.transform.position.y = toMillimetre(spec.position.y + ground(spec.position));
    setTrack(scene, take, entity, marks.map((mark) => onGround(ground, mark)));
  });
}

function checkRoutineOptions(
  kind: 'dance' | 'fight' | 'chase',
  style: string | undefined,
  ending: string | undefined,
  hitsPerSecond: number | undefined,
): void {
  if (hitsPerSecond !== undefined && kind !== 'fight') throw new ApplyError('hitsPerSecond is for a fight', 'hitsPerSecond');
  const styles = choreoStyles(kind).map((choice) => choice.id);
  if (style !== undefined && !styles.includes(style)) {
    throw new ApplyError(`unknown ${kind} style "${style}" (one of: ${styles.join(', ')})`, 'style');
  }
  const endings = choreoEndings(kind).map((choice) => choice.id);
  if (ending !== undefined && !endings.includes(ending)) {
    throw new ApplyError(`unknown ${kind} ending "${ending}" (one of: ${endings.join(', ')})`, 'ending');
  }
}

/** The operation as text with its keys sorted, so a seed hashed from it does not depend on how the caller ordered them. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** A routine's seed: the operation's own, or one hashed from the rest of the operation. Never chance. */
function routineSeed(op: { seed?: number }): number {
  if (op.seed !== undefined) return op.seed;
  const rest: Record<string, unknown> = { ...op };
  delete rest.seed;
  return hashLayoutSeed(canonical(rest));
}

/** Only the options a caller gave: the engine reads a missing one as its default, and an `undefined` one too. */
function given<T extends Record<string, unknown>>(options: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(options)) if (options[key] !== undefined) out[key] = options[key];
  return out as { [K in keyof T]?: Exclude<T[K], undefined> };
}

/* ---------------------------------------- one operation ---------------------------------------- */

type Place = { position: V3; rotationY: number };

const NO_MARKS: readonly ActorMark[] = [];

/** An entity's own marks. Shots of a scene share one blocking, so there is one list to find. */
export function layoutEntityHasMarks(scene: Pick<Scene, 'blocking'>, entityId: string): boolean {
  return ownMarks(scene, entityId).length > 0;
}

function ownMarks(scene: Pick<Scene, 'blocking'>, entityId: string): readonly ActorMark[] {
  for (const take of scene.blocking) {
    const marks = take.tracks.find((track) => track.entityId === entityId)?.marks;
    if (marks && marks.length > 0) return marks;
  }
  return NO_MARKS;
}

/**
 * Where an entity is at the start of the shot, which is where what rides it is carried from. One
 * with marks is at the first of them, wherever it was placed: the engine plays it from its marks
 * and never reads its stored place. Anything else is where it is placed.
 */
function carriesFrom(scene: Pick<Scene, 'entities' | 'blocking'>, entity: Entity): Place {
  const marks = ownMarks(scene, entity.id);
  if (marks.length === 0) return layoutEntityPlace(scene, entity);
  const first = marks.reduce((earliest, mark) => (mark.time < earliest.time ? mark : earliest));
  return { position: first.position, rotationY: first.arriveHeading ?? entity.transform.rotationY };
}

/** How an entity sits on what it rides: where it is from there, and how it is turned. */
function seatOn(scene: Pick<Scene, 'entities' | 'blocking'>, parent: Entity, rider: Entity): NonNullable<Entity['attachedLocal']> {
  const child = rider.transform.position;
  const { position: base, rotationY: heading } = carriesFrom(scene, parent);
  const dx = child.x - base.x;
  const dz = child.z - base.z;
  return {
    x: dx * Math.cos(heading) - dz * Math.sin(heading),
    y: child.y - base.y,
    z: dx * Math.sin(heading) + dz * Math.cos(heading),
    rotY: rider.transform.rotationY - heading,
  };
}

/**
 * Where an entity is placed. For what rides something that is where its seat is: the place of
 * what it rides, and its seat on that, all the way down to what rides nothing or has marks. Its
 * own stored place says the same only while nothing under it has been moved without it, so
 * whoever moves a rider, or reads where one stands, asks here.
 *
 * A rider with marks of its own does not ride: the engine has it at its marks from the first of
 * them, and a layout's marks start at 0 s. Its stored place is what its marks are measured from
 * (`move_entity` shifts them by how far that place moves), so that is its place, as for anything
 * that rides nothing.
 */
export function layoutEntityPlace(scene: Pick<Scene, 'entities' | 'blocking'>, entity: Entity): Place {
  const stored: Place = { position: entity.transform.position, rotationY: entity.transform.rotationY };
  if (entity.attachedTo === undefined || !entity.attachedLocal || ownMarks(scene, entity.id).length > 0) return stored;
  const seats: NonNullable<Entity['attachedLocal']>[] = [];
  let under = entity;
  for (let hops = 0; hops <= scene.entities.length; hops++) {
    if (under.attachedTo === undefined || !under.attachedLocal) break;
    // What is under it is where its own marks have it, whatever that rides.
    if (under !== entity && ownMarks(scene, under.id).length > 0) break;
    const parent = scene.entities.find((candidate) => candidate.id === under.attachedTo);
    if (!parent) break;
    seats.push(under.attachedLocal);
    under = parent;
  }
  if (seats.length === 0) return stored;
  const marks = ownMarks(scene, under.id);
  const first = marks.length > 0 ? marks.reduce((earliest, mark) => (mark.time < earliest.time ? mark : earliest)) : null;
  let { x, y, z } = first ? first.position : under.transform.position;
  let heading = first?.arriveHeading ?? under.transform.rotationY;
  for (const seat of seats.reverse()) {
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    // The engine's own reading of a seat (`resolveMarriages`), and `seatOn` the other way.
    [x, y, z] = [x + seat.x * cos + seat.z * sin, Math.max(LIMITS.entityYMinM, y + seat.y), z - seat.x * sin + seat.z * cos];
    heading += seat.rotY;
  }
  return { position: { x, y, z }, rotationY: heading };
}

/** Nearer than this, a stored place and the seat's are the same place. */
const SAME_PLACE = 1e-9;

/**
 * Puts every rider's stored place where its seat is. A place that already says so is left as it
 * is, to the last bit, so a layout whose riders were never left behind is not rewritten. A rider
 * with marks of its own is left alone: it is at its marks, not on its seat, and its stored place
 * is what those marks are measured from.
 */
function settleRiders(scene: Scene): void {
  for (const entity of scene.entities) {
    if (entity.attachedTo === undefined || !entity.attachedLocal) continue;
    if (ownMarks(scene, entity.id).length > 0) continue;
    const seat = layoutEntityPlace(scene, entity);
    const stored = entity.transform;
    const apart = Math.max(
      Math.abs(stored.position.x - seat.position.x),
      Math.abs(stored.position.y - seat.position.y),
      Math.abs(stored.position.z - seat.position.z),
      Math.abs(stored.rotationY - seat.rotationY),
    );
    if (apart <= SAME_PLACE) continue;
    stored.position = seat.position;
    stored.rotationY = seat.rotationY;
  }
}

/* -------------------------------------------- cues ------------------------------------------- */

/** Takes cues out, and says how many. A shot with none left holds no list, as one that never had any. */
function dropCues(shot: Shot, goes: (cue: LayoutCue) => boolean): number {
  const before = shot.cues?.length ?? 0;
  const kept = shot.cues?.filter((cue) => !goes(cue)) ?? [];
  if (kept.length > 0) shot.cues = kept;
  else delete shot.cues;
  return before - kept.length;
}

function setCues(scene: Scene, shot: Shot, op: Extract<LayoutOp, { op: 'set_cues' }>): void {
  for (const [index, id] of (op.remove ?? []).entries()) {
    if (dropCues(shot, (cue) => cue.id === id) === 0) throw new ApplyError(`shot "${shot.id}" has no cue "${id}"`, `remove.${index}`);
  }
  for (const [index, given] of (op.cues ?? []).entries()) {
    const at = `cues.${index}`;
    const list = (shot.cues ??= []);
    const known = list.find((cue) => cue.id === given.cueId);
    const next = { ...known, id: given.cueId, ...(given.kind && { kind: given.kind }), ...(given.atS !== undefined && { at: given.atS }), ...(given.text && { text: given.text }) } as LayoutCue;
    if (!next.kind || next.at === undefined || !next.text) throw new ApplyError(`there is no cue "${given.cueId}" yet: a new one needs kind, atS and text`, at);
    if (next.at >= shot.duration) throw new ApplyError(`the shot is ${shot.duration} s long, and a cue's time is the shot's own`, `${at}.atS`);
    if (given.lengthS === null) delete next.length;
    else if (given.lengthS !== undefined) next.length = given.lengthS;
    if (given.by === null) delete next.by;
    else if (given.by !== undefined) next.by = subjectInScene(scene, given.by, `${at}.by`).id;
    if (given.delivery === null) delete next.delivery;
    else if (given.delivery !== undefined) next.delivery = given.delivery;
    if (next.kind !== 'line' && (next.by || next.delivery)) throw new ApplyError('only a line has a speaker ("by") and a delivery: leave them out of a sound or music', at);
    if (known) list[list.indexOf(known)] = next;
    else if (list.length >= LAYOUT_CUES.perShot) throw new ApplyError(`a shot holds at most ${LAYOUT_CUES.perShot} cues`, at);
    else list.push(next);
  }
}

/* ------------------------------------------- light ------------------------------------------- */

/** Takes lamps out, and says how many. A scene with none left holds no list, as one that never had any. */
function dropLamps(scene: Scene, goes: (lamp: LayoutLamp) => boolean): number {
  const { environment } = scene;
  const before = environment.lamps?.length ?? 0;
  const kept = environment.lamps?.filter((lamp) => !goes(lamp)) ?? [];
  if (kept.length > 0) environment.lamps = kept;
  else delete environment.lamps;
  return before - kept.length;
}

function setLight(motion: BatchMotion, scene: Scene, op: Extract<LayoutOp, { op: 'set_light' }>): void {
  const { environment } = scene;
  if (op.from && 'headingDeg' in op.from) environment.sunAzimuth = sunAzimuthFromHeading(op.from.headingDeg);
  else if (op.from) {
    const { shotId, side } = op.from;
    const shot = scene.shots.find((candidate) => candidate.id === shotId);
    if (!shot) throw new ApplyError(`no shot "${shotId}" in scene "${scene.id}"`, 'from.shotId');
    environment.sunAzimuth = sunAzimuthFromHeading(headingOfSide(side, motion.cameraAt(scene, shot, 0).pan));
  }
  if (op.elevationDeg !== undefined) environment.sunElevation = toRad(op.elevationDeg);
  if (op.color === 'preset') delete environment.sunColor;
  else if (op.color) environment.sunColor = op.color;

  for (const [index, id] of (op.removeLamps ?? []).entries()) {
    if (!environment.lamps?.some((lamp) => lamp.id === id)) throw new ApplyError(`scene "${scene.id}" has no lamp "${id}"`, `removeLamps.${index}`);
    dropLamps(scene, (lamp) => lamp.id === id);
  }
  for (const [index, { lampId, on, ...given }] of (op.lamps ?? []).entries()) {
    const at = `lamps.${index}`;
    const lamps = (environment.lamps ??= []);
    const known = lamps.find((lamp) => lamp.id === lampId);
    // Its place is measured from what it is on, so a lamp put on something, or taken off, is placed again.
    const moved = known === undefined || (on !== undefined && (on ?? undefined) !== known.on);
    if (moved && (given.x === undefined || given.y === undefined || given.z === undefined)) {
      throw new ApplyError(known ? `lamp "${lampId}" is measured from what it is on: give x, y and z with "on"` : `there is no lamp "${lampId}" yet: a new one needs x, y and z`, at);
    }
    const next: LayoutLamp = { ...LAYOUT_LAMP_DEFAULTS, x: 0, y: 0, z: 0, ...known, ...given, id: lampId };
    if (on === null) delete next.on;
    else if (on !== undefined) next.on = subjectInScene(scene, on, `${at}.on`).id;
    if (next.on && Math.max(Math.abs(next.x), Math.abs(next.z)) > LAYOUT_LAMP_REACH_M) {
      throw new ApplyError(`a lamp on something stays within ${LAYOUT_LAMP_REACH_M} m of it: x and z are measured from that entity`, at);
    }
    if (known) lamps[lamps.indexOf(known)] = next;
    else if (lamps.length >= LAYOUT_LAMPS_PER_SCENE) throw new ApplyError(`a scene holds at most ${LAYOUT_LAMPS_PER_SCENE} lamps: take one out with removeLamps`, at);
    else lamps.push(next);
  }
}

/* ------------------------------------------ effects ------------------------------------------ */

/** Keeps the effects of a scene that pass, and answers with the ids of the others. A scene with none has no list. */
function keepEffects(scene: Scene, keep: (effect: LayoutEffect) => boolean): string[] {
  const gone = (scene.effects ?? []).filter((effect) => !keep(effect)).map((effect) => effect.id);
  if (gone.length === 0) return gone;
  const kept = scene.effects!.filter(keep);
  if (kept.length > 0) scene.effects = kept;
  else delete scene.effects;
  return gone;
}

function effectAnchor(scene: Scene, at: NonNullable<LayoutOpOf<'set_effect'>['at']>, field: string, part: EffectPart): LayoutEffectAnchor {
  if (!('entityId' in at)) return { x: at.x, y: at.y ?? 0, z: at.z };
  return { entityId: subjectInScene(scene, at.entityId, `${field}.entityId`).id, part: at.part ?? part };
}

/** The time and the place of the blow an effect is to be put on. */
function blowFor(scene: Scene, { by, atS }: { by: string; atS?: number }, ground: boolean): { start: number; at: LayoutEffectAnchor } {
  const fighter = subjectInScene(scene, by, 'onBlow.by');
  const landed = landedBlows(scene, fighter.id);
  if (landed.length === 0) throw new ApplyError(`no blow of "${fighter.id}" lands in this scene: send at and startS instead`, 'onBlow.by');
  const blow = atS === undefined ? landed[0]! : landed.reduce((best, one) => (Math.abs(one.atS - atS) < Math.abs(best.atS - atS) ? one : best));
  if (atS !== undefined && Math.abs(blow.atS - atS) > BLOW_WITHIN_S) {
    throw new ApplyError(`no blow of "${fighter.id}" lands within ${BLOW_WITHIN_S} s of ${atS} s; theirs land at ${landed.slice(0, 12).map((one) => one.atS).join(', ')} s`, 'onBlow.atS');
  }
  return { start: blow.atS, at: new BlowReader(scene).place(blow, ground)! };
}
/** How far from the time asked for a blow may be and still be the one that was meant. */
const BLOW_WITHIN_S = 0.5;

/** Makes an effect, or changes the fields sent of the one that has the id. */
function setEffect(doc: LayoutDoc, op: LayoutOpOf<'set_effect'>): string {
  const held = effectIn(doc, op.effectId);
  if (held && op.sceneId !== undefined && op.sceneId !== held.scene.id) {
    throw new ApplyError(`"${op.effectId}" is in scene "${held.scene.id}"; an effect does not change scenes`, 'sceneId');
  }
  if (!held) requireFreeId(doc, op.effectId, 'effectId');
  const named = op.onBlow ? op.onBlow.by : op.at && 'entityId' in op.at ? op.at.entityId : undefined;
  const scene = held?.scene ?? (op.sceneId !== undefined ? findScene(doc, op.sceneId) : named !== undefined ? findEntity(doc, named, op.onBlow ? 'onBlow.by' : 'at.entityId').scene : null);
  if (!scene) throw new ApplyError('a new effect needs sceneId, or at with an entityId', 'sceneId');
  const kindId = op.kind ?? held?.effect.kind;
  if (kindId === undefined) throw new ApplyError(`there is no effect "${op.effectId}" yet: a new one needs its kind`, 'kind');
  const kind = effectKind(kindId);
  // Another kind lasts and measures differently, so what was the old kind's own goes back to usual.
  const was = held && held.effect.kind === kindId ? held.effect : null;

  if (kind.weather) {
    for (const field of ['at', 'to', 'onBlow'] as const) if (op[field]) throw new ApplyError(`${kindId} is all round the camera and takes no place`, field);
    if (op.sizeM !== undefined) throw new ApplyError(`${kindId} has no size; strength says how much of it there is`, 'sizeM');
  }
  if (op.to && !kind.to) throw new ApplyError(`${kindId} goes nowhere; to is for ${EFFECT_KINDS.filter((one: EffectKindSpec) => one.to).map((one) => one.id).join(', ')}`, 'to');
  if (op.to === null && kind.to === 'must') throw new ApplyError(`${kindId} needs to: where it goes`, 'to');
  if (op.onBlow && (op.at !== undefined || op.startS !== undefined)) throw new ApplyError('onBlow gives the place and the time; send it, or at and startS', 'onBlow');
  if (op.onBlow && !goesOnBlows(kindId)) throw new ApplyError(`${kindId} is not put on a blow; impact_flash, shockwave, dust and explosion are`, 'onBlow');
  if (op.family !== undefined && !effectFamilies(kindId).includes(op.family)) {
    throw new ApplyError(`${kindId} is ${effectFamilies(kindId).join(' or ')}, not ${op.family}`, 'family');
  }

  const blow = op.onBlow ? blowFor(scene, op.onBlow, kind.part === 'feet') : null;
  const at = kind.weather ? undefined : (blow?.at ?? (op.at ? effectAnchor(scene, op.at, 'at', kind.part) : held?.effect.at));
  if (!kind.weather && !at) throw new ApplyError(`${kindId} needs at: a point {x, z}, or {entityId} to follow somebody`, 'at');
  if (kind.onSomebody && at && !('entityId' in at)) throw new ApplyError(`${kindId} is drawn round somebody: at must be {entityId}`, 'at');
  const to = !kind.to || op.to === null ? undefined : op.to ? effectAnchor(scene, op.to, 'to', 'middle') : held?.effect.to;
  if (kind.to === 'must' && !to) throw new ApplyError(`${kindId} needs to: where it goes, a point {x, y, z} or {entityId}`, 'to');

  if (at && to && effectFollows({ at }) !== null && effectFollows({ at }) === effectReaches({ to })) throw new ApplyError(`${kindId} would go from "${effectReaches({ to })}" to themself; name somebody else in at or in to, or a point`, op.to ? 'to' : 'at');
  const start = blow?.start ?? op.startS ?? held?.effect.start ?? 0;
  const end = Math.max(...scene.shots.map((shot) => shot.duration));
  if (start >= end) throw new ApplyError(`it would start at ${start} s, and the scene's longest shot ends at ${end} s`, 'startS');
  if (op.lengthS === null && kind.bursts) throw new ApplyError(`${kindId} is over in its own time; send lengthS in seconds, ${kind.length} is usual`, 'lengthS');
  const length = op.lengthS === null ? undefined : (op.lengthS ?? (was ? was.length : (kind.length ?? undefined)));
  const onHost = at && 'entityId' in at ? scene.entities.find((entity) => entity.id === at.entityId) : undefined;
  const usual = kindId === 'aura' && onHost ? Math.min(LIMITS.effectSizeMaxM, Math.max(LIMITS.effectSizeMinM, Math.round(entityHeight(onHost.assetId, onHost.transform.scale, onHost.params) * AURA_OVER_HOST * 100) / 100)) : kind.size;
  const family = op.family ?? was?.family;
  // It stays on its blow until it is given a time or a place of its own, whatever else of it changes.
  const onBlowOf = op.onBlow ? { by: op.onBlow.by } : op.at !== undefined || op.startS !== undefined || !goesOnBlows(kindId) ? undefined : held?.effect.blow;

  const effect: LayoutEffect = {
    id: op.effectId,
    kind: kindId,
    ...(at ? { at } : {}),
    ...(to ? { to } : {}),
    start,
    ...(length !== undefined ? { length } : {}),
    ...(kind.weather ? {} : { size: op.sizeM ?? was?.size ?? usual }),
    strength: op.strength ?? held?.effect.strength ?? 0.6,
    seed: op.seed ?? held?.effect.seed ?? hashLayoutSeed(op.effectId),
    ...(family !== undefined && family !== kind.family ? { family } : {}),
    ...(onBlowOf ? { blow: onBlowOf } : {}),
  };
  if (held) {
    scene.effects = scene.effects!.map((other) => (other === held.effect ? effect : other));
    return `Changed ${op.effectId} (${kindId})${held.effect.blow && !onBlowOf ? ', which is on no blow now' : ''}${held.effect.kind === kindId ? '' : shakesToo(scene, effect)}`;
  }
  if ((scene.effects?.length ?? 0) >= LIMITS.effectsPerScene) throw new ApplyError(`a scene holds at most ${LIMITS.effectsPerScene} effects`, 'effectId');
  scene.effects = [...(scene.effects ?? []), effect];
  return `Added ${op.effectId} (${kindId}) at ${start}s${shakesToo(scene, effect)}`;
}

/** Said of what is heavy enough to shake a camera by itself, where one of the scene's lets it. */
const shakesToo = (scene: Scene, effect: LayoutEffect): string =>
  scene.shots.some((shot) => layoutShakesAt({ ...scene, effects: [effect] } as Scene, shot).some(({ by }) => by)) ? '; it shakes a camera near it by itself, until set_camera_shakes with shakes [] stops that' : '';

/** Applies one operation. A string it returns is its progress line, where the operation alone cannot say what was done. */
function applyOne(doc: LayoutDoc, op: LayoutOp, motion: BatchMotion): string | void {
  switch (op.op) {
    case 'create_scene': {
      if (doc.scenes.length + 1 > LIMITS.scenes) throw new ApplyError(`at most ${LIMITS.scenes} scenes`);
      if (op.sceneId === op.shotId) throw new ApplyError('sceneId and shotId must differ', 'shotId');
      requireFreeId(doc, op.sceneId, 'sceneId');
      requireFreeId(doc, op.shotId, 'shotId');
      requireFreeId(doc, layoutTakeId(op.sceneId), 'sceneId');
      if (op.shotId === layoutTakeId(op.sceneId))
        throw new ApplyError("that shotId is the id of the scene's take", 'shotId');
      const number = Math.max(0, ...doc.scenes.map((scene) => scene.number)) + 1;
      const format = sharedShotFormat(doc);
      const made = newLayoutScene(op.sceneId, number, op.shotId, op.name);
      Object.assign(made.shots[0]!, format);
      doc.scenes.push(made);
      return;
    }
    case 'reset_scene': {
      const scene = findScene(doc, op.sceneId);
      scene.entities = [];
      delete scene.effects;
      for (const take of scene.blocking) take.tracks = [];
      scene.environment = defaultLayoutEnvironment();
      delete scene.look;
      for (const shot of scene.shots) {
        delete shot.cues;
        shot.camera.marks = [];
        lockAim(shot.camera, undefined);
        delete shot.camera.shakes;
        delete shot.camera.focus;
        delete shot.camera.mountEntityId;
        if (shot.camera.rig === 'carMount') shot.camera.rig = 'sticks';
      }
      return;
    }
    case 'set_environment': {
      const scene = findScene(doc, op.sceneId);
      const environment = scene.environment;
      if (op.lighting !== undefined) environment.lighting = op.lighting;
      if (op.sunAzimuthDeg !== undefined) environment.sunAzimuth = toRad(op.sunAzimuthDeg);
      if (op.sunElevationDeg !== undefined) environment.sunElevation = toRad(op.sunElevationDeg);
      if (op.fog !== undefined) environment.fog = op.fog;
      const kitWas = scene.entities.find(isKit);
      if (op.kit !== undefined) {
        scene.entities = scene.entities.filter((entity) => !isKit(entity));
        if (op.kit !== 'none') {
          const kitId = layoutKitId(scene.id);
          requireFreeId(doc, kitId, 'kit');
          scene.entities.unshift({
            id: kitId,
            assetId: op.kit,
            name: assetSpec(op.kit).name,
            transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale: 1 },
            // Only a set chosen now goes on: one that a layout has keeps the ends it was staged with.
            ...given({ params: onwardParams(op.kit) }),
          });
        }
      }
      setStage(scene, op, kitWas);
      return;
    }
    case 'add_entity': {
      const scene = findScene(doc, op.sceneId);
      requireFreeId(doc, op.entityId, 'entityId');
      const entity: Entity = {
        id: op.entityId,
        assetId: op.assetId,
        name: (op.label ?? assetSpec(op.assetId).name).slice(0, LIMITS.nameLength),
        transform: {
          position: { x: op.x, y: op.y ?? 0, z: op.z },
          rotationY: toRad(op.headingDeg ?? 0),
          scale: op.scale ?? 1,
        },
      };
      if (op.label) entity.label = { text: op.label, color: op.color ?? DEFAULT_LABEL_COLOR };
      resize(entity, op);
      entity.transform.position.y = heightAt(groundOf(scene, entity), op);
      addEntityToScene(scene, entity);
      return describeLayoutOp(op) + stoodUpWords(entity, op);
    }
    case 'add_crowd': {
      const scene = findScene(doc, op.sceneId);
      const was = scene.entities.find((entity) => entity.id === op.entityId && isLayoutCrowd(entity));
      if (!was) requireFreeId(doc, op.entityId, 'entityId');
      refuseLostColour(op, was);
      const params = crowdParams(op, was ? crowdOf(was) : null);
      const tooMany = crowdsFault([...scene.entities.filter((entity) => entity !== was), { assetId: LAYOUT_CROWD_ASSET_ID, params }]);
      if (tooMany) throw new ApplyError(tooMany, 'count');
      const label = op.label ? { text: op.label, color: op.color ?? was?.label?.color ?? DEFAULT_LABEL_COLOR } : undefined;
      const name = (op.label ?? assetSpec(LAYOUT_CROWD_ASSET_ID).name).slice(0, LIMITS.nameLength);
      if (was) {
        Object.assign(was, { params, ...(label ? { label, name } : {}) });
        if (!label && op.color && was.label) was.label = { ...was.label, color: op.color };
        moveWithMarks(scene, was, op);
        return;
      }
      addEntityToScene(scene, {
        id: op.entityId,
        assetId: LAYOUT_CROWD_ASSET_ID,
        name,
        transform: { position: { x: op.x, y: heightAt(layoutGround(scene), op), z: op.z }, rotationY: toRad(op.headingDeg ?? 0), scale: 1 },
        params,
        ...(label ? { label } : {}),
      });
      return;
    }
    case 'build_object': {
      const scene = findScene(doc, op.sceneId);
      const parts = op.parts.map(storedPart);
      const params = sizeParams(builtSize(parts));
      const label = op.label ? { text: op.label, color: op.color ?? DEFAULT_LABEL_COLOR } : undefined;
      const name = (op.label ?? assetSpec(LAYOUT_BUILT_ASSET_ID).name).slice(0, LIMITS.nameLength);
      const built = scene.entities.find((entity) => entity.id === op.entityId && entity.parts !== undefined);
      refuseLostColour(op, built);
      if (built) {
        const was = { parts: built.parts, params: built.params, transform: { ...built.transform } };
        // Its parts are given in metres, so a scale it had is spent.
        Object.assign(built, { parts, params, ...(label ? { label, name } : {}) });
        built.transform.scale = op.scale ?? 1;
        if (!label && op.color && built.label) built.label = { ...built.label, color: op.color };
        refuseTooLarge(built, 'parts');
        growSeats(scene, built, ...rebuiltSides(was, built));
        moveWithMarks(scene, built, op);
        return;
      }
      requireFreeId(doc, op.entityId, 'entityId');
      const entity: Entity = {
        id: op.entityId,
        assetId: LAYOUT_BUILT_ASSET_ID,
        name,
        transform: { position: { x: op.x, y: op.y ?? 0, z: op.z }, rotationY: toRad(op.headingDeg ?? 0), scale: op.scale ?? 1 },
        params,
        parts,
        ...(label ? { label } : {}),
      };
      refuseTooLarge(entity, 'parts');
      addEntityToScene(scene, entity);
      return;
    }
    case 'move_entity': {
      const { scene, entity } = findEntity(doc, op.entityId);
      if (isKit(entity)) throw new ApplyError('the environment kit is not moved', 'entityId');
      const sizeWas = sidesOf(entity);
      const { rotationY: faced, scale: sized } = entity.transform;
      if (op.scale !== undefined) entity.transform.scale = op.scale;
      resize(entity, op);
      growSeats(scene, entity, sizeWas);
      moveWithMarks(scene, entity, op);
      // A motion they were given is done the way they face; a fight is the way it was staged.
      const isSeated = ({ gait, position }: LayoutActorMark): boolean =>
        (gait === 'sit' || gait === 'lie') && scene.entities.some((seat) => seat !== entity && isSatOn(seat, { position: seat.transform.position, heading: seat.transform.rotationY }, position, entity.transform.scale));
      for (const take of scene.blocking) {
        if (take.tracks.some((track) => track.marks.some((mark) => mark.hit && (track.entityId === entity.id || mark.hit.on === entity.id)))) continue;
        const marks = marksOf(take, entity);
        const turned = turnedWith(marks, entity.transform.position, entity.transform.rotationY - faced, sized, isSeated);
        if (turned !== marks) setTrack(scene, take, entity, [...turned]);
      }
      // How soon somebody has to get up goes with their size, however it was given.
      if (op.scale !== undefined || op.heightM !== undefined) {
        for (const take of scene.blocking) {
          if (take.tracks.some((track) => track.entityId === entity.id && track.marks.some((mark) => mark.fallen || liesAt(mark)))) setTrack(scene, take, entity, marksOf(take, entity));
        }
      }
      return;
    }
    case 'set_label': {
      const { entity } = findEntity(doc, op.entityId);
      if (op.label === null) delete entity.label;
      else entity.label = { text: op.label, color: op.color ?? entity.label?.color ?? DEFAULT_LABEL_COLOR };
      return;
    }
    case 'remove_entity': {
      const held = effectIn(doc, op.entityId);
      if (held) {
        keepEffects(held.scene, (effect) => effect !== held.effect);
        return;
      }
      const { scene, entity } = findEntity(doc, op.entityId);
      // A camera that rode it is left where it was at each of its keys, on sticks. Its keys are
      // read before anything is removed, while the vehicle can still say where it was.
      for (const shot of scene.shots) {
        if (shot.camera.mountEntityId !== entity.id) continue;
        rehomeCamera(motion, scene, shot, () => {
          delete shot.camera.mountEntityId;
          if (shot.camera.rig === 'carMount') shot.camera.rig = 'sticks';
        });
      }
      scene.entities = scene.entities.filter((existing) => existing.id !== entity.id);
      const lamps = dropLamps(scene, (lamp) => lamp.on === entity.id);
      for (const take of scene.blocking) {
        take.tracks = take.tracks.filter((track) => track.entityId !== entity.id);
        // A blow at someone who is no longer there is a movement and nothing more.
        for (const track of take.tracks) {
          if (!track.marks.some((mark) => mark.hit?.on === entity.id)) continue;
          track.marks = track.marks.map((mark) => {
            if (mark.hit?.on !== entity.id) return mark;
            const rest: LayoutActorMark = { ...mark };
            delete rest.hit;
            return rest;
          });
        }
      }
      for (const rider of scene.entities) {
        if (rider.attachedTo === entity.id) {
          delete rider.attachedTo;
          delete rider.attachedLocal;
        }
      }
      let lines = 0;
      for (const shot of scene.shots) {
        if (shot.camera.trackEntityId === entity.id) lockAim(shot.camera, undefined);
        lines += dropCues(shot, (cue) => cue.by === entity.id);
        setFocus(shot, shot.camera.focus?.filter((pull) => pull.entityId !== entity.id));
      }
      // With them go the effects on them, those that go to them, and those on a blow of theirs.
      const effects = keepEffects(scene, (effect) => ![effectFollows(effect), effectReaches(effect), effect.blow?.by].includes(entity.id));
      const gone = [lines > 0 ? `${lines} ${lines === 1 ? 'line' : 'lines'} they say` : '', lamps > 0 ? `${lamps} ${lamps === 1 ? 'lamp' : 'lamps'} on them` : '', effects.join(', ')].filter(Boolean);
      return gone.length > 0 ? `Removed ${entity.id}, with ${gone.join(' and ')}` : undefined;
    }
    case 'attach_entity': {
      const { scene, entity } = findEntity(doc, op.entityId);
      if (isKit(entity)) throw new ApplyError('the environment kit rides nothing', 'entityId');
      if (op.parentId === null) {
        delete entity.attachedTo;
        delete entity.attachedLocal;
        return;
      }
      if (op.parentId === entity.id) throw new ApplyError('an entity cannot ride itself', 'parentId');
      const parent = subjectInScene(scene, op.parentId, 'parentId');
      let cursor: Entity | undefined = parent;
      for (let hops = 0; cursor && hops <= scene.entities.length; hops++) {
        if (cursor.attachedTo === entity.id) throw new ApplyError('that would make a loop of riders', 'parentId');
        const next: string | undefined = cursor.attachedTo;
        cursor = next === undefined ? undefined : scene.entities.find((candidate) => candidate.id === next);
      }
      entity.attachedTo = parent.id;
      entity.attachedLocal = seatOn(scene, parent, entity);
      return;
    }
    case 'add_mark': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      checkMarkTimes([op.mark.time], shot, 'mark.time');
      const existing = marksOf(take, entity);
      // A mark at a time that already has one takes its place, and its id.
      const replaced = existing.find((mark) => Math.abs(mark.time - op.mark.time) <= SAME_TIME);
      const mark = toActorMark(op.mark, entity, 'mark', groundOf(scene, entity));
      setTrack(scene, take, entity, [
        ...existing.filter((other) => other !== replaced),
        replaced ? { ...mark, id: replaced.id } : mark,
      ]);
      return;
    }
    case 'update_mark': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      const marks = marksOf(take, entity);
      const current = namedMark(take, entity, op.markId);
      // Lying there because they fell, or because they were told to stay down where they had fallen.
      const stored = take.tracks.find((track) => track.entityId === entity.id)!.marks.find((mark) => mark.id === current.id)!;
      const getsThemUp = op.gait !== undefined && liesAt(stored) && !staysDown(op.gait);
      if (getsThemUp && liesAt(current) && op.time === undefined) refuseSpringingUp(take, entity, current, shot);
      const next: LayoutActorMark = { ...current, position: { ...current.position } };
      if (op.time !== undefined) {
        checkMarkTimes([op.time], shot, 'time');
        if (marks.some((other) => other.id !== current.id && Math.abs(other.time - op.time!) <= SAME_TIME)) {
          throw new ApplyError(`"${entity.id}" already has a mark at ${op.time} s`, 'time');
        }
        next.time = op.time;
      }
      const ground = groundOf(scene, entity);
      if (op.x !== undefined) next.position.x = op.x;
      if (op.z !== undefined) next.position.z = op.z;
      if (op.y !== undefined) next.position.y = op.y;
      else if (ground && (op.x !== undefined || op.z !== undefined)) next.position.y = heightMoved(ground, current.position, next.position);
      if (op.holdS !== undefined) next.hold = op.holdS;
      if (op.easeIn !== undefined) next.easeIn = op.easeIn;
      if (op.easeOut !== undefined) next.easeOut = op.easeOut;
      if (op.faceHeadingDeg === null) delete next.arriveHeading;
      else if (op.faceHeadingDeg !== undefined) next.arriveHeading = toRad(op.faceHeadingDeg);
      if (op.via === null || op.via?.length === 0) delete next.via;
      else if (op.via !== undefined) next.via = op.via.map((p) => ({ x: p.x, y: heightAt(ground, p), z: p.z }));
      // Told to lie where it lies already, a mark keeps the pose of the fall.
      const gait = op.gait !== undefined && liesAt(current) && staysDown(op.gait) && liesWhereTheyFell(current.position, next, entity.transform.scale) ? undefined : op.gait;
      // A gait or a heading of its own is what the mark does from now on, footwork or not.
      if (gait !== undefined || op.faceHeadingDeg === null) delete next.keepFacing;
      if (gait !== undefined) {
        next.gait = gait;
        if (liesAt(next)) delete next.joints;
      }
      const changed = marks.map((mark) => (mark.id === current.id ? next : mark));
      if (getsThemUp) {
        // Moved to a later time in the same operation, it is one to get up for, where there is time.
        const played = afterFalls(entity, withStartMark(entity, changed));
        const before = played[played.findIndex((mark) => mark.id === current.id) - 1];
        if (before && liesAt(before)) refuseSpringingUp(take, entity, current, shot);
      }
      setTrack(scene, take, entity, changed);
      return;
    }
    case 'remove_mark': {
      const { scene, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      const removed = namedMark(take, entity, op.markId);
      const rest = marksOf(take, entity).filter((mark) => mark.id !== removed.id);
      if (removed.time > SAME_TIME || rest.length === 0) {
        setTrack(scene, take, entity, rest);
        return;
      }
      // The mark at 0 s is where the entity starts, and an entity with marks always has one. So
      // taking it away puts the start back where the entity stands: the same mark, with the same
      // id, standing at the placed position. Where it is that already, nothing would change.
      const home = entity.transform.position;
      const start: ActorMark = { id: removed.id, time: 0, hold: 0, easeIn: 0.25, easeOut: 0.25, position: { ...home }, gait: 'stand' };
      const isPlainStart =
        removed.gait === 'stand' &&
        removed.hold === 0 &&
        removed.via === undefined &&
        removed.arriveHeading === undefined &&
        removed.joints === undefined &&
        Math.hypot(removed.position.x - home.x, removed.position.y - home.y, removed.position.z - home.z) < 1e-6;
      if (isPlainStart) {
        throw new ApplyError(
          `"${entity.id}" already starts where it stands, and its other marks need that start; remove those, or move it with move_entity`,
          'markId',
        );
      }
      setTrack(scene, take, entity, [start, ...rest]);
      return `Put ${entity.id}'s start back where it stands`;
    }
    case 'set_marks': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      const times = op.marks.map((mark) => mark.time);
      checkMarkTimes(times, shot, 'marks');
      if (new Set(times).size !== times.length) throw new ApplyError('two marks share a time', 'marks');
      const ground = groundOf(scene, entity);
      setTrack(scene, take, entity, op.marks.map((mark, index) => toActorMark(mark, entity, `marks.${index}`, ground)));
      return;
    }
    case 'shift_marks': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      const marks = marksOf(take, entity);
      if (marks.length === 0) throw new ApplyError(`"${entity.id}" has no marks to shift`, 'entityId');
      const from = op.fromS ?? 0;
      const shifted = marks.map((mark) => (mark.time >= from - 1e-9 ? { ...mark, time: mark.time + op.byS } : mark));
      if (shifted.some((mark) => mark.time < -1e-9)) throw new ApplyError('a mark would move before 0 s', 'byS');
      checkMarkTimes(
        shifted.map((mark) => mark.time),
        shot,
        'byS',
      );
      const times = shifted.map((mark) => Math.round(mark.time / SAME_TIME));
      if (new Set(times).size !== times.length) throw new ApplyError('two marks would share a time', 'byS');
      // Moving the first mark later leaves a gap at 0 s, which the first-mark rule fills: the entity waits.
      setTrack(
        scene,
        take,
        entity,
        shifted.map((mark) => ({ ...mark, time: Math.max(0, mark.time) })),
      );
      return;
    }
    case 'apply_motion_preset': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      for (const entityId of op.entityIds) {
        const entity = entityInScene(scene, entityId, 'entityIds');
        if (!isPerson(entity)) {
          throw new ApplyError(`motion presets are for people; "${entityId}" is ${entity.assetId}`, 'entityIds');
        }
        const { scale, position, rotationY } = entity.transform;
        const marks = motionMarks(op.presetId, { assetId: entity.assetId, scale, position, heading: rotationY }, op.startS ?? 0, shot.duration);
        if (!marks || marks.length === 0) {
          throw new ApplyError(`motion preset "${op.presetId}" produced no marks`, 'presetId');
        }
        setTrack(scene, take, entity, withinShot(marks.map(unnamed), shot));
      }
      return;
    }
    case 'apply_action_preset': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      const preset = ACTION_PRESETS.find((candidate) => candidate.id === op.presetId)!;
      const at = entity.transform.position;
      const specs = preset.generate({
        start: { x: at.x, y: at.y, z: at.z, heading: entity.transform.rotationY },
        duration: shot.duration,
      });
      setTrack(scene, take, entity, withinShot(specs.map(fromGenerated(entity)), shot));
      return;
    }
    case 'perform_face': {
      const { scene, take } = findShot(doc, op.shotId);
      const entity = entityInScene(scene, op.entityId);
      if (!hasFace(entity.assetId)) {
        throw new ApplyError(
          entity.assetId.startsWith('person.')
            ? `"${entity.id}" is ${entity.assetId}, which has no face that moves; give_face turns them into one that has, and their marks and lines stay`
            : `a face is performed by a person, and "${entity.id}" is ${entity.assetId}`,
          'entityId',
        );
      }
      // The shots of a scene film one performance, and one of them may stay longer than this one.
      const filmed = Math.max(...scene.shots.map((one) => one.duration));
      op.beats.forEach((beat, index) => {
        if (index > 0 && beat.atS < op.beats[index - 1]!.atS + 1e-3) {
          throw new ApplyError('expressions are in time order, each later than the one before it', `beats.${index}.atS`);
        }
        if (beat.atS > filmed + 1e-9) {
          throw new ApplyError(
            `the expression at ${beat.atS} s lies past the end of every shot of the scene, of which the longest is ${filmed} s; make a shot longer first, or set it sooner`,
            `beats.${index}.atS`,
          );
        }
      });
      setFace(doc, take, entity, faceBeats(op.beats));
      return;
    }
    case 'give_face': {
      const { scene, entity } = findEntity(doc, op.entityId);
      if (hasFace(entity.assetId)) return;
      if (!entity.assetId.startsWith('person.')) throw new ApplyError(`only a person has a face, and "${entity.id}" is ${entity.assetId}`, 'entityId');
      const [actor] = FACE_ASSET_IDS;
      // As tall as they were drawn, which is over the catalogue's height, so that a framing still has
      // their face and a blow still ends on it.
      const scale = (entity.transform.scale * crownOf(entity.assetId)) / crownOf(actor!);
      const transform = { ...entity.transform, scale: Math.min(LIMITS.scaleMax, Math.max(LIMITS.scaleMin, Math.round(scale * 1000) / 1000)) };
      const before = { ...scene, entities: scene.entities.map((one) => (one === entity ? { ...one } : one)) };
      Object.assign(entity, { transform, assetId: actor! });
      // An arm of theirs is a little shorter all the same.
      const longest = scene.shots.reduce((most, shot) => (shot.duration > most.duration ? shot : most));
      const lost = blowsLostBy(before, scene, entity.id, (id, t) => motion.stateAt(scene, longest, id, t));
      return lost > 0 ? `${describeLayoutOp(op)}. ${lost === 1 ? 'One blow of their fight does' : `${lost} blows of their fight do`} not reach any more: send all the beats of that fight again, in one perform_fight` : undefined;
    }
    case 'stage_routine': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const cap = LIMITS.performers[op.kind];
      const minimum = op.kind === 'dance' ? 1 : 2;
      if (op.performers > cap || op.performers < minimum) {
        throw new ApplyError(`a ${op.kind} takes ${minimum} to ${cap} performers`, 'performers');
      }
      const origin = { x: op.x, z: op.z, heading: toRad(op.headingDeg ?? 0) };
      let specs: ChoreoEntitySpec[];
      if (op.kind === 'car_chase') {
        if (op.hitsPerSecond !== undefined) throw new ApplyError('hitsPerSecond is for a fight', 'hitsPerSecond');
        const style = op.style ?? 'straight';
        if (style !== 'straight' && style !== 'weaving') {
          throw new ApplyError('car_chase style is "straight" or "weaving"', 'style');
        }
        specs = generateSequence({ type: 'carChase', count: op.performers, style, origin, duration: shot.duration });
      } else {
        checkRoutineOptions(op.kind, op.style, op.ending, op.hitsPerSecond);
        if (op.kind === 'fight') {
          return describeLayoutOp(op) + stageFight(doc, scene, take, shot, op, origin);
        }
        if (op.kind === 'chase') {
          const assetIds = Array.from({ length: op.performers }, (_, i) => (i === 0 || i % 2 === 1 ? 'person.man' : 'person.woman'));
          const performers = planFootChase({ assetIds, origin, durationS: shot.duration, seed: routineSeed(op), ending: op.ending });
          const chase = performers.map(({ marks, ...place }, i) => ({
            ...place,
            assetId: assetIds[i]!,
            name: i === 0 ? 'Runner' : op.performers > 2 ? `Pursuer ${i}` : 'Pursuer',
            ...(i === 0 ? { label: { text: 'RUNNER', color: '#e5484d' } } : {}),
            marks: marks.map(fromChase),
          }));
          materializeRoutine(doc, scene, take, chase, op.idPrefix, op.labels, (entity, i) => onTheFloor(entity, chase[i]!.marks));
          return;
        }
        specs = buildRoutine(
          {
            kind: op.kind,
            performers: op.performers,
            durationS: shot.duration,
            seed: routineSeed(op),
            ...given({
              bpm: op.bpm,
              style: op.style,
              formation: op.formation,
              canon: op.canon,
              mirror: op.mirror,
              formationChange: op.formationChange,
              ending: op.ending,
            }),
          },
          { origin },
        );
      }
      if (!specs || specs.length === 0) throw new ApplyError('the routine produced no performers', 'kind');
      materializeRoutine(doc, scene, take, specs, op.idPrefix, op.labels, (entity, i) => onTheFloor(entity, fitRoutine(entity, specs[i]!.marks.map(fromGenerated(entity)), shot)));
      return;
    }
    case 'choreograph_entities': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      checkRoutineOptions(op.kind, op.style, op.ending, op.hitsPerSecond);
      const people = op.entityIds.map((entityId) => {
        const entity = entityInScene(scene, entityId, 'entityIds');
        if (!isPerson(entity))
          throw new ApplyError(`routines are for people; "${entityId}" is ${entity.assetId}`, 'entityIds');
        return entity;
      });
      if (new Set(op.entityIds).size !== op.entityIds.length)
        throw new ApplyError('an entity is listed twice', 'entityIds');
      const minimum = op.kind === 'dance' ? 1 : 2;
      if (people.length < minimum || people.length > LIMITS.performers[op.kind]) {
        throw new ApplyError(`a ${op.kind} takes ${minimum} to ${LIMITS.performers[op.kind]} people`, 'entityIds');
      }
      if (op.kind === 'fight') {
        return describeLayoutOp(op) + choreographFight(scene, take, shot, op, people);
      }
      if (op.kind === 'chase') {
        const [assetIds, scales] = [people.map((entity) => entity.assetId), people.map((entity) => entity.transform.scale)];
        if (!canChase(assetIds, scales)) {
          const [small, large] = [Math.min(...scales), Math.max(...scales)].map((scale) => people[scales.indexOf(scale)]!.id);
          throw new ApplyError(`"${large}" is ${Math.round(Math.max(...scales) / Math.min(...scales))} times the size of "${small}": at a pace "${small}" can keep it would hardly move, so no chase can be made of them. Make them nearer in size, or give each marks of their own`, 'entityIds');
        }
        // From where the one who runs is standing, the way they face; the rest join it from where they are.
        const { position } = people[0]!.transform;
        const rotationY = awayFromPursuers(people);
        const faced = people[0]!.transform.rotationY;
        const chase = planFootChase({
          assetIds,
          scales,
          origin: { x: position.x, z: position.z, heading: rotationY },
          durationS: shot.duration,
          seed: routineSeed(op),
          ending: op.ending,
        });
        people.forEach((entity, i) => {
          entity.transform.rotationY = chase[i]!.rotationY;
          const marks = chase[i]!.marks.map(fromChase).map((mark) => ({ ...mark, position: { ...mark.position, y: mark.position.y + position.y } }));
          setTrack(scene, take, entity, joinRoutine(entity, onTheFloor(entity, marks), shot, op.kind));
        });
        if (rotationY !== faced) return `${describeLayoutOp(op)}: "${people[0]!.id}" runs away from the others, who stand in the way they faced`;
        return;
      }
      const centreX = people.reduce((sum, entity) => sum + entity.transform.position.x, 0) / people.length;
      const centreZ = people.reduce((sum, entity) => sum + entity.transform.position.z, 0) / people.length;
      const specs = buildRoutine(
        {
          kind: op.kind,
          performers: people.length,
          durationS: shot.duration,
          seed: routineSeed(op),
          ...given({ bpm: op.bpm, style: op.style, ending: op.ending }),
        },
        { origin: { x: centreX, z: centreZ, heading: people[0]!.transform.rotationY } },
      );
      people.forEach((entity, i) => {
        const spec = specs[i];
        if (!spec) return;
        const turned = spec.rotationY - entity.transform.rotationY;
        entity.transform.rotationY = spec.rotationY;
        // A rider is turned in its seat: the seat says how it is turned on what it rides, and
        // is what it goes back to if its marks are taken away. Turned only: one that already had
        // marks is stored where they are, and its seat is not made again from there.
        const ridden = entity.attachedTo === undefined ? undefined : scene.entities.find((candidate) => candidate.id === entity.attachedTo);
        if (ridden && entity.attachedLocal) entity.attachedLocal = { ...entity.attachedLocal, rotY: entity.attachedLocal.rotY + turned };
        // It is written for the ground: somebody on a stage dances up there.
        const { y } = entity.transform.position;
        const steps = spec.marks.map((mark) => ({ ...mark, position: { ...mark.position, y: mark.position.y + y } }));
        const routine = onTheFloor(entity, fitRoutine(entity, steps.map(fromGenerated(entity)), shot));
        setTrack(scene, take, entity, joinRoutine(entity, routine, shot, op.kind));
      });
      return;
    }
    case 'perform_fight': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const people = new Map<string, Entity>();
      op.beats.forEach((beat, index) => {
        for (const field of ['by', 'on'] as const) {
          const entity = entityInScene(scene, beat[field], `beats.${index}.${field}`);
          if (!isPerson(entity)) throw new ApplyError(`fighters are people; "${entity.id}" is ${entity.assetId}`, `beats.${index}.${field}`);
          people.set(entity.id, entity);
        }
        if (beat.by === beat.on) throw new ApplyError('a fighter cannot strike themselves', `beats.${index}.on`);
      });
      if (people.size > LIMITS.performers.fight) {
        throw new ApplyError(`a fight takes at most ${LIMITS.performers.fight} people`, 'beats');
      }
      // It ends before the shortest shot that films it does, or that shot is too short for it.
      const short = scene.shots.reduce((least, one) => (one.duration < least.duration ? one : least));
      const over = Math.max(...op.beats.map((beat) => beat.atS + (beat.outcome === 'knocks_down' ? FALL_SECONDS : 0)));
      if (over > short.duration && over <= shot.duration) {
        throw new ApplyError(
          `shot "${short.id}" films the same scene and ends at ${short.duration} s, before this fight does: lengthen it to ${Math.ceil(over * 100 - 1e-6) / 100} s with update_shot first`,
          'shotId',
        );
      }
      const plan = directFight(
        { fighters: [...people.values()].map(fighterOf), beats: op.beats, durationS: shot.duration, filmedS: short.duration },
        LIMITS.marksPerTrack,
      );
      if (!plan.ok) throw new ApplyError(plan.faults[0]!.message, plan.faults[0]!.path, plan.faults.slice(1));
      const blows = layoutBlowTimes(scene, shot);
      for (const [entityId, marks] of plan.marks) setTrack(scene, take, people.get(entityId)!, marks.map(fromFight));
      return describeLayoutOp(op) + comesDown(people.values(), plan.marks) + shakesLeftBehind(scene, shot, blows);
    }
    case 'create_shot': {
      const scene = findScene(doc, op.sceneId);
      if (scene.shots.length + 1 > LIMITS.shotsPerScene) {
        throw new ApplyError(`a scene holds at most ${LIMITS.shotsPerScene} shots`);
      }
      requireFreeId(doc, op.shotId, 'shotId');
      const letter = String.fromCharCode(65 + scene.shots.length);
      const shot = newLayoutShot(scene.id, op.shotId, op.name ?? `${scene.number}${letter}`, op.durationS ?? 8);
      Object.assign(shot, sharedShotFormat(doc));
      // The same rule as update_shot: a shot is never made shorter than the blocking it films.
      const blockingEnd = takeEnd(scene.blocking[0]);
      if (shot.duration + 1e-9 < blockingEnd) {
        throw new ApplyError(
          `the scene's marks run to ${blockingEnd} s; give the new shot a durationS of at least that`,
          'durationS',
        );
      }
      if (op.copyCameraFrom) {
        const source = scene.shots.find((candidate) => candidate.id === op.copyCameraFrom);
        if (!source) throw new ApplyError(`no shot "${op.copyCameraFrom}" in scene "${scene.id}"`, 'copyCameraFrom');
        const camera = cloneLayoutData(source.camera);
        camera.seed = hashLayoutSeed(op.shotId);
        // The copied keys are the new shot's own: they are named for it, in time order, from 1.
        camera.markSeq = 0;
        nameCameraMarks(
          op.shotId,
          camera,
          withoutSpentTravels(camera.marks.filter((mark) => mark.time <= shot.duration), camera.path).map((mark) => ({ ...mark, id: '' })),
        );
        // The same blow shakes a second camera on the same action.
        const felt = camera.shakes?.filter((shake) => shake.time <= shot.duration);
        // One that nothing shakes stays so; one whose shakes all come later is a camera like any other.
        if (felt && (felt.length > 0 || camera.shakes!.length === 0)) camera.shakes = felt;
        else delete camera.shakes;
        shot.camera = camera;
        setFocus(shot, camera.focus?.filter((pull) => pull.time <= shot.duration));
        shot.aspect = source.aspect;
        shot.fps = source.fps;
      }
      scene.shots.push(shot);
      return;
    }
    case 'update_shot': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      if (op.durationS !== undefined) {
        // Only a cut is held to the marks here. Lengthening is how a shot shorter than the
        // blocking it films is mended; the document rule then says whether it is long enough.
        if (op.durationS < shot.duration - 1e-9) {
          const shaken = shot.camera.shakes?.at(-1);
          if (shaken && shaken.time > op.durationS + 1e-9) {
            throw new ApplyError(`its camera is shaken at ${shaken.time} s; send set_camera_shakes without that one before making the shot ${op.durationS} s long`, 'durationS');
          }
          const pulled = shot.camera.focus?.at(-1);
          if (pulled && pulled.time > op.durationS + 1e-9) {
            throw new ApplyError(`its focus moves at ${pulled.time} s; send set_focus without that one before making the shot ${op.durationS} s long`, 'durationS');
          }
          const latest = Math.max(takeEnd(take), ...shot.camera.marks.map((mark) => mark.time));
          if (op.durationS + 1e-9 < latest) {
            throw new ApplyError(
              `marks run to ${latest} s; move or shift them before making the shot ${op.durationS} s long, or clear them with set_marks and no marks where they are to be set again`,
              'durationS',
            );
          }
          keepsFaces(scene, take, shot, op.durationS, 'durationS');
          const lastCue = Math.max(0, ...(shot.cues ?? []).map((cue) => cue.at));
          if (op.durationS <= lastCue) {
            throw new ApplyError(`cues run to ${lastCue} s; move or remove them before making the shot ${op.durationS} s long`, 'durationS');
          }
          const used = layoutFilmUse(doc, shot.id, op.durationS);
          if (used) throw new ApplyError(`${used} shows this shot to ${Number(used.toS.toFixed(3))} s; have that cut of the film end sooner first`, 'durationS');
        }
        shot.duration = op.durationS;
        keepFilmSpeedsWithin(doc, shot.id, op.durationS);
      }
      if (op.name !== undefined) shot.name = op.name;
      if (op.fps !== undefined) shot.fps = op.fps;
      if (op.aspect !== undefined) shot.aspect = op.aspect;
      if (op.notes === null) delete shot.notes;
      else if (op.notes !== undefined) shot.notes = op.notes;
      return;
    }
    case 'delete_shot': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      if (scene.shots.length <= 1) throw new ApplyError('a scene keeps at least one shot', 'shotId');
      keepsFaces(scene, take, shot, 0, 'shotId');
      const used = layoutFilmUse(doc, shot.id);
      if (used) throw new ApplyError(`${used} uses this shot; take that cut out of the film first`, 'shotId');
      scene.shots = scene.shots.filter((existing) => existing.id !== shot.id);
      return;
    }
    case 'set_light': {
      setLight(motion, findScene(doc, op.sceneId), op);
      return;
    }
    case 'set_look': {
      const of = op.entityId === undefined ? findScene(doc, op.sceneId!) : findEntity(doc, op.entityId).entity;
      if ('assetId' in of && isKit(of)) throw new ApplyError('the environment kit is the set: give the place its look with sceneId', 'entityId');
      const look = { ...of.look };
      if (op.words === null) delete look.words;
      else if (op.words !== undefined) look.words = op.words;
      if (op.generationId === null) delete look.generationId;
      else if (op.generationId !== undefined) look.generationId = op.generationId;
      if (look.words === undefined && look.generationId === undefined) delete of.look;
      else of.look = look;
      return;
    }
    case 'set_cues': {
      const { scene, shot } = findShot(doc, op.shotId);
      setCues(scene, shot, op);
      return;
    }
    case 'set_camera': {
      const { scene, shot } = findShot(doc, op.shotId);
      setCameraMarks(shot, [toCameraMark(motion, scene, shot, { ...op.mark, time: 0 }, focalLengthAt(shot, 0))]);
      return;
    }
    case 'add_camera_mark': {
      const { scene, shot } = findShot(doc, op.shotId);
      checkMarkTimes([op.mark.time], shot, 'mark.time');
      placeCameraMark(shot, toCameraMark(motion, scene, shot, op.mark, focalLengthAt(shot, op.mark.time)));
      return;
    }
    case 'update_camera_mark': {
      const { scene, shot } = findShot(doc, op.shotId);
      const marks = shot.camera.marks;
      const current = marks.find((mark) => mark.id === op.markId);
      if (!current) throw new ApplyError(`shot "${shot.id}" has no camera key "${op.markId}"`, 'markId');
      const next: CameraMark = { ...current, position: { ...current.position } };
      if (op.time !== undefined) {
        checkMarkTimes([op.time], shot, 'time');
        if (marks.some((other) => other.id !== current.id && Math.abs(other.time - op.time!) <= SAME_TIME)) {
          throw new ApplyError(`shot "${shot.id}" already has a camera key at ${op.time} s`, 'time');
        }
        next.time = op.time;
      }
      if (op.x !== undefined) next.position.x = op.x;
      if (op.y !== undefined) next.position.y = op.y;
      if (op.z !== undefined) next.position.z = op.z;
      if (op.focalLengthMm !== undefined) next.focalLength = op.focalLengthMm;
      if (op.lookAt !== undefined) {
        // Aimed from where the key now is, through its lens, at where the subject is at the key's time.
        Object.assign(next, lookAtAngles(motion, scene, shot, next, op.lookAt));
      } else {
        if (op.panDeg !== undefined) next.pan = toRad(op.panDeg);
        if (op.tiltDeg !== undefined) next.tilt = toRad(op.tiltDeg);
      }
      if (op.rollDeg !== undefined) next.roll = toRad(op.rollDeg);
      if (op.holdS !== undefined) next.hold = op.holdS;
      if (op.easeIn !== undefined) next.easeIn = op.easeIn;
      if (op.easeOut !== undefined) next.easeOut = op.easeOut;
      setCameraMarks(
        shot,
        marks.map((mark) => (mark.id === current.id ? next : mark)),
      );
      return;
    }
    case 'remove_camera_mark': {
      const { shot } = findShot(doc, op.shotId);
      if (!shot.camera.marks.some((mark) => mark.id === op.markId)) {
        throw new ApplyError(`shot "${shot.id}" has no camera key "${op.markId}"`, 'markId');
      }
      setCameraMarks(
        shot,
        shot.camera.marks.filter((mark) => mark.id !== op.markId),
      );
      return;
    }
    case 'set_camera_marks': {
      const { scene, shot } = findShot(doc, op.shotId);
      const times = op.marks.map((mark) => mark.time);
      checkMarkTimes(times, shot, 'marks');
      if (new Set(times).size !== times.length) throw new ApplyError('two camera keys share a time', 'marks');
      // A key with no lens keeps the lens of the key before it.
      let focal = focalLengthAt(shot, 0);
      const marks = [...op.marks]
        .sort((a, b) => a.time - b.time)
        .map((input) => {
          const mark = toCameraMark(motion, scene, shot, input, focal);
          focal = mark.focalLength;
          return mark;
        });
      setCameraMarks(shot, withListedTravels(shot.camera.marks, marks));
      return;
    }
    case 'set_camera_options': {
      const { scene, shot } = findShot(doc, op.shotId);
      if (op.sensor !== undefined) shot.camera.sensorId = op.sensor;
      if (op.rigIntensity !== undefined) shot.camera.rigIntensity = op.rigIntensity;
      const was = shot.camera.path ?? 'stops';
      if (op.path === 'flow') shot.camera.path = 'flow';
      else if (op.path === 'stops') delete shot.camera.path;
      // How it went on the other path is not how it goes on this one.
      if (op.path !== undefined && op.path !== was) shot.camera.marks = shot.camera.marks.map(withoutTravel);
      if (op.mountEntityId !== undefined && op.mountEntityId !== null) {
        subjectInScene(scene, op.mountEntityId, 'mountEntityId');
      }
      const rig = op.rig ?? shot.camera.rig;
      const mountId = op.mountEntityId === null ? undefined : (op.mountEntityId ?? shot.camera.mountEntityId);
      if (rig === 'carMount' && mountId === undefined) {
        throw new ApplyError('the carMount rig needs mountEntityId (the vehicle)', 'rig');
      }
      if (rig !== 'carMount' && typeof op.mountEntityId === 'string') {
        throw new ApplyError(`mountEntityId is for the carMount rig; this camera is on ${rig}. Send rig: "carMount" with it`, 'mountEntityId');
      }
      // The camera does not move when what it rides changes: its keys are rewritten for the new
      // arrangement. And only a camera on the carMount rig keeps a vehicle: on any other rig the
      // vehicle is forgotten, so it cannot come back unasked the next time the rig is changed.
      rehomeCamera(motion, scene, shot, () => {
        shot.camera.rig = rig;
        if (rig === 'carMount' && mountId !== undefined) shot.camera.mountEntityId = mountId;
        else delete shot.camera.mountEntityId;
      });
      return;
    }
    case 'set_camera_shakes': {
      const { shot } = findShot(doc, op.shotId);
      if (op.shakes === null) {
        delete shot.camera.shakes;
        return;
      }
      const past = op.shakes.findIndex((shake) => shake.atS > shot.duration + 1e-9);
      if (past >= 0) throw new ApplyError(`a shake at ${op.shakes[past]!.atS} s lies past the end of shot "${shot.id}" (${shot.duration} s)`, `shakes.${past}.atS`);
      // An empty list is kept: nothing shakes this camera, an explosion neither.
      shot.camera.shakes = op.shakes
        .map(({ atS, durationS, strength, feel = 'hit' }) => ({ time: atS, duration: durationS ?? SHAKE_LASTS_S[feel], strength: strength ?? 0.5, feel }))
        .sort((a, b) => a.time - b.time);
      return;
    }
    case 'set_focus': {
      const { scene, shot } = findShot(doc, op.shotId);
      const past = op.pulls.findIndex((pull) => pull.atS > shot.duration + 1e-9);
      if (past >= 0) throw new ApplyError(`a focus pull at ${op.pulls[past]!.atS} s lies past the end of shot "${shot.id}" (${shot.duration} s)`, `pulls.${past}.atS`);
      op.pulls.forEach((pull, index) => subjectInScene(scene, pull.on, `pulls.${index}.on`));
      const inOrder = [...op.pulls].sort((a, b) => a.atS - b.atS);
      setFocus(shot, inOrder.map(({ atS, on, overS }, index) => ({ time: atS, entityId: on, duration: index === 0 ? 0 : (overS ?? FOCUS_PULL_S) })));
      return;
    }
    case 'apply_camera_move': {
      const { scene, shot } = findShot(doc, op.shotId);
      const subject = subjectInScene(scene, op.subjectId, 'subjectId');
      const preset = CAMERA_MOVE_PRESETS.find((candidate) => candidate.id === op.presetId)!;
      // The move starts from where the camera is in the world, whatever it rides.
      // With a window it is the move's own seconds that run from 0, and the camera is wherever its
      // keys have it as the window starts (layout-camera-window.ts).
      const from = op.fromS ?? 0;
      const to = op.toS ?? shot.duration;
      const inWindow = op.fromS !== undefined || op.toS !== undefined;
      if (to > shot.duration + 1e-9) throw new ApplyError(`the move runs to ${to} s and shot "${shot.id}" lasts ${shot.duration} s`, 'toS');
      if (to - from < MOVE_MIN_S - 1e-9) throw new ApplyError(`a camera move takes at least ${MOVE_MIN_S} s; this one runs from ${from} s to ${to} s`, 'toS');
      const camera = motion.cameraAt(scene, shot, inWindow ? cameraMoveStart(shot, from) : from);
      const duration = to - from;
      const placed = subject.transform;
      const composedAt = (place: V3, t: number, focalLength: number, keyPan?: number) =>
        motion.lookAt(scene, shot, subject, { ...place, y: clampCameraHeight(scene, place.y) }, from + t, focalLength, keyPan);
      const specs = moveAtSubjectScale(subject, {
        subjectAt: (t) => {
          const evaluated = motion.entityAt(scene, shot, subject.id, from + Math.min(Math.max(t, 0), duration));
          return evaluated
            ? { x: evaluated.position.x, y: evaluated.position.y, z: evaluated.position.z, heading: evaluated.heading }
            : { x: placed.position.x, y: placed.position.y, z: placed.position.z, heading: placed.rotationY };
        },
        subjectHeight: entityHeight(subject.assetId, subject.transform.scale, subject.params),
        camera: {
          x: camera.position.x,
          y: camera.position.y,
          z: camera.position.z,
          pan: camera.pan,
          tilt: camera.tilt,
          focalLength: camera.focalLength,
        },
        duration,
        composedAt,
      }, (context) => preset.generate(context));
      // In a short window a whip pan's keys run a millisecond over: together they are brought into it.
      const squeezed = duration / Math.max(duration, ...specs.map((spec) => spec.time));
      // In the move's own seconds, as it was made.
      const keys = specs.map(
        (spec): CameraMark => ({
          id: '',
          time: Math.max(0, spec.time) * squeezed,
          hold: spec.hold,
          easeIn: spec.easeIn,
          easeOut: spec.easeOut,
          position: { ...spec.position },
          pan: spec.pan,
          tilt: spec.tilt,
          roll: spec.roll,
          focalLength: Math.min(LIMITS.focalMaxMm, Math.max(LIMITS.focalMinMm, spec.focalLength)),
        }),
      );
      if (preset.track) {
        // Under a lock nobody sees where a key looks. It looks where the lock does, so that taking the lock off leaves the
        // picture. Within 30 degrees of straight above somebody a lock goes by the pans of its keys (`composedAim`): a move
        // with a key there keeps its own, or the lock would turn another way round over their head.
        const aims = keys.map((key) => composedAt(key.position, key.time, key.focalLength, key.pan));
        const over = aims.some(({ tilt }) => Math.abs(tilt) > Math.PI / 3);
        for (const [i, { pan, tilt }] of aims.entries()) {
          const key = keys[i]!;
          if (!over) key.pan = pan;
          // As far down as the lock looks, along the pan the key has.
          key.tilt = Math.atan2(Math.sin(tilt), Math.cos(tilt) * Math.max(0, Math.cos(pan - key.pan)));
        }
      }
      // The engine's moves are written in the world. Each key is kept under the camera's ceiling
      // and, for a camera that rides a vehicle, stored as its offset from the vehicle at that time.
      const moved = keys.map((key) => storeWorldKey(motion, scene, shot, { ...key, time: from + key.time }));
      if (!inWindow) setCameraMarks(shot, moved);
      else {
        const jumped = layoutCameraJumps(shot).map((jump) => jump.t);
        setCameraMarks(shot, cameraMoveInWindow(shot, from, to, moved, { min: LIMITS.focalMinMm, max: LIMITS.focalMaxMm }));
        // A lock is the whole shot's: a move in a window aims by its own keys, and leaves it as it is.
        const next = shot.camera.marks.find((mark) => mark.time > to + SAME_TIME);
        // Whatever jumps from the window's start to its next key is this move's, also where another jump was before.
        const own = (jump: LayoutCameraJump): boolean => jump.t >= from - SAME_TIME && jump.from < (next?.time ?? Infinity) - SAME_TIME;
        const jumps = layoutCameraJumpWords(layoutCameraJumps(shot).filter((jump) => own(jump) || !jumped.some((t) => Math.abs(t - jump.t) <= SAME_TIME)), 2);
        return `${describeLayoutOp(op)}; before it the camera plays as it did, and after it ${next ? `goes on to its key at ${Number(next.time.toFixed(2))}s` : 'stays where the move ends'}${jumps ? `. But ${jumps}: ${LAYOUT_CAMERA_JUMP_WAY_OUT}` : ''}`;
      }
      // A move that follows its subject also locks the aim on it, as the preset says.
      lockAim(shot.camera, preset.track ? subject.id : undefined);
      return;
    }
    case 'aim_lock': {
      const { scene, shot } = findShot(doc, op.shotId);
      const { trackEntityId, trackComposes } = shot.camera;
      lockAim(shot.camera, op.subjectId === null ? undefined : subjectInScene(scene, op.subjectId, 'subjectId').id);
      // The same lock again is another one where the first was stored without composing.
      if (trackEntityId === undefined || trackEntityId !== op.subjectId || trackComposes) return;
      return `${describeLayoutOp(op)}, framed better than by the older lock it had: the picture changes`;
    }
    case 'frame_subject': {
      const { scene, shot } = findShot(doc, op.shotId);
      const at = op.atS ?? 0;
      checkMarkTimes([at], shot, 'atS');
      const pose = frameSubjectsPose(scene, shot, op, (t) => ({
        entities: op.subjectIds.flatMap((subjectId) => motion.stateAt(scene, shot, subjectId, t) ?? []),
        // Asked for only by a framing of two or more, to stay on the camera's side of their line.
        get camera() {
          return motion.cameraAt(scene, shot, t);
        },
      }));
      // A camera move may have locked the aim on a subject, and a locked aim overrides every
      // key's pan and tilt. Left on somebody else, this framing would move the camera and go on
      // looking at them. On the one subject framed it aims as the framing does, in every size,
      // and keeps the camera turning with someone who walks. A view from straight above would
      // tilt after them and be one no more. So the lock stays on whoever is framed alone, but
      // for that one angle (the operation's line in the catalogue says so).
      const locked = shot.camera.trackEntityId;
      const follows = op.subjectIds.length === 1 && op.subjectIds[0] === locked && op.angle !== 'top_down';
      lockAim(shot.camera, follows ? locked : undefined);
      // The pose is where the camera stands in the world at `at`, so on a vehicle it is written as
      // an offset from where the vehicle is then. A framing that replaces the keys is one key at
      // the start that holds that offset: written from the vehicle's place at 0 s, it would be out
      // by as far as the vehicle travels before `at`.
      const stored = storeWorldKey(motion, scene, shot, {
        id: '',
        time: at,
        hold: 0,
        easeIn: 0.3,
        easeOut: 0.3,
        position: pose.position,
        pan: pose.pan,
        tilt: pose.tilt,
        roll: 0,
        focalLength: pose.focal,
      });
      const mark = op.mode === 'add_mark' ? stored : { ...stored, time: 0 };
      if (op.mode === 'add_mark') placeCameraMark(shot, mark);
      else setCameraMarks(shot, [mark]);
      return;
    }
    case 'set_presence': {
      const { entity } = findEntity(doc, op.entityId);
      if (isKit(entity)) throw new ApplyError('the environment kit is the set: it is there for the whole shot', 'entityId');
      if (op.spans.length === 0) {
        delete entity.presence;
        return;
      }
      const spans = op.spans.map((span): LayoutPresenceSpan => ({
        from: span.fromS ?? 0,
        ...(span.toS !== undefined ? { to: span.toS } : {}),
        fadeIn: span.fadeInS ?? 0,
        fadeOut: span.fadeOutS ?? 0,
      }));
      const fault = presenceFault(spans);
      if (fault) throw new ApplyError(fault.message, `spans.${fault.index}`);
      entity.presence = spans;
      return;
    }
    case 'set_effect':
      return setEffect(doc, op);
    case 'set_film': {
      if (!doc.films?.some((film) => film.id === op.filmId)) requireFreeId(doc, op.filmId, 'filmId');
      const applied = applyLayoutFilm(doc, op);
      if ('refused' in applied) throw new ApplyError(applied.refused, applied.path);
      return applied.said;
    }
  }
}

/* ------------------------------------------ the batch ------------------------------------------ */

const hasOwn = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

const clip = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

/** A refusal as it is sent back: never longer than this, whatever the caller's own text was. */
function bounded(error: LayoutOpError): LayoutOpError {
  return {
    ...error,
    ...(error.op !== undefined ? { op: clip(error.op, 64) } : {}),
    ...(error.path !== undefined ? { path: clip(error.path, LIMITS.issuePathLength) } : {}),
    message: clip(error.message, LIMITS.issueMessageLength),
  };
}

/**
 * Which operation each list of marks was last written by. Every writer of a track or of a
 * camera's keys leaves a new list, so a list not seen after the operation before is this one's.
 */
class WrittenBy {
  private readonly lists = new Map<readonly unknown[], number>();

  constructor(doc: LayoutDoc) {
    this.note(doc, -1);
  }

  note(doc: LayoutDoc, index: number): void {
    for (const scene of doc.scenes) {
      for (const take of scene.blocking) {
        for (const track of take.tracks) if (!this.lists.has(track.marks)) this.lists.set(track.marks, index);
      }
      for (const shot of scene.shots) {
        if (!this.lists.has(shot.camera.marks)) this.lists.set(shot.camera.marks, index);
      }
    }
  }

  of(list: readonly unknown[] | undefined): number {
    return (list && this.lists.get(list)) ?? -1;
  }
}

const TRACK_PATH = /^scenes\[(\d+)\]\.blocking\[(\d+)\]\.tracks\[(\d+)\]/;
const SHOT_PATH = /^scenes\[(\d+)\]\.shots\[(\d+)\]/;
const EFFECT_PATH = /^scenes\[(\d+)\]\.effects\[(\d+)\]/;
const ENTITY_PATH = /^scenes\[(\d+)\]\.entities\[(\d+)\]/;
const FILM_PATH = /^films\[(\d+)\]/;

/** The ids an operation names, by any of its fields. */
function idsNamedBy(op: LayoutOp): Set<string> {
  const named = new Set<string>();
  for (const value of Object.values(op as Record<string, unknown>)) {
    if (typeof value === 'string') named.add(value);
    else if (Array.isArray(value)) for (const item of value) if (typeof item === 'string') named.add(item);
  }
  return named;
}

/**
 * The operation to name for a problem in the finished document: the last one that wrote the list
 * of marks the problem is in, else the last one that named the shot or the entity it is about.
 * -1 where the batch did not touch that part of the document at all.
 */
function culprit(issue: LayoutDocIssue, doc: LayoutDoc, ops: LayoutOp[], written: WrittenBy): number {
  const lastNaming = (id: string | undefined): number => {
    if (id === undefined) return -1;
    for (let index = ops.length - 1; index >= 0; index--) if (idsNamedBy(ops[index]!).has(id)) return index;
    return -1;
  };
  const track = TRACK_PATH.exec(issue.path);
  if (track) {
    const found = doc.scenes[Number(track[1])]?.blocking[Number(track[2])]?.tracks[Number(track[3])];
    // A layer is not in the list of marks, so who wrote the marks says nothing of it.
    const index = issue.path.includes('.layers') ? -1 : written.of(found?.marks);
    return index >= 0 ? index : lastNaming(found?.entityId);
  }
  const shot = SHOT_PATH.exec(issue.path);
  if (shot) {
    const found = doc.scenes[Number(shot[1])]?.shots[Number(shot[2])];
    const index = issue.path.includes('.camera.marks') ? written.of(found?.camera.marks) : -1;
    return index >= 0 ? index : lastNaming(found?.id);
  }
  const effect = EFFECT_PATH.exec(issue.path);
  if (effect) return lastNaming(doc.scenes[Number(effect[1])]?.effects?.[Number(effect[2])]?.id);
  const entity = ENTITY_PATH.exec(issue.path);
  if (entity) return lastNaming(doc.scenes[Number(entity[1])]?.entities[Number(entity[2])]?.id);
  const film = FILM_PATH.exec(issue.path);
  if (film) return lastNaming(doc.films?.[Number(film[1])]?.id);
  return -1;
}

/**
 * Parse every operation, apply them in order to a copy, check the result. All or nothing.
 *
 * A refusal says which operation it is about (`index`, `op`) and is short, whoever wrote the
 * batch: at most `LAYOUT_LIMITS.issues` of them, none repeating more of its caller's text than a
 * path and a message hold.
 */
export function applyLayoutOps(doc: LayoutDoc, rawOps: unknown, options: LayoutApplyOptions = {}): LayoutApplyResult {
  if (!Array.isArray(rawOps)) return { ok: false, errors: [{ index: -1, message: 'ops must be an array' }] };
  if (rawOps.length > LIMITS.opsPerBatch) {
    return { ok: false, errors: [{ index: -1, message: `at most ${LIMITS.opsPerBatch} operations per batch` }] };
  }
  const errors: LayoutOpError[] = [];
  const ops: LayoutOp[] = [];
  rawOps.forEach((raw, index) => {
    if (errors.length >= LIMITS.issues) return;
    const name = typeof raw === 'object' && raw !== null ? (raw as { op?: unknown }).op : undefined;
    const schema = typeof name === 'string' && hasOwn(LAYOUT_OPS, name) ? LAYOUT_OPS[name as LayoutOpName] : undefined;
    if (!schema) {
      errors.push(
        bounded({
          index,
          ...(typeof name === 'string' ? { op: name } : {}),
          message: `unknown operation (one of: ${LAYOUT_OP_NAMES.join(', ')})`,
        }),
      );
      return;
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        if (errors.length >= LIMITS.issues) break;
        errors.push(bounded({ index, op: name as string, path: issue.path.join('.'), message: issue.message }));
      }
      return;
    }
    ops.push(parsed.data as LayoutOp);
  });
  if (errors.length > 0) return { ok: false, errors };

  const next = cloneLayoutData(doc);
  // A layout stored before riders went with their vehicles can hold one left behind. Every
  // operation reads a subject's place as stored, so it is put right before the first of them.
  for (const scene of next.scenes) settleRiders(scene);
  const motion = new BatchMotion();
  const ties = new BlowTies();
  const written = new WrittenBy(next);
  const said: (string | undefined)[] = [];
  let fights = 0;
  /** Who has a fight told beat by beat in this batch already, and in which operation. */
  const told = new Map<string, number>();
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index]!;
    if (op.op === 'perform_fight') {
      const fighters = new Set(op.beats.flatMap((beat) => [beat.by, beat.on]));
      const again = [...fighters].find((id) => told.has(id));
      if (again !== undefined) {
        const message = `"${again}" fights in operation ${told.get(again)! + 1} already, and this would replace all of it: send every beat of the people who meet in one perform_fight`;
        return { ok: false, errors: [bounded({ index, op: op.op, path: 'beats', message })] };
      }
      for (const id of fighters) told.set(id, index);
    }
    if (op.op === 'perform_fight' || ('kind' in op && op.kind === 'fight')) fights++;
    if (fights > LIMITS.fightsPerBatch) {
      return { ok: false, errors: [bounded({ index, op: op.op, message: `one batch sets at most ${LIMITS.fightsPerBatch} fights; send the others in another batch` })] };
    }
    if (!LEAVES_MOVEMENT_ALONE.has(op.op)) ties.before(next.scenes);
    try {
      said.push(applyOne(next, op, motion) ?? undefined);
    } catch (error) {
      if (error instanceof ApplyError || error instanceof LayoutFramingError) {
        const more = error instanceof ApplyError ? error.more : [];
        return {
          ok: false,
          errors: [{ path: error.path, message: error.message }, ...more]
            .slice(0, LIMITS.issues)
            .map(({ path, message }) => bounded({ index, op: op.op, ...(path ? { path } : {}), message })),
        };
      }
      if (error instanceof LayoutMarkIdsSpentError) {
        return { ok: false, errors: [bounded({ index, op: op.op, message: error.message })] };
      }
      // Not a refusal: a bug, here or in the engine. Its text may hold anything, so the caller of
      // the batch is not shown it; whoever runs this can ask to be.
      options.onInternalError?.(error, index);
      return {
        ok: false,
        errors: [{ index, op: op.op, message: 'this operation could not be applied (an internal error)' }],
      };
    }
    if (!LEAVES_MOVEMENT_ALONE.has(op.op)) {
      motion.forget();
      // A vehicle that was moved, or given marks that start elsewhere, carries its riders: their
      // stored places follow, so the next operation moves, marks or seats them from where they sit.
      for (const scene of next.scenes) settleRiders(scene);
      ties.after(index);
    }
    written.note(next, index);
  }
  // The effects that are on a blow go where it ends now, or with it.
  const followed = ties.settle(next.scenes);
  const issues = validateLayoutDoc(next);
  if (issues.length > 0) {
    return {
      ok: false,
      errors: issues.map((issue) => {
        const index = culprit(issue, next, ops, written);
        return bounded({
          index,
          ...(index >= 0 ? { op: ops[index]!.op } : {}),
          path: issue.path,
          message: issue.message,
          inDocument: true,
        });
      }),
    };
  }
  const progress = ops.map((op, index) => [said[index] ?? describeLayoutOp(op), ...followed.filter((one) => one.index === index).map(({ words }) => words)].join('; '));
  return { ok: true, doc: next, progress, ...(followed.length > 0 ? { followed } : {}) };
}

/** A plain progress line built from the operation itself (plan decision 5): "Placed June", "Keyed the camera at 3s". */
export function describeLayoutOp(op: LayoutOp): string {
  switch (op.op) {
    case 'create_scene':
      return `Created scene ${op.name ?? op.sceneId}`;
    case 'reset_scene':
      return `Cleared scene ${op.sceneId}`;
    case 'set_environment':
      return `Set the stage${op.kit ? ` (${op.kit})` : ''}${op.lighting ? `, ${op.lighting} light` : ''}`;
    case 'add_entity':
      return `Placed ${op.label ?? op.entityId}`;
    case 'build_object':
      return `Built ${op.label ?? op.entityId}`;
    case 'add_crowd':
      return `${op.label ?? op.entityId}: ${op.count ? `a crowd of ${op.count}` : 'changed the crowd'}`;
    case 'move_entity':
      return `Moved ${op.entityId}`;
    case 'set_label':
      return op.label ? `Named ${op.entityId} "${op.label}"` : `Cleared ${op.entityId}'s label`;
    case 'remove_entity':
      return `Removed ${op.entityId}`;
    case 'attach_entity':
      return op.parentId ? `${op.entityId} rides ${op.parentId}` : `${op.entityId} rides nothing`;
    case 'add_mark':
      return `Marked ${op.entityId} at ${op.mark.time}s${op.mark.gait ? ` (${op.mark.gait})` : ''}`;
    case 'update_mark':
      return op.time !== undefined ? `Moved ${op.entityId}'s mark to ${op.time}s` : `Changed a mark of ${op.entityId}`;
    case 'remove_mark':
      return `Removed a mark of ${op.entityId}`;
    case 'set_marks':
      return `Blocked ${op.entityId} (${op.marks.length} marks)`;
    case 'shift_marks':
      return `Moved ${op.entityId}'s timing ${op.byS > 0 ? 'later' : 'earlier'} by ${Math.abs(op.byS)}s`;
    case 'apply_motion_preset':
      return `${op.entityIds.join(', ')}: ${op.presetId}`;
    case 'apply_action_preset':
      return `${op.entityId}: ${op.presetId}`;
    case 'perform_face':
      return op.beats.length === 0 ? `Cleared ${op.entityId}'s face` : `${op.entityId} acts with their face (${op.beats.length} ${op.beats.length === 1 ? 'expression' : 'expressions'})`;
    case 'give_face':
      return `Gave ${op.entityId} a face that moves`;
    case 'stage_routine':
      return `Staged a ${op.kind.replace('_', ' ')} with ${op.performers}`;
    case 'choreograph_entities':
      return `Choreographed a ${op.kind} for ${op.entityIds.join(', ')}`;
    case 'perform_fight':
      return `${[...new Set(op.beats.flatMap((beat) => [beat.by, beat.on]))].join(' and ')} fight (${op.beats.length} ${op.beats.length === 1 ? 'beat' : 'beats'})`;
    case 'create_shot':
      return `New shot ${op.name ?? op.shotId}`;
    case 'update_shot': {
      const changes = [op.durationS && `${op.durationS}s`, op.aspect, op.fps && `${op.fps}fps`].filter(Boolean);
      return `Shot ${op.shotId}: ${changes.join(', ') || 'updated'}`;
    }
    case 'delete_shot':
      return `Deleted shot ${op.shotId}`;
    case 'set_light': {
      const parts = [op.from || op.elevationDeg !== undefined ? 'where it comes from' : '', op.color ? 'its colour' : '', op.lamps || op.removeLamps ? 'the lamps' : ''].filter(Boolean);
      return `Changed the light: ${parts.join(', ')}`;
    }
    case 'set_look':
      return op.entityId ? `Changed how ${op.entityId} looks` : 'Changed how the place looks';
    case 'set_cues': {
      const count = (op.cues?.length ?? 0) + (op.remove?.length ?? 0);
      return `Changed what is heard (${count} ${count === 1 ? 'cue' : 'cues'})`;
    }
    case 'set_camera':
      return 'Set the camera';
    case 'add_camera_mark':
      return `Keyed the camera at ${op.mark.time}s`;
    case 'update_camera_mark':
      return op.time !== undefined ? `Moved a camera key to ${op.time}s` : 'Changed a camera key';
    case 'remove_camera_mark':
      return 'Removed a camera key';
    case 'set_camera_marks':
      return `Keyed the camera (${op.marks.length} keys)`;
    case 'set_camera_options':
      return `Camera: ${[op.rig, op.sensor].filter(Boolean).join(', ') || 'options'}`;
    case 'set_camera_shakes':
      if (op.shakes === null) return 'Took away the shakes of the camera itself';
      return op.shakes.length ? `Shook the camera at ${op.shakes.map((shake) => `${shake.atS}s`).join(', ')}` : 'Stopped the camera shaking, by effects too';
    case 'set_focus':
      return op.pulls.length ? `Focus: ${[...op.pulls].sort((a, b) => a.atS - b.atS).map((pull) => `${pull.on} at ${pull.atS}s`).join(', ')}` : 'Focus not said';
    case 'apply_camera_move':
      return `Camera move: ${op.presetId} on ${op.subjectId}${op.fromS !== undefined || op.toS !== undefined ? ` from ${op.fromS ?? 0}s${op.toS !== undefined ? ` to ${op.toS}s` : ''}` : ''}`;
    case 'aim_lock':
      return op.subjectId ? `Camera locked on ${op.subjectId}` : 'Camera aim lock off';
    case 'frame_subject': {
      const angle = op.angle ? `, ${op.angle.replace(/_/g, ' ')}` : '';
      return `Framed ${op.subjectIds.join(' and ')} (${op.size ?? 'MS'}${angle})`;
    }
    case 'set_presence':
      return op.spans.length > 0 ? `Set when ${op.entityId} is there` : `${op.entityId} is there for the whole shot`;
    case 'set_effect':
      return `Set the effect ${op.effectId}`;
    case 'set_film':
      return op.cuts.length ? `Cut the film ${op.name ?? op.filmId} (${op.cuts.length} cuts)` : `Removed the film ${op.filmId}`;
  }
}
