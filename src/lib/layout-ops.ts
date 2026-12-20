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
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import {
  buildRoutine,
  choreoEndings,
  choreoStyles,
  type ChoreoEntitySpec,
} from '@/vendor/blockout/engine/choreography';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { choreographMotion, generateSequence } from '@/vendor/blockout/engine/sequences';
import type { ActorMark, CameraMark, Entity, GaitId, V3 } from '@/vendor/blockout/engine/types';

import { LayoutFramingError, aimAngles, focalLengthAt, frameSubjectsPose } from './layout-camera-framing';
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
  type LayoutBlockingTake as BlockingTake,
  type LayoutDoc,
  type LayoutScene as Scene,
  type LayoutShot as Shot,
} from './layout-doc-limits';
import { layoutLegSpeed, validateLayoutDoc } from './layout-doc-validator';
import {
  LAYOUT_OPS,
  LAYOUT_OP_NAMES,
  type LayoutActorMarkInput,
  type LayoutCameraMarkInput,
  type LayoutOp,
  type LayoutOpName,
} from './layout-op-schemas';

export interface LayoutOpError {
  /** Index of the operation in the batch, or -1 for the batch as a whole or the document it leaves. */
  index: number;
  op?: string;
  /** The field of the operation at fault, or the place in the document. */
  path?: string;
  message: string;
}

export type LayoutApplyResult =
  { ok: true; doc: LayoutDoc; progress: string[] } | { ok: false; errors: LayoutOpError[] };

class ApplyError extends Error {
  constructor(
    message: string,
    readonly path?: string,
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
  }
  return ids;
}

