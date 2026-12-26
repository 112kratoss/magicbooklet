/**
 * The check a whole layout document must pass, wherever it came from.
 *
 * It accepts exactly the documents the operations (layout-ops.ts) can write, and nothing else:
 * every object's keys are named, every number is finite and in range, every list has a cap, every
 * id an entity, a mark or a camera points at exists, and nothing moves faster than its kind can.
 * It takes `unknown`, so it is the check for a document a browser sends to be saved as much as
 * for one the operations just produced; `applyLayoutOps` runs it on its own result, so a batch
 * that would leave a broken document is refused whole.
 *
 * Why not the engine's own `validateProject`: it checks a dozen things (the version, that lists
 * are lists, the desktop file paths). It does not look at a mark, a transform or an enum, so an
 * unknown rig throws inside the evaluator, `toString` as a sensor gives a camera of NaNs, and
 * `1e999` in JSON becomes an Infinity that passes. This check is written by hand, not as a schema,
 * because it also runs after every edit in the editor, on documents of several thousand marks.
 */

import { assetSpec, giantPace } from '@/vendor/blockout/engine/assets';
import { GAITS } from '@/vendor/blockout/engine/gaits';
import type { Entity } from '@/vendor/blockout/engine/types';

import { layoutTakeId } from './layout-doc';
import { FACE_EXPRESSION_IDS, FACE_HEAD_LIMITS, hasFace, isFaceChannel, isFaceHeadJoint } from './layout-face';
import { builtSize, isLayoutShape, LAYOUT_BUILT_ASSET_ID, LAYOUT_SOLID_SHAPES, layoutEntityBox, storedSize, type LayoutPart } from './layout-entity-size';
import { crowdFault, crowdsFault, LAYOUT_CROWD_ASSET_ID } from './layout-crowd';
import { isLayoutStage, LAYOUT_STAGES, stageFault } from './layout-stages';
import {
  LAYOUT_ACTOR_MARK_ID_PATTERN,
  LAYOUT_ASPECT_IDS,
  LAYOUT_ASSET_IDS,
  LAYOUT_CAMERA_MARK_ID_PATTERN,
  LAYOUT_COLOR_PATTERN,
  LAYOUT_FILM_TRANSITIONS,
  LAYOUT_SHAKE_FEELS,
  LAYOUT_FPS,
  LAYOUT_GAIT_IDS,
  LAYOUT_JOINT_KEYS,
  LAYOUT_KIT_IDS,
  LAYOUT_LIGHTING_IDS,
  LAYOUT_LIMITS as LIMITS,
  LAYOUT_RIG_IDS,
  LAYOUT_SENSOR_IDS,
  isLayoutId,
  isLayoutPlainText,
  isLayoutPromptText,
  layoutFaceBeats,
  type LayoutDoc,
  type LayoutFilm,
} from './layout-doc-limits';
import { FIGHT_MOVE_IDS, FIGHT_OUTCOMES, FIGHT_REGIONS } from './layout-fight-moves';
import { LAYOUT_CUES, LAYOUT_CUE_KINDS } from './layout-cues';
import { GOES_ON_M, LAYOUT_ONWARD_SETS } from './layout-set-onward';
import { LAYOUT_LAMP_REACH_M, LAYOUT_LAMPS_PER_SCENE } from './layout-light';
import { LAYOUT_LOOK_WORDS_LENGTH, LAYOUT_PICTURE_ID_PATTERN, LAYOUT_PICTURE_ID_WORDS } from './layout-look';
import { EFFECT_KIND_IDS, EFFECT_PARTS, effectFamilies, effectKind } from './layout-effects';
import { presenceFault, type LayoutPresenceSpan } from './layout-presence';
import { filmClipSeconds, filmCutSeconds } from './layout-film-frames';

export interface LayoutDocIssue {
  /** Where in the document, for example `scenes[0].shots[1].camera.marks[2].focalLength`. */
  path: string;
  message: string;
}

type Dict = Record<string, unknown>;

/**
 * A value of the document, as a refusal repeats it: its first 40 characters, in quotes, with
 * anything that is not a plain character escaped. A stored document is somebody's input, and a
 * refusal is read by people and by models: neither should be handed back megabytes of it, or a
 * line break and a sentence of the sender's choosing.
 */
export function echoLayoutValue(value: unknown): string {
  const text = typeof value === 'string' ? value : String(value);
  const shown = JSON.stringify(text.slice(0, LIMITS.echoLength));
  return text.length > LIMITS.echoLength ? `${shown}…` : shown;
}

const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
/** A key as part of a path: itself when it is an ordinary name, else as `echoLayoutValue` gives it. */
const echoKey = (key: string): string => (PLAIN_KEY.test(key) ? key : echoLayoutValue(key));

const clip = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

const TIME_STEP = 1e-6;
/** A camera's x, z, y, pan, tilt, roll and lens, and the fastest any of them is ever stored to change, a second. */
const CAMERA_NUMBERS = 7;
const CAMERA_RATE_MAX = 1e6;
const DOC_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * Collects problems and stops reading once there are enough to act on.
 *
 * Every check takes where it is looking as two strings, the place and the field, and joins them
 * only when it has a problem to report. This check runs after every edit in the editor, over
 * thousands of marks, almost all of them fine: a path that is built and thrown away for each was
 * most of its cost.
 */
class Issues {
  readonly list: LayoutDocIssue[] = [];

  get full(): boolean {
    return this.list.length >= LIMITS.issues;
  }

  add(path: string, message: string): void {
    // Whatever a check interpolated, no problem is longer than this.
    if (!this.full) {
      this.list.push({ path: clip(path, LIMITS.issuePathLength), message: clip(message, LIMITS.issueMessageLength) });
    }
  }

  /** A plain object, or null with the problem recorded. */
  dict(value: unknown, at: string, field = ''): Dict | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      this.add(at + field, 'must be an object');
      return null;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      this.add(at + field, 'must be a plain object');
      return null;
    }
    return value as Dict;
  }

  /** Every key is one of the two lists, and every required one is there. */
  keys(value: Dict, at: string, field: string, required: readonly string[], optional: readonly string[] = []): boolean {
    let ok = true;
    let found = 0;
    for (const key in value) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      if (required.includes(key)) found++;
      else if (!optional.includes(key)) {
        this.add(`${at}${field}.${echoKey(key)}`, 'is not a field of a layout');
        ok = false;
      }
    }
    if (found !== required.length) {
      for (const key of required) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) {
          this.add(`${at}${field}.${key}`, 'is missing');
          ok = false;
        }
      }
    }
    return ok;
  }

  listOf(value: unknown, at: string, field: string, max: number, min = 0): unknown[] | null {
    if (!Array.isArray(value)) {
      this.add(at + field, 'must be a list');
      return null;
    }
    if (value.length > max) {
      this.add(at + field, `holds ${value.length}, more than the ${max} allowed`);
      return null;
    }
    if (value.length < min) {
      this.add(at + field, `needs at least ${min}`);
      return null;
    }
    return value;
  }

  number(value: unknown, at: string, field: string, min: number, max: number): value is number {
    // A NaN fails both comparisons and an Infinity fails one, so this is "finite and in range".
    if (typeof value === 'number' && value >= min && value <= max) return true;
    this.add(
      at + field,
      typeof value === 'number' && Number.isFinite(value)
        ? `must be between ${min} and ${max}`
        : 'must be a finite number',
    );
    return false;
  }

  integer(value: unknown, at: string, field: string, min: number, max: number): value is number {
    if (!this.number(value, at, field, min, max)) return false;
    if (!Number.isInteger(value)) {
      this.add(at + field, 'must be a whole number');
      return false;
    }
    return true;
  }

  text(value: unknown, at: string, field: string, maxLength: number): value is string {
    if (isLayoutPlainText(value, maxLength)) return true;
    this.add(at + field, `must be 1 to ${maxLength} characters of plain text`);
    return false;
  }

  promptText(value: unknown, at: string, field: string, maxLength: number): value is string {
    if (isLayoutPromptText(value, maxLength)) return true;
    this.add(at + field, `must be 1 to ${maxLength} characters of plain text, on one line and not blank`);
    return false;
  }

  id(value: unknown, at: string, field: string): value is string {
    if (isLayoutId(value)) return true;
    this.add(at + field, 'must be an id: 1 to 32 lowercase letters, digits, "-" or "_", starting with a letter');
    return false;
  }

  oneOf<T extends string | number>(value: unknown, at: string, field: string, allowed: readonly T[]): value is T {
    if ((allowed as readonly unknown[]).includes(value)) return true;
    this.add(at + field, `must be one of: ${allowed.join(', ')}`);
    return false;
  }
}