function requireFreeId(doc: LayoutDoc, value: string, path: string): void {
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

function findEntity(doc: LayoutDoc, entityId: string, path = 'entityId'): { scene: Scene; entity: Entity } {
  for (const scene of doc.scenes) {
    const entity = scene.entities.find((candidate) => candidate.id === entityId);
    if (entity) return { scene, entity };
  }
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

const isPerson = (entity: Entity): boolean => entity.assetId.startsWith('person.');

/* ------------------------------------------- marks ------------------------------------------- */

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
 * Write an entity's marks: sorted, started at 0 s, the new ones named. An empty list leaves the
 * track in place with no marks, so the numbers it has given out are not given out again; the
 * engine plays an entity with an empty track as it plays one with none, standing where it was put.
 */
function setTrack(take: BlockingTake, entity: Entity, marks: ActorMark[]): void {
  const track = take.tracks.find((candidate) => candidate.entityId === entity.id);
  if (marks.length === 0 && !track) return;
  const started = withStartMark(entity, marks);
  if (started.length > LIMITS.marksPerTrack) {
    throw new ApplyError(
      `"${entity.id}" would have ${started.length} marks; a track holds at most ${LIMITS.marksPerTrack}`,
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

function toActorMark(input: LayoutActorMarkInput): ActorMark {
  const mark = unnamed({
    time: input.time,
    hold: input.holdS ?? 0,
    easeIn: input.easeIn ?? 0.25,
    easeOut: input.easeOut ?? 0.25,
    position: { x: input.x, y: input.y ?? 0, z: input.z },
    gait: input.gait,
  });
  if (input.faceHeadingDeg !== undefined) mark.arriveHeading = toRad(input.faceHeadingDeg);
  if (input.via && input.via.length > 0) mark.via = input.via.map((p) => ({ x: p.x, y: p.y ?? 0, z: p.z }));
  return mark;
}

/** A mark a generator of the engine made, as a mark of the document. */
function fromGenerated(spec: {
  time: number;
  hold: number;
  easeIn: number;
  easeOut: number;
  position: V3;
  gait: GaitId;
  arriveHeading?: number;
  joints?: Record<string, number>;
}): ActorMark {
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
    if (previous && layoutLegSpeed(entity.assetId, previous, mark).tooFast) continue;
    kept.push(mark);
  }
  return kept;
}

/** Where a camera aims to look at an entity at time t: 0.8 of the way up it, as upstream aims. */
function aimPointOf(scene: Scene, shot: Shot, entityId: string, t: number): V3 {
  const entity = entityInScene(scene, entityId, 'lookAt.entityId');
  const state = new ShotEvaluator(scene, shot).evaluate(t);
  const position =
    state.entities.find((candidate) => candidate.entityId === entityId)?.position ?? entity.transform.position;
  const height = entityHeight(entity.assetId, entity.transform.scale, entity.params);
  return { x: position.x, y: position.y + height * 0.8, z: position.z };
}

type LookAt = NonNullable<LayoutCameraMarkInput['lookAt']>;

function lookAtAngles(scene: Scene, shot: Shot, from: V3, lookAt: LookAt, t: number): { pan: number; tilt: number } {
  return aimAngles(from, 'entityId' in lookAt ? aimPointOf(scene, shot, lookAt.entityId, t) : lookAt);
}

function toCameraMark(scene: Scene, shot: Shot, input: LayoutCameraMarkInput, fallbackFocal: number): CameraMark {
  const position = { x: input.x, y: input.y, z: input.z };
  const aim = input.lookAt
    ? lookAtAngles(scene, shot, position, input.lookAt, input.time)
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
    focalLength: input.focalLengthMm ?? fallbackFocal,
  };
}

function setCameraMarks(shot: Shot, marks: CameraMark[]): void {
  if (marks.length > LIMITS.cameraMarksPerShot) {
    throw new ApplyError(`a shot holds at most ${LIMITS.cameraMarksPerShot} camera keys`);
  }
  nameCameraMarks(shot.id, shot.camera, marks);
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

function materializeRoutine(
  doc: LayoutDoc,
  scene: Scene,
  take: BlockingTake,
  specs: ChoreoEntitySpec[],
  idPrefix: string,
  labels: string[] | undefined,
  shot: Shot,
): void {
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
    setTrack(take, entity, fitRoutine(entity, spec.marks.map(fromGenerated), shot));
  });
}

function checkRoutineOptions(
  kind: 'dance' | 'fight' | 'chase',
  style: string | undefined,
  ending: string | undefined,
): void {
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

function applyOne(doc: LayoutDoc, op: LayoutOp): void {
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
      doc.scenes.push(newLayoutScene(op.sceneId, number, op.shotId, op.name));
      return;
    }
    case 'reset_scene': {
      const scene = findScene(doc, op.sceneId);
      scene.entities = [];
      for (const take of scene.blocking) take.tracks = [];
      scene.environment = defaultLayoutEnvironment();
      for (const shot of scene.shots) {
        shot.camera.marks = [];
        delete shot.camera.trackEntityId;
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
          });
        }
      }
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
      addEntityToScene(scene, entity);
      return;
    }
    case 'move_entity': {
      const { scene, entity } = findEntity(doc, op.entityId);
      if (isKit(entity)) throw new ApplyError('the environment kit is not moved', 'entityId');
      const from = entity.transform.position;
      const to = { x: op.x ?? from.x, y: op.y ?? from.y, z: op.z ?? from.z };
      const by = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
      entity.transform.position = to;
      if (op.headingDeg !== undefined) entity.transform.rotationY = toRad(op.headingDeg);
      if (op.scale !== undefined) entity.transform.scale = op.scale;
      // Its marks move with it, so "move Kofi a metre left" moves his whole walk.
      if (by.x !== 0 || by.y !== 0 || by.z !== 0) {
        const shifted = (p: V3): V3 => ({ x: p.x + by.x, y: Math.max(0, p.y + by.y), z: p.z + by.z });
        for (const take of scene.blocking) {
          const track = take.tracks.find((candidate) => candidate.entityId === entity.id);
          for (const mark of track?.marks ?? []) {
            mark.position = shifted(mark.position);
            if (mark.via) mark.via = mark.via.map(shifted);
          }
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
      const { scene, entity } = findEntity(doc, op.entityId);
      scene.entities = scene.entities.filter((existing) => existing.id !== entity.id);
      for (const take of scene.blocking) take.tracks = take.tracks.filter((track) => track.entityId !== entity.id);
      for (const rider of scene.entities) {
        if (rider.attachedTo === entity.id) {
          delete rider.attachedTo;
          delete rider.attachedLocal;
        }
      }
      for (const shot of scene.shots) {
        if (shot.camera.trackEntityId === entity.id) delete shot.camera.trackEntityId;
        if (shot.camera.mountEntityId === entity.id) {
          delete shot.camera.mountEntityId;
          if (shot.camera.rig === 'carMount') shot.camera.rig = 'sticks';
        }
      }
      return;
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
      const child = entity.transform.position;
      const base = parent.transform.position;
      const heading = parent.transform.rotationY;
      const dx = child.x - base.x;
      const dz = child.z - base.z;
      entity.attachedTo = parent.id;
      entity.attachedLocal = {
        x: dx * Math.cos(heading) - dz * Math.sin(heading),
        y: child.y - base.y,
        z: dx * Math.sin(heading) + dz * Math.cos(heading),
        rotY: entity.transform.rotationY - heading,
      };
      return;
    }
    case 'add_mark': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      checkMarkTimes([op.mark.time], shot, 'mark.time');
      const existing = take.tracks.find((track) => track.entityId === entity.id)?.marks ?? [];
      // A mark at a time that already has one takes its place, and its id.
      const replaced = existing.find((mark) => Math.abs(mark.time - op.mark.time) <= SAME_TIME);
      const mark = toActorMark(op.mark);
      setTrack(take, entity, [
        ...existing.filter((other) => other !== replaced),
        replaced ? { ...mark, id: replaced.id } : mark,
      ]);
      return;
    }
    case 'update_mark': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      const marks = take.tracks.find((track) => track.entityId === entity.id)?.marks ?? [];
      const current = marks.find((mark) => mark.id === op.markId);
      if (!current) throw new ApplyError(`"${entity.id}" has no mark "${op.markId}"`, 'markId');
      const next: ActorMark = { ...current, position: { ...current.position } };
      if (op.time !== undefined) {
        checkMarkTimes([op.time], shot, 'time');
        if (marks.some((other) => other !== current && Math.abs(other.time - op.time!) <= SAME_TIME)) {
          throw new ApplyError(`"${entity.id}" already has a mark at ${op.time} s`, 'time');
        }
        next.time = op.time;
      }
      if (op.x !== undefined) next.position.x = op.x;
      if (op.y !== undefined) next.position.y = op.y;
      if (op.z !== undefined) next.position.z = op.z;
      if (op.gait !== undefined) next.gait = op.gait;
      if (op.holdS !== undefined) next.hold = op.holdS;
      if (op.easeIn !== undefined) next.easeIn = op.easeIn;
      if (op.easeOut !== undefined) next.easeOut = op.easeOut;
      if (op.faceHeadingDeg === null) delete next.arriveHeading;
      else if (op.faceHeadingDeg !== undefined) next.arriveHeading = toRad(op.faceHeadingDeg);
      if (op.via === null || op.via?.length === 0) delete next.via;
      else if (op.via !== undefined) next.via = op.via.map((p) => ({ x: p.x, y: p.y ?? 0, z: p.z }));
      setTrack(
        take,
        entity,
        marks.map((mark) => (mark === current ? next : mark)),
      );
      return;
    }
    case 'remove_mark': {
      const { scene, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      const marks = take.tracks.find((track) => track.entityId === entity.id)?.marks ?? [];
      if (!marks.some((mark) => mark.id === op.markId)) {
        throw new ApplyError(`"${entity.id}" has no mark "${op.markId}"`, 'markId');
      }
      setTrack(
        take,
        entity,
        marks.filter((mark) => mark.id !== op.markId),
      );
      return;
    }
    case 'set_marks': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      const times = op.marks.map((mark) => mark.time);
      checkMarkTimes(times, shot, 'marks');
      if (new Set(times).size !== times.length) throw new ApplyError('two marks share a time', 'marks');
      setTrack(take, entity, op.marks.map(toActorMark));
      return;
    }
    case 'shift_marks': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      const entity = subjectInScene(scene, op.entityId);
      const marks = take.tracks.find((track) => track.entityId === entity.id)?.marks ?? [];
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
        const specs = choreographMotion(
          op.presetId,
          { ...entity.transform.position },
          entity.transform.rotationY,
          shot.duration,
          op.startS ?? 0,
        );
        if (!specs || specs.length === 0) {
          throw new ApplyError(`motion preset "${op.presetId}" produced no marks`, 'presetId');
        }
        setTrack(take, entity, withinShot(specs.map(fromGenerated), shot));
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
      setTrack(take, entity, withinShot(specs.map(fromGenerated), shot));
      return;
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
        const style = op.style ?? 'straight';
        if (style !== 'straight' && style !== 'weaving') {
          throw new ApplyError('car_chase style is "straight" or "weaving"', 'style');
        }
        specs = generateSequence({ type: 'carChase', count: op.performers, style, origin, duration: shot.duration });
      } else {
        checkRoutineOptions(op.kind, op.style, op.ending);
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
      materializeRoutine(doc, scene, take, specs, op.idPrefix, op.labels, shot);
      return;
    }
    case 'choreograph_entities': {
      const { scene, shot, take } = findShot(doc, op.shotId);
      checkRoutineOptions(op.kind, op.style, op.ending);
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
        entity.transform.rotationY = spec.rotationY;
        setTrack(take, entity, fitRoutine(entity, spec.marks.map(fromGenerated), shot));
      });
      return;
    }
    case 'create_shot': {
      const scene = findScene(doc, op.sceneId);
      if (scene.shots.length + 1 > LIMITS.shotsPerScene) {
        throw new ApplyError(`a scene holds at most ${LIMITS.shotsPerScene} shots`);
      }
      requireFreeId(doc, op.shotId, 'shotId');
      const letter = String.fromCharCode(65 + scene.shots.length);
      const shot = newLayoutShot(scene.id, op.shotId, op.name ?? `${scene.number}${letter}`, op.durationS ?? 8);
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
          camera.marks.filter((mark) => mark.time <= shot.duration).map((mark) => ({ ...mark, id: '' })),
        );
        shot.camera = camera;
        shot.aspect = source.aspect;
        shot.fps = source.fps;
      }
      scene.shots.push(shot);
      return;
    }
    case 'update_shot': {
      const { shot, take } = findShot(doc, op.shotId);
      if (op.durationS !== undefined) {
        const latest = Math.max(takeEnd(take), ...shot.camera.marks.map((mark) => mark.time));
        if (op.durationS + 1e-9 < latest) {
          throw new ApplyError(
            `marks run to ${latest} s; move or shift them before making the shot ${op.durationS} s long`,
            'durationS',
          );
        }
        shot.duration = op.durationS;
      }
      if (op.name !== undefined) shot.name = op.name;
      if (op.fps !== undefined) shot.fps = op.fps;
      if (op.aspect !== undefined) shot.aspect = op.aspect;
      if (op.notes !== undefined) shot.notes = op.notes;
      return;
    }
    case 'delete_shot': {
      const { scene, shot } = findShot(doc, op.shotId);
      if (scene.shots.length <= 1) throw new ApplyError('a scene keeps at least one shot', 'shotId');
      scene.shots = scene.shots.filter((existing) => existing.id !== shot.id);
      return;
    }
    case 'set_camera': {
      const { scene, shot } = findShot(doc, op.shotId);
      setCameraMarks(shot, [toCameraMark(scene, shot, { ...op.mark, time: 0 }, focalLengthAt(shot, 0))]);
      return;
    }
    case 'add_camera_mark': {
      const { scene, shot } = findShot(doc, op.shotId);
      checkMarkTimes([op.mark.time], shot, 'mark.time');
      placeCameraMark(shot, toCameraMark(scene, shot, op.mark, focalLengthAt(shot, op.mark.time)));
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
        if (marks.some((other) => other !== current && Math.abs(other.time - op.time!) <= SAME_TIME)) {
          throw new ApplyError(`shot "${shot.id}" already has a camera key at ${op.time} s`, 'time');
        }
        next.time = op.time;
      }
      if (op.x !== undefined) next.position.x = op.x;
      if (op.y !== undefined) next.position.y = op.y;
      if (op.z !== undefined) next.position.z = op.z;
      if (op.lookAt !== undefined) {
        // Aimed from where the key now is, at where the subject is at the key's time.
        Object.assign(next, lookAtAngles(scene, shot, next.position, op.lookAt, next.time));
      } else {
        if (op.panDeg !== undefined) next.pan = toRad(op.panDeg);
        if (op.tiltDeg !== undefined) next.tilt = toRad(op.tiltDeg);
      }
      if (op.rollDeg !== undefined) next.roll = toRad(op.rollDeg);
      if (op.focalLengthMm !== undefined) next.focalLength = op.focalLengthMm;
      if (op.holdS !== undefined) next.hold = op.holdS;
      if (op.easeIn !== undefined) next.easeIn = op.easeIn;
      if (op.easeOut !== undefined) next.easeOut = op.easeOut;
      setCameraMarks(
        shot,
        marks.map((mark) => (mark === current ? next : mark)),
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
          const mark = toCameraMark(scene, shot, input, focal);
          focal = mark.focalLength;
          return mark;
        });
      setCameraMarks(shot, marks);
      return;
    }
    case 'set_camera_options': {
      const { scene, shot } = findShot(doc, op.shotId);
      if (op.sensor !== undefined) shot.camera.sensorId = op.sensor;
      if (op.rig !== undefined) shot.camera.rig = op.rig;
      if (op.rigIntensity !== undefined) shot.camera.rigIntensity = op.rigIntensity;
      if (op.mountEntityId === null) delete shot.camera.mountEntityId;
      else if (op.mountEntityId !== undefined) {
        subjectInScene(scene, op.mountEntityId, 'mountEntityId');
        shot.camera.mountEntityId = op.mountEntityId;
      }
      if (shot.camera.rig === 'carMount' && !shot.camera.mountEntityId) {
        throw new ApplyError('the carMount rig needs mountEntityId (the vehicle)', 'rig');
      }
      return;
    }
    case 'apply_camera_move': {
      const { scene, shot } = findShot(doc, op.shotId);
      const subject = subjectInScene(scene, op.subjectId, 'subjectId');
      const preset = CAMERA_MOVE_PRESETS.find((candidate) => candidate.id === op.presetId)!;
      const evaluator = new ShotEvaluator(scene, shot);
      const camera = evaluator.evaluate(0).camera;
      const duration = shot.duration;
      const placed = subject.transform;
      const specs = preset.generate({
        subjectAt: (t) => {
          const state = evaluator.evaluate(Math.min(Math.max(t, 0), duration));
          const evaluated = state.entities.find((candidate) => candidate.entityId === subject.id);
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
      });
      setCameraMarks(
        shot,
        specs.map((spec) => ({
          id: '',
          time: Math.min(Math.max(0, spec.time), duration),
          hold: spec.hold,
          easeIn: spec.easeIn,
          easeOut: spec.easeOut,
          position: { ...spec.position },
          pan: spec.pan,
          tilt: spec.tilt,
          roll: spec.roll,
          focalLength: Math.min(LIMITS.focalMaxMm, Math.max(LIMITS.focalMinMm, spec.focalLength)),
        })),
      );
      // A move that follows its subject also locks the aim on it, as the preset says.
      if (preset.track) shot.camera.trackEntityId = subject.id;
      else delete shot.camera.trackEntityId;
      return;
    }
    case 'aim_lock': {
      const { scene, shot } = findShot(doc, op.shotId);
      if (op.subjectId === null) delete shot.camera.trackEntityId;
      else shot.camera.trackEntityId = subjectInScene(scene, op.subjectId, 'subjectId').id;
      return;
    }
    case 'frame_subject': {
      const { scene, shot } = findShot(doc, op.shotId);
      const at = op.atS ?? 0;
      checkMarkTimes([at], shot, 'atS');
      const pose = frameSubjectsPose(scene, shot, op);
      const mark: CameraMark = {
        id: '',
        time: op.mode === 'add_mark' ? at : 0,
        hold: 0,
        easeIn: 0.3,
        easeOut: 0.3,
        position: pose.position,
        pan: pose.pan,
        tilt: pose.tilt,
        roll: 0,
        focalLength: pose.focal,
      };
      if (op.mode === 'add_mark') placeCameraMark(shot, mark);
      else setCameraMarks(shot, [mark]);
      return;
    }
  }
}