const XYZ = ['x', 'y', 'z'] as const;

function point(
  issues: Issues,
  value: unknown,
  at: string,
  field: string,
  yMin: number,
  yMax: number = LIMITS.storedCoordM,
): Point | null {
  const p = issues.dict(value, at, field);
  if (!p || !issues.keys(p, at, field, XYZ)) return null;
  const max = LIMITS.storedCoordM;
  // Checked together first: almost every point is fine, and then no path is built for it.
  if (
    !(typeof p.x === 'number' && p.x >= -max && p.x <= max && typeof p.z === 'number' && p.z >= -max && p.z <= max) ||
    !(typeof p.y === 'number' && p.y >= yMin && p.y <= yMax)
  ) {
    const where = at + field;
    issues.number(p.x, where, '.x', -max, max);
    issues.number(p.y, where, '.y', yMin, yMax);
    issues.number(p.z, where, '.z', -max, max);
    return null;
  }
  return p as Point;
}

const angle = (issues: Issues, value: unknown, at: string, field: string): boolean =>
  issues.number(value, at, field, -LIMITS.storedAngleRad, LIMITS.storedAngleRad);

/** The fields a subject's mark and a camera's mark share. Returns the mark's time, or null. */
function markBase(issues: Issues, mark: Dict, at: string, maxTime: number): number | null {
  const okTime = issues.number(mark.time, at, '.time', 0, maxTime);
  issues.number(mark.hold, at, '.hold', 0, LIMITS.shotDurationMaxS);
  issues.number(mark.easeIn, at, '.easeIn', 0, 1);
  issues.number(mark.easeOut, at, '.easeOut', 0, 1);
  return okTime ? (mark.time as number) : null;
}

type Point = { x: number; y: number; z: number };

/** What a mark needs to say how fast the leg to the next one is. */
export interface LayoutLegEnd {
  time: number;
  hold: number;
  position: Point;
  via?: Point[];
}

export interface LayoutLegSpeed {
  /** Metres along the path, bends included. */
  length: number;
  /** Seconds the engine gives the entity to cover it. */
  travel: number;
  impliedMs: number;
  /** The most this asset may do, m/s. */
  ceilingMs: number;
  tooFast: boolean;
}

/**
 * How fast an entity of this asset has to move from one mark to the next, and whether that is more
 * than its kind can do. One rule for the validator and for the operations that fit a generated
 * routine to it. A person or an animal may do `hardSpeedFactor` times the engine's top run speed
 * for its asset, and a giant more in proportion (`giantPace`); anything else `hardSpeedAbsoluteMs`,
 * measured over at least `speedWindowS`.
 */
export function layoutLegSpeed(assetId: string, from: LayoutLegEnd, to: LayoutLegEnd, scale = 1): LayoutLegSpeed {
  const spec = assetSpec(assetId);
  const living = spec.motion === 'biped' || spec.motion === 'quadruped';
  const ceilingMs = living ? GAITS.run.maxSpeed * spec.speedScale * giantPace(scale) * LIMITS.hardSpeedFactor : LIMITS.hardSpeedAbsoluteMs;
  const points = [from.position, ...(to.via ?? []), to.position];
  let length = 0;
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!;
    const b = points[k]!;
    length += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  // The engine's own travel window (evaluate.ts): a hold is cut short to leave 0.1 s of travel.
  const depart = Math.min(from.time + from.hold, Math.max(from.time, to.time - 0.1));
  const travel = Math.max(to.time, depart + 0.001) - depart;
  const tooFast = length > 0.05 && length > ceilingMs * Math.max(travel, LIMITS.speedWindowS);
  return { length, travel, impliedMs: length / travel, ceilingMs, tooFast };
}

/** How fast an entity of this asset runs, m/s: the pace it is given to get somewhere under its own power. */
export function layoutRunSpeed(assetId: string, scale = 1): number {
  return GAITS.run.maxSpeed * assetSpec(assetId).speedScale * giantPace(scale);
}

interface CheckedEntity {
  id: string;
  assetId: string;
  isKit: boolean;
  attachedTo: string | null;
  scale: number;
}

/** A shape's size by axis, the one thing `params` holds: all three sides of it, on a shape. */
function checkSize(issues: Issues, entity: Dict, path: string): void {
  const params = issues.dict(entity.params, path, '.params');
  if (!params) return;
  if (typeof entity.assetId !== 'string' || !(isLayoutShape(entity.assetId) || entity.assetId === LAYOUT_BUILT_ASSET_ID)) return issues.add(`${path}.params`, 'is a size, which only a shape has');
  if (!issues.keys(params, path, '.params', ['sizeX', 'sizeY', 'sizeZ'])) return;
  for (const side of ['sizeX', 'sizeY', 'sizeZ'] as const) {
    issues.number(params[side], path, `.params.${side}`, LIMITS.sizeMinM, side === 'sizeY' ? LIMITS.sizeMaxTallM : LIMITS.sizeMaxM);
  }
}

/** What a built thing is made of: only it has parts, and its size is theirs. False when they cannot be read. */
function checkParts(issues: Issues, entity: Dict, path: string): boolean {
  const built = entity.assetId === LAYOUT_BUILT_ASSET_ID;
  if (entity.parts === undefined) {
    if (built) issues.add(`${path}.parts`, 'is missing: a built thing is made of parts');
    return !built;
  }
  if (!built) {
    issues.add(`${path}.parts`, 'is what a built thing has, and nothing else');
    return false;
  }
  if (!Array.isArray(entity.parts) || entity.parts.length === 0 || entity.parts.length > LIMITS.partsPerObject) {
    issues.add(`${path}.parts`, `must be a list of 1 to ${LIMITS.partsPerObject} parts`);
    return false;
  }
  const before = issues.list.length;
  entity.parts.forEach((value: unknown, index) => {
    const at = `${path}.parts[${index}]`;
    const part = issues.dict(value, at, '');
    if (!part || !issues.keys(part, at, '', ['shape', 'position', 'size'], ['turn', 'color'])) return;
    if (!(LAYOUT_SOLID_SHAPES as readonly unknown[]).includes(part.shape)) issues.add(`${at}.shape`, 'is not a solid a thing is built from');
    const size = issues.dict(part.size, at, '.size');
    if (size && issues.keys(size, at, '.size', ['x', 'y', 'z'])) {
      for (const side of ['x', 'y', 'z'] as const) issues.number(size[side], at, `.size.${side}`, LIMITS.sizeMinM, side === 'y' ? LIMITS.sizeMaxTallM : LIMITS.sizeMaxM);
    }
    point(issues, part.position, at, '.position', 0);
    const turn = part.turn === undefined ? null : issues.dict(part.turn, at, '.turn');
    if (turn && issues.keys(turn, at, '.turn', ['x', 'y', 'z'])) for (const axis of ['x', 'y', 'z'] as const) angle(issues, turn[axis], at, `.turn.${axis}`);
    if (part.color !== undefined && (typeof part.color !== 'string' || !LAYOUT_COLOR_PATTERN.test(part.color))) issues.add(`${at}.color`, 'must be a colour like "#3b82f6"');
  });
  if (issues.full || issues.list.length > before) return false;
  const size = builtSize(entity.parts as LayoutPart[]);
  const stored = storedSize(entity.params as Entity['params']);
  const agrees = stored !== null && (['x', 'y', 'z'] as const).every((side) => Math.abs(stored[side] - size[side]) < 0.001);
  if (!agrees) issues.add(`${path}.params`, 'must be the size its parts have together');
  return agrees;
}

/** A crowd: `params` are its settings, all of them, and its people are of an ordinary height. */
function checkCrowd(issues: Issues, entity: Dict, path: string): void {
  if ((entity.transform as Dict | undefined)?.scale !== 1) issues.add(`${path}.transform.scale`, 'must be 1: a crowd is people of an ordinary height');
  const params = issues.dict(entity.params, path, '.params');
  if (!params || !issues.keys(params, path, '.params', ['count', 'arrangement', 'widthM', 'depthM', 'doing'])) return;
  const fault = crowdFault(params);
  if (fault) issues.add(`${path}.params.${fault.field}`, fault.message);
}

/** A stage of the creator's own size: `params` say all of it. */
function checkStage(issues: Issues, entity: Dict, path: string): void {
  const params = issues.dict(entity.params, path, '.params');
  if (!params) return;
  const whole = LAYOUT_STAGES[entity.assetId as string]!.natural.heightM === undefined ? issues.keys(params, path, '.params', ['widthM', 'depthM', 'surface', 'backdrop']) : issues.keys(params, path, '.params', ['widthM', 'depthM', 'heightM', 'surface']);
  if (!whole) return;
  const fault = stageFault(entity.assetId as string, params);
  if (fault) issues.add(`${path}.params.${fault.field}`, fault.message);
}

/** How far a street, an alley or a hallway goes on: the one thing `params` of the engine's sets hold. */
function checkOnward(issues: Issues, entity: Dict, path: string): void {
  const params = issues.dict(entity.params, path, '.params');
  if (params && issues.keys(params, path, '.params', ['goesOnM'])) issues.number(params.goesOnM, path, '.params.goesOnM', GOES_ON_M.least, GOES_ON_M.most);
}

/** How large a thing is drawn, its scale and its own size together. */
function checkDrawnSize(issues: Issues, entity: Entity, path: string): void {
  if (entity.params !== undefined && storedSize(entity.params) === null) return;
  const { min, max } = layoutEntityBox(entity);
  if (max.y - Math.min(0, min.y) > LIMITS.sizeMaxTallM + 0.01) issues.add(`${path}.transform.scale`, `makes it more than ${LIMITS.sizeMaxTallM} m tall`);
  if (Math.max(max.x - min.x, max.z - min.z) > LIMITS.sizeMaxM + 0.01) issues.add(`${path}.transform.scale`, `makes it more than ${LIMITS.sizeMaxM} m across`);
}

/** Words, a picture, or both. The picture is an id and nothing else: a document holds no address. */
function checkLook(issues: Issues, value: unknown, path: string): void {
  const look = issues.dict(value, path);
  if (!look || !issues.keys(look, path, '', [], ['words', 'generationId'])) return;
  if (look.words === undefined && look.generationId === undefined) issues.add(path, 'has neither words nor a picture');
  if (look.words !== undefined) issues.promptText(look.words, path, '.words', LAYOUT_LOOK_WORDS_LENGTH);
  if (look.generationId !== undefined && !(typeof look.generationId === 'string' && LAYOUT_PICTURE_ID_PATTERN.test(look.generationId))) {
    issues.add(`${path}.generationId`, `must be ${LAYOUT_PICTURE_ID_WORDS}`);
  }
}

function checkPresence(issues: Issues, value: unknown, path: string): void {
  const spans = issues.listOf(value, path, '.presence', LIMITS.presenceSpans, 1);
  let sound = spans !== null;
  for (let i = 0; spans && i < spans.length; i++) {
    const field = `.presence[${i}]`;
    const span = issues.dict(spans[i], path, field);
    if (!span || !issues.keys(span, path, field, ['from', 'fadeIn', 'fadeOut'], ['to'])) {
      sound = false;
      continue;
    }
    for (const key of ['from', 'fadeIn', 'fadeOut', 'to'] as const) {
      if (span[key] !== undefined && !issues.number(span[key], path, `${field}.${key}`, 0, LIMITS.shotDurationMaxS)) sound = false;
    }
  }
  const fault = sound ? presenceFault(spans as LayoutPresenceSpan[]) : null;
  if (fault) issues.add(`${path}.presence[${fault.index}]`, fault.message);
}

function checkEffectAnchor(issues: Issues, value: unknown, path: string, entities: Map<string, CheckedEntity>, mustFollow = false): void {
  const anchor = issues.dict(value, path, '');
  if (!anchor) return;
  if (!('entityId' in anchor)) {
    if (mustFollow) issues.add(path, 'must be on somebody: this kind is drawn round them');
    else point(issues, anchor, path, '', LIMITS.entityYMinM);
    return;
  }
  if (!issues.keys(anchor, path, '', ['entityId', 'part'])) return;
  const entity = typeof anchor.entityId === 'string' ? entities.get(anchor.entityId) : undefined;
  if (!entity || entity.isKit) issues.add(`${path}.entityId`, 'names an entity that is not in the scene');
  issues.oneOf(anchor.part, path, '.part', EFFECT_PARTS);
}

function checkEffect(issues: Issues, value: unknown, path: string, entities: Map<string, CheckedEntity>): string | null {
  const effect = issues.dict(value, path, '');
  if (!effect || !issues.keys(effect, path, '', ['id', 'kind', 'start', 'strength', 'seed'], ['at', 'to', 'length', 'size', 'family', 'blow'])) return null;
  const okId = issues.id(effect.id, path, '.id');
  issues.number(effect.start, path, '.start', 0, LIMITS.shotDurationMaxS);
  issues.number(effect.strength, path, '.strength', 0, 1);
  issues.integer(effect.seed, path, '.seed', 0, 2 ** 31 - 1);
  if (effect.length !== undefined) issues.number(effect.length, path, '.length', LIMITS.effectLengthMinS, LIMITS.shotDurationMaxS);
  if (!issues.oneOf(effect.kind, path, '.kind', EFFECT_KIND_IDS)) return okId ? (effect.id as string) : null;
  const kind = effectKind(effect.kind);
  if (kind.bursts && effect.length === undefined) issues.add(`${path}.length`, `is missing: ${kind.noun} is over in its own time`);
  if (effect.family !== undefined) issues.oneOf(effect.family, path, '.family', effectFamilies(effect.kind));
  if (kind.weather) {
    for (const field of ['at', 'to', 'size', 'blow'] as const) if (effect[field] !== undefined) issues.add(`${path}.${field}`, `is not a field of ${effect.kind}, which is all round the camera`);
  } else {
    issues.number(effect.size, path, '.size', LIMITS.effectSizeMinM, LIMITS.effectSizeMaxM);
    checkEffectAnchor(issues, effect.at, `${path}.at`, entities, kind.onSomebody);
    if (effect.to !== undefined && !kind.to) issues.add(`${path}.to`, `is not a field of ${effect.kind}, which goes nowhere`);
    else if (effect.to !== undefined || kind.to === 'must') checkEffectAnchor(issues, effect.to, `${path}.to`, entities);
    const blow = effect.blow === undefined ? null : issues.dict(effect.blow, path, '.blow');
    if (blow && issues.keys(blow, path, '.blow', ['by']) && !(typeof blow.by === 'string' && entities.has(blow.by))) issues.add(`${path}.blow.by`, 'names an entity that is not in the scene');
  }
  return okId ? (effect.id as string) : null;
}