/* ------------------------------------------ the batch ------------------------------------------ */

const hasOwn = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

/** Parse every operation, apply them in order to a copy, check the result. All or nothing. */
export function applyLayoutOps(doc: LayoutDoc, rawOps: unknown): LayoutApplyResult {
  if (!Array.isArray(rawOps)) return { ok: false, errors: [{ index: -1, message: 'ops must be an array' }] };
  if (rawOps.length > LIMITS.opsPerBatch) {
    return { ok: false, errors: [{ index: -1, message: `at most ${LIMITS.opsPerBatch} operations per batch` }] };
  }
  const errors: LayoutOpError[] = [];
  const ops: LayoutOp[] = [];
  rawOps.forEach((raw, index) => {
    const name = typeof raw === 'object' && raw !== null ? (raw as { op?: unknown }).op : undefined;
    const schema = typeof name === 'string' && hasOwn(LAYOUT_OPS, name) ? LAYOUT_OPS[name as LayoutOpName] : undefined;
    if (!schema) {
      errors.push({
        index,
        ...(typeof name === 'string' ? { op: name.slice(0, 64) } : {}),
        message: `unknown operation (one of: ${LAYOUT_OP_NAMES.join(', ')})`,
      });
      return;
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push({ index, op: name as string, path: issue.path.join('.'), message: issue.message });
      }
      return;
    }
    ops.push(parsed.data as LayoutOp);
  });
  if (errors.length > 0) return { ok: false, errors };

  const next = cloneLayoutData(doc);
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index]!;
    try {
      applyOne(next, op);
    } catch (error) {
      if (error instanceof ApplyError || error instanceof LayoutFramingError) {
        return {
          ok: false,
          errors: [{ index, op: op.op, ...(error.path ? { path: error.path } : {}), message: error.message }],
        };
      }
      if (error instanceof LayoutMarkIdsSpentError) {
        return { ok: false, errors: [{ index, op: op.op, message: error.message }] };
      }
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, errors: [{ index, op: op.op, message: `internal error: ${detail}` }] };
    }
  }
  const issues = validateLayoutDoc(next);
  if (issues.length > 0) {
    return { ok: false, errors: issues.map((issue) => ({ index: -1, path: issue.path, message: issue.message })) };
  }
  return { ok: true, doc: next, progress: ops.map(describeLayoutOp) };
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
    case 'move_entity':
      return `Moved ${op.entityId}`;
    case 'set_label':
      return op.label ? `Named ${op.entityId} "${op.label}"` : `Cleared ${op.entityId}'s label`;
    case 'remove_entity':
      return `Removed ${op.entityId}`;
    case 'attach_entity':
      return op.parentId ? `${op.entityId} rides ${op.parentId}` : `${op.entityId} rides nothing`;
    case 'add_mark':
      return `Marked ${op.entityId} at ${op.mark.time}s (${op.mark.gait})`;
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
    case 'stage_routine':
      return `Staged a ${op.kind.replace('_', ' ')} with ${op.performers}`;
    case 'choreograph_entities':
      return `Choreographed a ${op.kind} for ${op.entityIds.join(', ')}`;
    case 'create_shot':
      return `New shot ${op.name ?? op.shotId}`;
    case 'update_shot': {
      const changes = [op.durationS && `${op.durationS}s`, op.aspect, op.fps && `${op.fps}fps`].filter(Boolean);
      return `Shot ${op.shotId}: ${changes.join(', ') || 'updated'}`;
    }
    case 'delete_shot':
      return `Deleted shot ${op.shotId}`;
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
    case 'apply_camera_move':
      return `Camera move: ${op.presetId} on ${op.subjectId}`;
    case 'aim_lock':
      return op.subjectId ? `Camera locked on ${op.subjectId}` : 'Camera aim lock off';
    case 'frame_subject': {
      const angle = op.angle ? `, ${op.angle.replace(/_/g, ' ')}` : '';
      return `Framed ${op.subjectIds.join(' and ')} (${op.size ?? 'MS'}${angle})`;
    }
  }
}