function checkEntity(issues: Issues, value: unknown, path: string): CheckedEntity | null {
  const entity = issues.dict(value, path, '');
  if (!entity) return null;
  if (
    !issues.keys(entity, path, '', ['id', 'assetId', 'name', 'transform'], ['label', 'attachedTo', 'attachedLocal', 'look', 'presence', 'params', 'parts'])
  ) {
    return null;
  }
  const okId = issues.id(entity.id, path, '.id');
  const okAsset = typeof entity.assetId === 'string' && LAYOUT_ASSET_IDS.has(entity.assetId);
  if (!okAsset) issues.add(`${path}.assetId`, 'is not an asset of the catalogue');
  issues.text(entity.name, path, '.name', LIMITS.nameLength);

  const transform = issues.dict(entity.transform, path, '.transform');
  if (transform && issues.keys(transform, path, '.transform', ['position', 'rotationY', 'scale'])) {
    point(issues, transform.position, path, '.transform.position', LIMITS.entityYMinM);
    angle(issues, transform.rotationY, path, '.transform.rotationY');
    issues.number(transform.scale, path, '.transform.scale', LIMITS.scaleMin, LIMITS.scaleMax);
  }

  if (typeof entity.assetId === 'string' && isLayoutStage(entity.assetId)) checkStage(issues, entity, path);
  else if (entity.assetId === LAYOUT_CROWD_ASSET_ID) checkCrowd(issues, entity, path);
  else if (entity.params !== undefined && Object.hasOwn(LAYOUT_ONWARD_SETS, String(entity.assetId))) checkOnward(issues, entity, path);
  else if (entity.params !== undefined) checkSize(issues, entity, path);
  const whole = checkParts(issues, entity, path);
  if (whole && okAsset && !LAYOUT_KIT_IDS.has(entity.assetId as string) && entity.assetId !== LAYOUT_CROWD_ASSET_ID && typeof transform?.scale === 'number') checkDrawnSize(issues, entity as unknown as Entity, path);

  if (entity.label !== undefined) {
    const label = issues.dict(entity.label, path, '.label');
    if (label && issues.keys(label, path, '.label', ['text', 'color'])) {
      issues.text(label.text, path, '.label.text', LIMITS.labelLength);
      if (typeof label.color !== 'string' || !LAYOUT_COLOR_PATTERN.test(label.color)) {
        issues.add(`${path}.label.color`, 'must be a colour like "#3b82f6"');
      }
    }
  }

  if (entity.look !== undefined) checkLook(issues, entity.look, `${path}.look`);

  let attachedTo: string | null = null;
  if (entity.attachedTo !== undefined) {
    if (issues.id(entity.attachedTo, path, '.attachedTo')) attachedTo = entity.attachedTo;
    const local = issues.dict(entity.attachedLocal, path, '.attachedLocal');
    if (local && issues.keys(local, path, '.attachedLocal', ['x', 'y', 'z', 'rotY'])) {
      for (const axis of ['x', 'y', 'z'] as const) {
        issues.number(local[axis], path, `.attachedLocal.${axis}`, -LIMITS.storedCoordM, LIMITS.storedCoordM);
      }
      angle(issues, local.rotY, path, '.attachedLocal.rotY');
    }
  } else if (entity.attachedLocal !== undefined) {
    issues.add(`${path}.attachedLocal`, 'is set on an entity that rides nothing');
  }
  if (entity.presence !== undefined) {
    checkPresence(issues, entity.presence, path);
    if (okAsset && LAYOUT_KIT_IDS.has(entity.assetId as string)) issues.add(`${path}.presence`, 'the environment kit is there for the whole shot');
  }

  if (!okId || !okAsset) return null;
  const assetId = entity.assetId as string;
  return { id: entity.id as string, assetId, isKit: LAYOUT_KIT_IDS.has(assetId), attachedTo, scale: typeof transform?.scale === 'number' ? transform.scale : 1 };
}

/** The blow a mark of a fight is the moment of: at someone else of the scene, in the words a fight has. */
function checkHit(issues: Issues, value: unknown, path: string, by: string, entities: Map<string, CheckedEntity>): void {
  const hit = issues.dict(value, path, '.hit');
  if (!hit || !issues.keys(hit, path, '.hit', ['on', 'move', 'at', 'outcome'])) return;
  const on = typeof hit.on === 'string' ? entities.get(hit.on) : undefined;
  if (!on || on.id === by || !on.assetId.startsWith('person.')) issues.add(`${path}.hit.on`, 'must name another person of the scene');
  issues.oneOf(hit.move, path, '.hit.move', FIGHT_MOVE_IDS);
  issues.oneOf(hit.at, path, '.hit.at', FIGHT_REGIONS);
  issues.oneOf(hit.outcome, path, '.hit.outcome', FIGHT_OUTCOMES);
}

/** What a person does over their marks: today a face, for a stand-in that has one. */
function checkLayers(issues: Issues, value: unknown, path: string, entity: CheckedEntity): void {
  const layers = issues.dict(value, path, '.layers');
  if (!layers || !issues.keys(layers, path, '.layers', [], ['face'])) return;
  if (layers.face === undefined) return;
  if (!hasFace(entity.assetId)) return void issues.add(`${path}.layers.face`, `is on "${entity.id}", which has no face`);
  const beats = issues.listOf(layers.face, path, '.layers.face', LIMITS.faceBeats, 1);
  let before = 0;
  for (let i = 0; beats && i < beats.length && !issues.full; i++) {
    const beatPath = `${path}.layers.face[${i}]`;
    const beat = issues.dict(beats[i], beatPath, '');
    if (!beat || !issues.keys(beat, beatPath, '', ['time', 'over', 'expression', 'joints'], ['strength'])) continue;
    issues.oneOf(beat.expression, beatPath, '.expression', [...FACE_EXPRESSION_IDS]);
    if (beat.strength !== undefined) issues.number(beat.strength, beatPath, '.strength', 0, 1);
    const joints = issues.dict(beat.joints, beatPath, '.joints');
    for (const key of joints ? Object.keys(joints) : []) {
      if (isFaceChannel(key)) issues.number(joints![key], beatPath, `.joints.${key}`, 0, 1);
      else if (isFaceHeadJoint(key)) issues.number(joints![key], beatPath, `.joints.${key}`, -FACE_HEAD_LIMITS[key], FACE_HEAD_LIMITS[key]);
      else issues.add(`${beatPath}.joints.${key}`, 'is not something a face moves');
    }
    if (!issues.number(beat.time, beatPath, '.time', 0, LIMITS.shotDurationMaxS)) continue;
    if (i > 0 && beat.time <= before + TIME_STEP / 2) issues.add(`${beatPath}.time`, 'beats are in time order and no two share a time');
    else issues.number(beat.over, beatPath, '.over', 0, beat.time - before);
    before = beat.time;
  }
}

function checkTrack(issues: Issues, value: unknown, path: string, entities: Map<string, CheckedEntity>): string | null {
  const track = issues.dict(value, path, '');
  if (!track || !issues.keys(track, path, '', ['entityId', 'marks', 'markSeq'], ['layers'])) return null;
  const entity = typeof track.entityId === 'string' ? entities.get(track.entityId) : undefined;
  if (!entity) {
    issues.add(`${path}.entityId`, 'names an entity that is not in the scene');
    return null;
  }
  if (entity.isKit) issues.add(`${path}.entityId`, 'the environment kit takes no marks');
  if (track.layers !== undefined) checkLayers(issues, track.layers, path, entity);
  // A track may be empty: its marks were removed and it stays to keep its count of them.
  const marks = issues.listOf(track.marks, path, '.marks', LIMITS.marksPerTrack);
  const okSeq = issues.integer(track.markSeq, path, '.markSeq', 0, LIMITS.markSeqMax);
  if (!marks) return entity.id;

  const seenIds = new Set<string>();
  let previous: LayoutLegEnd | null = null;

  for (let i = 0; i < marks.length && !issues.full; i++) {
    const markPath = `${path}.marks[${i}]`;
    const mark = issues.dict(marks[i], markPath, '');
    if (!mark) {
      previous = null;
      continue;
    }
    issues.keys(
      mark,
      markPath,
      '',
      ['id', 'time', 'hold', 'easeIn', 'easeOut', 'position', 'gait'],
      ['via', 'arriveHeading', 'joints', 'keepFacing', 'hit', 'fallen'],
    );
    const idMatch = typeof mark.id === 'string' ? LAYOUT_ACTOR_MARK_ID_PATTERN.exec(mark.id) : null;
    if (!idMatch || idMatch[1] !== entity.id) {
      // An entity reaches here only with an id and an asset that passed their own checks, so they are safe to repeat.
      issues.add(`${markPath}.id`, `must be "${entity.id}.m<number>"`);
    } else if (seenIds.has(mark.id as string)) {
      issues.add(`${markPath}.id`, 'is used by another mark of this track');
    } else {
      seenIds.add(mark.id as string);
      if (okSeq && Number(idMatch[2]) > (track.markSeq as number)) {
        issues.add(`${markPath}.id`, "carries a number above the track's markSeq");
      }
    }
    const time = markBase(issues, mark, markPath, LIMITS.shotDurationMaxS);
    const position = point(issues, mark.position, markPath, '.position', LIMITS.entityYMinM);
    issues.oneOf(mark.gait, markPath, '.gait', LAYOUT_GAIT_IDS);
    if (mark.arriveHeading !== undefined) angle(issues, mark.arriveHeading, markPath, '.arriveHeading');
    if (mark.keepFacing !== undefined && mark.keepFacing !== true) issues.add(`${markPath}.keepFacing`, 'is true or left out');
    if (mark.fallen !== undefined) issues.oneOf(mark.fallen, markPath, '.fallen', ['rises', 'lies']);
    if (mark.hit !== undefined) checkHit(issues, mark.hit, markPath, entity.id, entities);

    const via: { x: number; y: number; z: number }[] = [];
    if (mark.via !== undefined) {
      const points = issues.listOf(mark.via, markPath, '.via', LIMITS.viaPointsPerMark, 1);
      for (let k = 0; points && k < points.length; k++) {
        const p = point(issues, points[k], markPath, `.via[${k}]`, LIMITS.entityYMinM);
        if (p) via.push(p);
      }
    }
    if (mark.joints !== undefined) {
      const joints = issues.dict(mark.joints, markPath, '.joints');
      for (const key of joints ? Object.keys(joints) : []) {
        const bend = joints![key];
        if (!LAYOUT_JOINT_KEYS.has(key)) issues.add(`${markPath}.joints.${key}`, 'is not a joint a mannequin has');
        else if (!(typeof bend === 'number' && bend >= -LIMITS.jointRad && bend <= LIMITS.jointRad)) {
          issues.number(bend, markPath, `.joints.${key}`, -LIMITS.jointRad, LIMITS.jointRad);
        }
      }
    }

    if (time === null || !position) {
      previous = null;
      continue;
    }
    if (i === 0 && time > TIME_STEP) {
      issues.add(`${markPath}.time`, 'the first mark of a track is at 0 s, where the entity starts');
    }
    if (previous) {
      if (time <= previous.time + TIME_STEP / 2) {
        issues.add(`${markPath}.time`, 'marks are in time order and no two share a time');
      } else {
        const leg = layoutLegSpeed(entity.assetId, previous, { time, hold: 0, position, via }, entity.scale);
        if (leg.tooFast) {
          issues.add(
            markPath,
            `${entity.id} (${entity.assetId}) would cover ${leg.length.toFixed(1)} m in ${leg.travel.toFixed(2)} s, ` +
              `${leg.impliedMs.toFixed(1)} m/s, over the ${leg.ceilingMs.toFixed(1)} m/s this asset can do; give it more time`,
          );
        }
      }
    }
    previous = { time, hold: typeof mark.hold === 'number' ? mark.hold : 0, position };
  }
  return entity.id;
}

function checkCues(issues: Issues, value: unknown, path: string, duration: number, entities: ReadonlyMap<string, CheckedEntity>): void {
  const cues = issues.listOf(value, path, '', LAYOUT_CUES.perShot, 1);
  const seen = new Set<string>();
  for (let i = 0; cues && i < cues.length && !issues.full; i++) {
    const at = `${path}[${i}]`;
    const cue = issues.dict(cues[i], at);
    if (!cue || !issues.keys(cue, at, '', ['id', 'kind', 'at', 'text'], ['length', 'by', 'delivery'])) continue;
    if (issues.id(cue.id, at, '.id')) {
      if (seen.has(cue.id)) issues.add(`${at}.id`, `two cues have the id "${cue.id}"`);
      seen.add(cue.id);
    }
    issues.oneOf(cue.kind, at, '.kind', LAYOUT_CUE_KINDS);
    // At the very end of a shot nothing can be heard, and no operation puts a cue there.
    if (issues.number(cue.at, at, '.at', 0, duration) && cue.at === duration) issues.add(`${at}.at`, 'must be before the shot ends');
    issues.promptText(cue.text, at, '.text', LAYOUT_CUES.textLength);
    if (cue.length !== undefined) issues.number(cue.length, at, '.length', LAYOUT_CUES.shortestS, LIMITS.shotDurationMaxS);
    if (cue.delivery !== undefined) issues.promptText(cue.delivery, at, '.delivery', LAYOUT_CUES.deliveryLength);
    if (cue.kind !== 'line' && (cue.by !== undefined || cue.delivery !== undefined)) issues.add(at, 'only a line has a speaker and a delivery');
    if (cue.by === undefined) continue;
    const by = typeof cue.by === 'string' ? entities.get(cue.by) : undefined;
    if (!by || by.isKit) issues.add(`${at}.by`, 'names an entity that is not in the scene');
  }
}

/** The travel a camera's key was put into: how the camera went, from one end of it to the other. */
function checkTravel(issues: Issues, value: unknown, at: string, mounted: boolean): void {
  const travel = issues.dict(value, at, '');
  if (!travel || !issues.keys(travel, at, '', ['from', 'to'])) return;
  const ends = [travel.from, travel.to].map((end, index) => {
    const path = `${at}.${index === 0 ? 'from' : 'to'}`;
    const mark = issues.dict(end, path, '');
    if (!mark || !issues.keys(mark, path, '', ['time', 'ease', 'position', 'pan', 'tilt', 'roll', 'focalLength'], ['rate'])) return null;
    const okTime = issues.number(mark.time, path, '.time', 0, LIMITS.shotDurationMaxS);
    issues.number(mark.ease, path, '.ease', 0, 1);
    point(issues, mark.position, path, '.position', mounted ? -LIMITS.cameraYMaxM : LIMITS.cameraYMinM, LIMITS.cameraYMaxM);
    angle(issues, mark.pan, path, '.pan');
    issues.number(mark.tilt, path, '.tilt', -Math.PI / 2 - TIME_STEP, Math.PI / 2 + TIME_STEP);
    angle(issues, mark.roll, path, '.roll');
    issues.number(mark.focalLength, path, '.focalLength', LIMITS.focalMinMm, LIMITS.focalMaxMm);
    if (mark.rate !== undefined) {
      const rate = issues.listOf(mark.rate, path, '.rate', CAMERA_NUMBERS, CAMERA_NUMBERS);
      for (let i = 0; rate && i < rate.length; i++) issues.number(rate[i], path, `.rate[${i}]`, -CAMERA_RATE_MAX, CAMERA_RATE_MAX);
    }
    return okTime ? { time: mark.time as number, flows: mark.rate !== undefined } : null;
  });
  const [from, to] = ends;
  if (!from || !to) return;
  if (to.time <= from.time) issues.add(`${at}.to.time`, 'comes after the time it starts from');
  if (from.flows !== to.flows) issues.add(`${at}.to.rate`, 'is at both ends or at neither');
}

function checkShot(
  issues: Issues,
  value: unknown,
  path: string,
  sceneId: string,
  entities: Map<string, CheckedEntity>,
): string | null {
  const shot = issues.dict(value, path, '');
  if (!shot) return null;
  if (
    !issues.keys(shot, path, '', ['id', 'name', 'duration', 'fps', 'aspect', 'blockingTakeId', 'camera'], ['notes', 'cues'])
  ) {
    return null;
  }
  const okId = issues.id(shot.id, path, '.id');
  issues.text(shot.name, path, '.name', LIMITS.nameLength);
  const okDuration = issues.number(shot.duration, path, '.duration', LIMITS.shotDurationMinS, LIMITS.shotDurationMaxS);
  issues.oneOf(shot.fps, path, '.fps', LAYOUT_FPS);
  issues.oneOf(shot.aspect, path, '.aspect', LAYOUT_ASPECT_IDS);
  if (shot.blockingTakeId !== layoutTakeId(sceneId)) {
    issues.add(`${path}.blockingTakeId`, "must be its scene's take");
  }
  if (shot.notes !== undefined) issues.text(shot.notes, path, '.notes', LIMITS.notesLength);
  if (shot.cues !== undefined) checkCues(issues, shot.cues, `${path}.cues`, typeof shot.duration === 'number' ? shot.duration : 0, entities);

  const cameraPath = `${path}.camera`;
  const camera = issues.dict(shot.camera, cameraPath, '');
  if (
    camera &&
    issues.keys(
      camera,
      cameraPath,
      '',
      ['sensorId', 'rig', 'rigIntensity', 'seed', 'marks', 'markSeq'],
      ['mountEntityId', 'trackEntityId', 'trackComposes', 'path', 'shakes', 'focus'],
    )
  ) {
    issues.oneOf(camera.sensorId, cameraPath, '.sensorId', LAYOUT_SENSOR_IDS);
    issues.oneOf(camera.rig, cameraPath, '.rig', LAYOUT_RIG_IDS);
    issues.number(camera.rigIntensity, cameraPath, '.rigIntensity', 0, 1);
    issues.integer(camera.seed, cameraPath, '.seed', 0, 2 ** 31 - 1);
    if (camera.path !== undefined) issues.oneOf(camera.path, cameraPath, '.path', ['flow']);
    if (camera.shakes !== undefined) checkShakes(issues, camera.shakes, cameraPath, typeof shot.duration === 'number' ? shot.duration : 0);
    if (camera.focus !== undefined) checkFocus(issues, camera.focus, cameraPath, typeof shot.duration === 'number' ? shot.duration : 0, entities);
    for (const field of ['mountEntityId', 'trackEntityId'] as const) {
      const target = camera[field];
      if (target === undefined) continue;
      const entity = typeof target === 'string' ? entities.get(target) : undefined;
      if (!entity) issues.add(`${cameraPath}.${field}`, 'names an entity that is not in the scene');
      else if (entity.isKit) issues.add(`${cameraPath}.${field}`, 'cannot be the environment kit');
    }
    if (camera.trackComposes !== undefined && (camera.trackComposes !== true || camera.trackEntityId === undefined)) {
      issues.add(`${cameraPath}.trackComposes`, 'is true beside a trackEntityId, or left out');
    }
    const mounted = camera.rig === 'carMount';
    if (mounted && camera.mountEntityId === undefined) {
      issues.add(`${cameraPath}.rig`, 'the carMount rig needs mountEntityId, the vehicle it rides');
    }
    const marks = issues.listOf(camera.marks, cameraPath, '.marks', LIMITS.cameraMarksPerShot);
    const okSeq = issues.integer(camera.markSeq, cameraPath, '.markSeq', 0, LIMITS.markSeqMax);
    const seenIds = new Set<string>();
    let previousTime: number | null = null;
    for (let i = 0; marks && i < marks.length && !issues.full; i++) {
      const markPath = `${cameraPath}.marks[${i}]`;
      const mark = issues.dict(marks[i], markPath, '');
      if (!mark) continue;
      issues.keys(mark, markPath, '', [
        'id',
        'time',
        'hold',
        'easeIn',
        'easeOut',
        'position',
        'pan',
        'tilt',
        'roll',
        'focalLength',
      ], ['partOf']);
      const idMatch = typeof mark.id === 'string' ? LAYOUT_CAMERA_MARK_ID_PATTERN.exec(mark.id) : null;
      if (!idMatch || idMatch[1] !== shot.id) {
        // The shot's id is repeated only when it is an id: anything else there is the sender's own text.
        issues.add(`${markPath}.id`, okId ? `must be "${shot.id}.c<number>"` : "must be its shot's id, then .c and a number");
      } else if (seenIds.has(mark.id as string)) {
        issues.add(`${markPath}.id`, 'is used by another camera mark of this shot');
      } else {
        seenIds.add(mark.id as string);
        if (okSeq && Number(idMatch[2]) > (camera.markSeq as number)) {
          issues.add(`${markPath}.id`, "carries a number above the camera's markSeq");
        }
      }
      const time = markBase(
        issues,
        mark,
        markPath,
        okDuration ? (shot.duration as number) + TIME_STEP : LIMITS.shotDurationMaxS,
      );
      // A camera is never higher than an operation may put it, whichever operation worked its key
      // out. A mounted camera's marks are offsets from its vehicle, so they may sit below zero.
      point(
        issues,
        mark.position,
        markPath,
        '.position',
        mounted ? -LIMITS.cameraYMaxM : LIMITS.cameraYMinM,
        LIMITS.cameraYMaxM,
      );
      angle(issues, mark.pan, markPath, '.pan');
      issues.number(mark.tilt, markPath, '.tilt', -Math.PI / 2 - TIME_STEP, Math.PI / 2 + TIME_STEP);
      angle(issues, mark.roll, markPath, '.roll');
      issues.number(mark.focalLength, markPath, '.focalLength', LIMITS.focalMinMm, LIMITS.focalMaxMm);
      if (mark.partOf !== undefined) checkTravel(issues, mark.partOf, `${markPath}.partOf`, mounted);
      if (time !== null) {
        if (previousTime !== null && time <= previousTime + TIME_STEP / 2) {
          issues.add(`${markPath}.time`, 'camera marks are in time order and no two share a time');
        }
        previousTime = time;
      }
    }
  }
  return okId ? (shot.id as string) : null;
}

/** Each shot's length and rate by its id, reading only shots that have a length. A rate that is not one is told of the shot itself. */
function shotLengths(scenes: unknown[] | null): Map<string, { duration: number; fps: number }> {
  const lengths = new Map<string, { duration: number; fps: number }>();
  for (const scene of scenes ?? []) {
    const shots = isRecord(scene) && Array.isArray(scene.shots) ? scene.shots : [];
    for (const shot of shots) {
      if (!isRecord(shot) || typeof shot.id !== 'string' || typeof shot.duration !== 'number') continue;
      lengths.set(shot.id, { duration: shot.duration, fps: typeof shot.fps === 'number' && shot.fps > 0 ? shot.fps : 24 });
    }
  }
  return lengths;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The time of the last mark of a take's tracks, reading only what is a finite number; 0 with none. */
function lastMarkTime(tracks: unknown): number {
  let latest = 0;
  if (!Array.isArray(tracks)) return latest;
  for (const track of tracks.slice(0, LIMITS.entitiesPerScene)) {
    const marks = isRecord(track) ? track.marks : undefined;
    if (!Array.isArray(marks)) continue;
    for (const mark of marks.slice(0, LIMITS.marksPerTrack)) {
      const time = isRecord(mark) ? mark.time : undefined;
      if (typeof time === 'number' && Number.isFinite(time) && time > latest) latest = time;
    }
  }
  return latest;
}

function colour(issues: Issues, value: unknown, at: string, field: string): void {
  if (typeof value !== 'string' || !LAYOUT_COLOR_PATTERN.test(value)) issues.add(at + field, 'must be a colour like "#3b82f6"');
}

function checkLamps(issues: Issues, value: unknown, path: string, entities: ReadonlyMap<string, CheckedEntity>): void {
  const lamps = issues.listOf(value, path, '', LAYOUT_LAMPS_PER_SCENE, 1);
  const seen = new Set<string>();
  for (let i = 0; lamps && i < lamps.length && !issues.full; i++) {
    const at = `${path}[${i}]`;
    const lamp = issues.dict(lamps[i], at);
    if (!lamp || !issues.keys(lamp, at, '', ['id', 'x', 'y', 'z', 'color', 'level'], ['on'])) continue;
    if (issues.id(lamp.id, at, '.id')) {
      if (seen.has(lamp.id)) issues.add(`${at}.id`, `two lamps have the id "${lamp.id}"`);
      seen.add(lamp.id);
    }
    const reach = lamp.on === undefined ? LIMITS.coordM : LAYOUT_LAMP_REACH_M;
    issues.number(lamp.x, at, '.x', -reach, reach);
    issues.number(lamp.y, at, '.y', 0, LAYOUT_LAMP_REACH_M);
    issues.number(lamp.z, at, '.z', -reach, reach);
    colour(issues, lamp.color, at, '.color');
    issues.number(lamp.level, at, '.level', 0, 1);
    if (lamp.on === undefined) continue;
    const on = typeof lamp.on === 'string' ? entities.get(lamp.on) : undefined;
    if (!on || on.isKit) issues.add(`${at}.on`, 'names an entity that is not in the scene');
  }
}

function checkScene(issues: Issues, value: unknown, path: string, taken: Set<string>): void {
  const scene = issues.dict(value, path, '');
  if (!scene) return;
  if (
    !issues.keys(scene, path, '', ['id', 'name', 'number', 'environment', 'entities', 'blocking', 'shots'], ['scans', 'look', 'effects'])
  ) {
    return;
  }
  const claim = (id: string, where: string): void => {
    if (taken.has(id)) issues.add(where, `the id "${id}" is used more than once in the document`);
    taken.add(id);
  };
  if (!issues.id(scene.id, path, '.id')) return;
  const sceneId = scene.id;
  claim(sceneId, `${path}.id`);
  issues.text(scene.name, path, '.name', LIMITS.nameLength);
  issues.integer(scene.number, path, '.number', 1, 999);
  // The engine's own loader adds an empty list of location scans; a layout never has one.
  if (scene.scans !== undefined && !(Array.isArray(scene.scans) && scene.scans.length === 0)) {
    issues.add(`${path}.scans`, 'a layout holds no location scans');
  }
  if (scene.look !== undefined) checkLook(issues, scene.look, `${path}.look`);

  const environment = issues.dict(scene.environment, path, '.environment');
  if (
    environment &&
    issues.keys(environment, path, '.environment', ['lighting', 'sunAzimuth', 'sunElevation', 'fog'], ['sunColor', 'lamps'])
  ) {
    issues.oneOf(environment.lighting, path, '.environment.lighting', LAYOUT_LIGHTING_IDS);
    angle(issues, environment.sunAzimuth, path, '.environment.sunAzimuth');
    angle(issues, environment.sunElevation, path, '.environment.sunElevation');
    issues.number(environment.fog, path, '.environment.fog', 0, 1);
    if (environment.sunColor !== undefined) colour(issues, environment.sunColor, path, '.environment.sunColor');
  }

  // One more than the cap, for the kit.
  const entityList = issues.listOf(scene.entities, path, '.entities', LIMITS.entitiesPerScene + 1);
  const entities = new Map<string, CheckedEntity>();
  let kits = 0;
  for (let i = 0; entityList && i < entityList.length && !issues.full; i++) {
    const entity = checkEntity(issues, entityList[i], `${path}.entities[${i}]`);
    if (!entity) continue;
    claim(entity.id, `${path}.entities[${i}].id`);
    entities.set(entity.id, entity);
    if (entity.isKit) kits++;
  }
  if (kits > 1) issues.add(`${path}.entities`, 'a scene has at most one environment kit');
  if (environment?.lamps !== undefined) checkLamps(issues, environment.lamps, `${path}.environment.lamps`, entities);
  if (entities.size - kits > LIMITS.entitiesPerScene) {
    issues.add(`${path}.entities`, `a scene holds at most ${LIMITS.entitiesPerScene} entities, not counting the kit`);
  }
  // A crowd that is wrong in itself has been told of already.
  const crowds = (entityList ?? []).filter((entity) => isRecord(entity) && isRecord(entity.params) && entity.assetId === LAYOUT_CROWD_ASSET_ID && !crowdFault(entity.params));
  const tooMany = crowdsFault(crowds as unknown as Entity[]);
  if (tooMany) issues.add(`${path}.entities`, tooMany);
  for (const entity of entities.values()) {
    if (entity.attachedTo === null) continue;
    const where = `${path}.entities(${entity.id}).attachedTo`;
    if (entity.isKit) issues.add(where, 'the environment kit rides nothing');
    // Follow the chain of riders up; it must end, and at an entity that exists.
    let cursor: string | null = entity.attachedTo;
    for (let hops = 0; cursor !== null; hops++) {
      const parent = entities.get(cursor);
      if (!parent || parent.isKit) {
        issues.add(where, 'names an entity that is not in the scene');
        break;
      }
      if (parent.id === entity.id || hops > entities.size) {
        issues.add(where, 'makes a loop of riders');
        break;
      }
      cursor = parent.attachedTo;
    }
  }

  const effects = scene.effects === undefined ? null : issues.listOf(scene.effects, path, '.effects', LIMITS.effectsPerScene, 1);
  for (let i = 0; effects && i < effects.length && !issues.full; i++) {
    const effectId = checkEffect(issues, effects[i], `${path}.effects[${i}]`, entities);
    if (effectId !== null) claim(effectId, `${path}.effects[${i}].id`);
  }

  const blocking = issues.listOf(scene.blocking, path, '.blocking', 1, 1);
  const take = blocking ? issues.dict(blocking[0], path, '.blocking[0]') : null;
  if (take && issues.keys(take, path, '.blocking[0]', ['id', 'name', 'tracks'])) {
    if (take.id !== layoutTakeId(sceneId)) issues.add(`${path}.blocking[0].id`, `must be "${layoutTakeId(sceneId)}"`);
    claim(layoutTakeId(sceneId), `${path}.blocking[0].id`);
    issues.text(take.name, path, '.blocking[0].name', LIMITS.nameLength);
    const tracks = issues.listOf(take.tracks, path, '.blocking[0].tracks', LIMITS.entitiesPerScene);
    const tracked = new Set<string>();
    for (let i = 0; tracks && i < tracks.length && !issues.full; i++) {
      const trackPath = `${path}.blocking[0].tracks[${i}]`;
      const entityId = checkTrack(issues, tracks[i], trackPath, entities);
      if (entityId === null) continue;
      if (tracked.has(entityId)) issues.add(`${trackPath}.entityId`, 'this entity already has a track');
      tracked.add(entityId);
    }
  }

  // The shots of a scene film one blocking, so none of them ends before its last mark. The
  // operations refuse to write a shorter shot; this holds a stored document to the same rule.
  const blockingEnd = lastMarkTime(take?.tracks);
  const shots = issues.listOf(scene.shots, path, '.shots', LIMITS.shotsPerScene, 1);
  for (let i = 0; shots && i < shots.length && !issues.full; i++) {
    const shotId = checkShot(issues, shots[i], `${path}.shots[${i}]`, sceneId, entities);
    if (shotId !== null) claim(shotId, `${path}.shots[${i}].id`);
    const duration = isRecord(shots[i]) ? (shots[i] as Record<string, unknown>).duration : undefined;
    if (typeof duration === 'number' && Number.isFinite(duration) && duration + TIME_STEP < blockingEnd) {
      issues.add(
        `${path}.shots[${i}].duration`,
        `the scene's marks run to ${Number(blockingEnd.toFixed(3))} s; a shot is at least as long as the blocking it films`,
      );
    }
  }
}

/** Two decimals, as a message says a time. */
const said = (seconds: number): string => String(Number(seconds.toFixed(2)));

/** The moments a shot's camera is shaken, in time order. One may run past the end of the shot, which cuts it off. */
function checkShakes(issues: Issues, value: unknown, cameraPath: string, duration: number): void {
  const shakes = issues.listOf(value, cameraPath, '.shakes', LIMITS.shakesPerShot);
  let before = 0;
  for (let i = 0; shakes && i < shakes.length && !issues.full; i++) {
    const path = `${cameraPath}.shakes[${i}]`;
    const shake = issues.dict(shakes[i], path, '');
    if (!shake || !issues.keys(shake, path, '', ['time', 'duration', 'strength', 'feel'])) continue;
    if (issues.number(shake.time, path, '.time', before, duration)) before = shake.time as number;
    issues.number(shake.duration, path, '.duration', LIMITS.shakeMinS, LIMITS.shakeMaxS);
    issues.number(shake.strength, path, '.strength', 0, 1);
    issues.oneOf(shake.feel, path, '.feel', LAYOUT_SHAKE_FEELS);
  }
}

/** What is in focus: subjects of the scene, in time order. */
function checkFocus(issues: Issues, value: unknown, cameraPath: string, duration: number, entities: ReadonlyMap<string, { isKit: boolean }>): void {
  const pulls = issues.listOf(value, cameraPath, '.focus', LIMITS.focusPullsPerShot, 1);
  let before = 0;
  for (let i = 0; pulls && i < pulls.length && !issues.full; i++) {
    const path = `${cameraPath}.focus[${i}]`;
    const pull = issues.dict(pulls[i], path, '');
    if (!pull || !issues.keys(pull, path, '', ['time', 'entityId', 'duration'])) continue;
    if (issues.number(pull.time, path, '.time', before, duration)) before = pull.time as number;
    issues.number(pull.duration, path, '.duration', 0, LIMITS.focusPullMaxS);
    const entity = typeof pull.entityId === 'string' ? entities.get(pull.entityId) : undefined;
    if (!entity) issues.add(`${path}.entityId`, 'names an entity that is not in the scene');
    else if (entity.isKit) issues.add(`${path}.entityId`, 'cannot be the environment kit');
  }
}

/**
 * The films of a document: each cut a window inside a shot that exists, each transition shorter
 * than the cuts it joins, and the whole no longer than one clip may be.
 */
function checkFilms(issues: Issues, value: unknown, taken: Set<string>, shots: ReadonlyMap<string, { duration: number; fps: number }>): void {
  const films = issues.listOf(value, '', 'films', LIMITS.films);
  for (let i = 0; films && i < films.length && !issues.full; i++) {
    const path = `films[${i}]`;
    const film = issues.dict(films[i], path, '');
    if (!film || !issues.keys(film, path, '', ['id', 'name', 'cuts'], ['fadeOut'])) continue;
    if (issues.id(film.id, path, '.id')) {
      if (taken.has(film.id)) issues.add(`${path}.id`, `the id "${film.id}" is used more than once in the document`);
      taken.add(film.id);
    }
    issues.text(film.name, path, '.name', LIMITS.nameLength);
    const okFade = film.fadeOut === undefined || issues.number(film.fadeOut, path, '.fadeOut', LIMITS.transitionMinS, LIMITS.transitionMaxS);
    const cuts = issues.listOf(film.cuts, path, '.cuts', LIMITS.cutsPerFilm, 1);
    if (!cuts) continue;
    let sound = okFade;
    for (let c = 0; c < cuts.length && !issues.full; c++) sound = checkCut(issues, cuts[c], `${path}.cuts[${c}]`, c, shots) && sound;
    // What follows adds the cuts up, so it is asked only of cuts that are each right by themselves.
    if (!sound) continue;
    const read = film as unknown as LayoutFilm;
    read.cuts.forEach((cut, c) => {
      const next = read.cuts[c + 1];
      const comes = cut.in?.s ?? 0;
      const goes = next ? (next.in?.s ?? 0) : (read.fadeOut ?? 0);
      const lasts = filmCutSeconds(cut);
      if (comes + goes > lasts + TIME_STEP) {
        issues.add(`${path}.cuts[${c}]`, `cut ${c + 1} lasts ${said(lasts)} s and its transitions take ${said(comes + goes)} s; make it longer or them shorter`);
      }
    });
    // By whole frames, as its clip is drawn and stored: a film the clip's own check would turn down
    // is turned down here, before anybody waits for its frames.
    const lasts = filmClipSeconds(read.cuts, shots.get(read.cuts[0]!.shotId)!.fps);
    if (lasts > LIMITS.filmMaxS) {
      issues.add(`${path}.cuts`, `the film lasts ${said(lasts)} s and one film may last ${LIMITS.filmMaxS} s; make its cuts shorter or fewer`);
    } else if (lasts < LIMITS.shotDurationMinS) {
      issues.add(`${path}.cuts`, `the film lasts ${said(lasts)} s; the shortest clip is ${LIMITS.shotDurationMinS} s`);
    }
  }
}

/** One cut by itself. False where anything about it is wrong. */
function checkCut(issues: Issues, value: unknown, path: string, index: number, shots: ReadonlyMap<string, { duration: number; fps: number }>): boolean {
  const cut = issues.dict(value, path, '');
  if (!cut || !issues.keys(cut, path, '', ['shotId', 'from', 'to'], ['in', 'speed'])) return false;
  const before = issues.list.length;
  const lasts = typeof cut.shotId === 'string' ? shots.get(cut.shotId)?.duration : undefined;
  if (lasts === undefined) {
    issues.add(`${path}.shotId`, 'names a shot that is not in the layout');
    return false;
  }
  const okFrom = issues.number(cut.from, path, '.from', 0, lasts);
  const okTo = issues.number(cut.to, path, '.to', 0, lasts + TIME_STEP);
  if (okFrom && okTo && (cut.to as number) - (cut.from as number) < LIMITS.cutMinS - TIME_STEP) {
    issues.add(`${path}.to`, `a cut ends at least ${LIMITS.cutMinS} s after it starts`);
  }
  if (cut.in !== undefined) {
    const comes = issues.dict(cut.in, path, '.in');
    if (comes && issues.keys(comes, path, '.in', ['kind', 's'])) {
      issues.oneOf(comes.kind, path, '.in.kind', LAYOUT_FILM_TRANSITIONS);
      issues.number(comes.s, path, '.in.s', LIMITS.transitionMinS, LIMITS.transitionMaxS);
      if (index === 0 && comes.kind === 'dissolve') issues.add(`${path}.in.kind`, 'the first cut has nothing to dissolve from; a fade comes up from black');
    }
  }
  if (cut.speed !== undefined) {
    const points = issues.listOf(cut.speed, path, '.speed', LIMITS.speedPointsPerCut, 1);
    let previous = -1;
    for (let p = 0; points && p < points.length; p++) {
      const where = `${path}.speed[${p}]`;
      const point = issues.dict(points[p], where, '');
      if (!point || !issues.keys(point, where, '', ['at', 'rate'])) continue;
      issues.number(point.rate, where, '.rate', LIMITS.speedMin, LIMITS.speedMax);
      if (!issues.number(point.at, where, '.at', 0, lasts + TIME_STEP)) continue;
      if ((point.at as number) <= previous + TIME_STEP) issues.add(`${where}.at`, 'speeds are in time order and no two share a time');
      previous = point.at as number;
    }
  }
  return issues.list.length === before;
}

/** Every problem with a document, at most `LAYOUT_LIMITS.issues` of them. An empty list means it is a layout. */
export function validateLayoutDoc(input: unknown): LayoutDocIssue[] {
  const issues = new Issues();
  const doc = issues.dict(input, '$', '');
  if (!doc) return issues.list;
  if (!issues.keys(doc, '$', '', ['version', 'id', 'name', 'settings', 'scenes'], ['films'])) return issues.list;
  if (doc.version !== 1) issues.add('version', 'must be 1');
  if (typeof doc.id !== 'string' || !DOC_ID_PATTERN.test(doc.id)) {
    issues.add('id', 'must be 1 to 64 letters, digits, "-" or "_"');
  }
  issues.text(doc.name, '', 'name', LIMITS.nameLength);
  const settings = issues.dict(doc.settings, '', 'settings');
  if (settings && issues.keys(settings, '', 'settings', ['defaultProfileId'])) {
    issues.text(settings.defaultProfileId, '', 'settings.defaultProfileId', LIMITS.idLength);
  }
  const scenes = issues.listOf(doc.scenes, '', 'scenes', LIMITS.scenes, 1);
  const taken = new Set<string>();
  for (let i = 0; scenes && i < scenes.length && !issues.full; i++) {
    checkScene(issues, scenes[i], `scenes[${i}]`, taken);
  }
  const faces = issues.list.length === 0 ? layoutFaceBeats(input as LayoutDoc) : 0;
  if (faces > LIMITS.faceBeatsPerDoc) issues.add('scenes', `hold ${faces} expressions; a layout holds at most ${LIMITS.faceBeatsPerDoc}`);
  if (doc.films !== undefined && !issues.full) checkFilms(issues, doc.films, taken, shotLengths(scenes));
  return issues.list;
}

export function isLayoutDoc(input: unknown): input is LayoutDoc {
  return validateLayoutDoc(input).length === 0;
}
