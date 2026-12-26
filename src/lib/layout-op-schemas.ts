/**
 * The one fixed list of changes a layout accepts, as schemas (plan decision 1).
 *
 * The editor's gestures, the in-app assistant and an agent's MCP calls all send these and nothing
 * else. An operation names the scene, shot, entity and mark it acts on by id, so none depends on
 * what happens to be selected, and every object is closed: an unknown key is an error, not a
 * guess. Parsing is the first of the three steps of `applyLayoutOps` (layout-ops.ts).
 *
 * What a caller writes in:
 * - Metres. Y is up and the ground is y = 0. For a camera at +Z looking at the origin, +X is
 *   screen-right.
 * - Degrees. Heading 0 faces -Z, and a positive heading turns COUNTER-CLOCKWISE seen from above:
 *   +90 faces -X and -90 faces +X. That is the engine's own rule, `headingOf(dir) = atan2(-x, -z)`.
 *   Upstream's notes to agents state it the other way round; the code and these operations do
 *   not. Camera pan follows the same rule, and tilt above 0 looks up.
 * - Seconds from the start of the shot.
 * The document stores radians; the operations convert.
 */

import { z } from 'zod';

import type { AspectId, GaitId, LightingPresetId, RigId, SensorId, ShotSizeId } from '@/vendor/blockout/engine/types';

import {
  LAYOUT_ACTION_PRESET_IDS,
  LAYOUT_ACTOR_MARK_ID_PATTERN,
  LAYOUT_ASPECT_IDS,
  LAYOUT_ASSET_IDS,
  LAYOUT_CAMERA_PATHS,
  LAYOUT_CAMERA_MARK_ID_PATTERN,
  LAYOUT_CAMERA_MOVE_IDS,
  LAYOUT_COLOR_PATTERN,
  LAYOUT_FILM_TRANSITIONS,
  LAYOUT_SHAKE_FEELS,
  LAYOUT_GAIT_IDS,
  LAYOUT_ID_PATTERN,
  LAYOUT_KIT_IDS,
  LAYOUT_LIGHTING_IDS,
  LAYOUT_LIMITS as LIMITS,
  LAYOUT_MOTION_PRESET_IDS,
  LAYOUT_RESERVED_IDS,
  LAYOUT_RIG_IDS,
  LAYOUT_SENSOR_IDS,
  LAYOUT_SHOT_SIZE_IDS,
  isLayoutPlainText,
  isLayoutPromptText,
} from './layout-doc-limits';
import { LAYOUT_BUILT_ASSET_ID, LAYOUT_SOLID_SHAPES } from './layout-entity-size';
import { CROWD_ARRANGEMENTS, CROWD_COUNT, CROWD_DOINGS, CROWD_SIDE_M, LAYOUT_CROWD_ASSET_ID } from './layout-crowd';
import { LAYOUT_BACKDROPS, LAYOUT_CEILING_M, LAYOUT_SURFACES } from './layout-stages';
import { LAYOUT_RETIRED_ASSETS } from './layout-creatures';
import { FIGHT_MOVE_IDS, FIGHT_OUTCOMES, FIGHT_REGIONS, type FightMoveId } from './layout-fight-moves';
import { FIGHT_PACE } from './layout-fight-routine';
import { LAYOUT_CUES, LAYOUT_CUE_KINDS } from './layout-cues';
import { LAYOUT_LAMPS_PER_SCENE, LAYOUT_LAMP_REACH_M, LAYOUT_LIGHT_SIDES } from './layout-light';
import { LAYOUT_LOOK_WORDS_LENGTH, LAYOUT_PICTURE_ID_PATTERN, LAYOUT_PICTURE_ID_WORDS } from './layout-look';
import { EFFECT_FAMILIES, EFFECT_KIND_IDS, EFFECT_PARTS, type EffectFamily, type LayoutEffectKind } from './layout-effects';
import { FACE_EXPRESSION_IDS } from './layout-face';

/* ------------------------------------- building blocks ------------------------------------- */

const id = z
  .string()
  .regex(LAYOUT_ID_PATTERN, 'ids are 1-32 characters: lowercase letters, digits, "-" or "_", starting with a letter')
  .refine((value) => !LAYOUT_RESERVED_IDS.has(value), 'that id is reserved');

const num = (min: number, max: number) => z.number().min(min).max(max);
const coord = num(-LIMITS.coordM, LIMITS.coordM);
const entityY = num(LIMITS.entityYMinM, LIMITS.entityYMaxM);
const cameraY = num(LIMITS.cameraYMinM, LIMITS.cameraYMaxM);
const heading = num(-LIMITS.headingDeg, LIMITS.headingDeg);
const time = num(0, LIMITS.shotDurationMaxS);
const ease = num(0, 1);
const hold = num(0, LIMITS.shotDurationMaxS);
const focal = num(LIMITS.focalMinMm, LIMITS.focalMaxMm);
const scale = num(LIMITS.scaleMin, LIMITS.scaleMax);
const across = num(LIMITS.sizeMinM, LIMITS.sizeMaxM);
const tall = num(LIMITS.sizeMinM, LIMITS.sizeMaxTallM);
/** A shape's size in metres: across, tall and along. */
const size = z.strictObject({ x: across.optional(), y: tall.optional(), z: across.optional() });
const seed = z
  .number()
  .int()
  .min(0)
  .max(2 ** 31 - 1);
const plainText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => isLayoutPlainText(value, max), 'plain text only (no control characters or angle brackets)');
/** Words a prompt is written with: a line of plain text, with something in it. */
const promptText = (max: number) => plainText(max).refine((value) => isLayoutPromptText(value, max), 'one line of text, not blank');
const color = z.string().regex(LAYOUT_COLOR_PATTERN, 'a colour is "#rrggbb"');
/** One solid of a built thing, from the thing's own middle on the ground: x and z its middle, y its lowest point. */
const part = z.strictObject({
  shape: z.enum(LAYOUT_SOLID_SHAPES),
  size: z.strictObject({ x: across, y: tall, z: across }),
  x: num(-LIMITS.sizeMaxM / 2, LIMITS.sizeMaxM / 2).optional(),
  y: num(0, LIMITS.sizeMaxTallM).optional(),
  z: num(-LIMITS.sizeMaxM / 2, LIMITS.sizeMaxM / 2).optional(),
  turnDeg: z.strictObject({ x: heading.optional(), y: heading.optional(), z: heading.optional() }).optional(),
  color: color.optional(),
});

/** The words of the last part of an id, in small letters and without the s of more than one: "prop.officeChair" is office, chair. */
const wordsOfId = (id: string): string[] =>
  id
    .split('.')
    .at(-1)!
    .replace(/([a-z])([A-Z])/gu, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter(Boolean)
    .map((word) => (word.length > 3 ? word.replace(/s$/u, '') : word));

/** The ids that end as this one does; or, `loosely`, those whose name has every word of it: nothing rather than a far guess. */
function idsLike(value: unknown, ids: readonly string[], loosely: boolean): string[] {
  const words = wordsOfId(String(value));
  if (words.length === 0) return [];
  return ids.filter((id) => (loosely ? words.every((word) => wordsOfId(id).includes(word)) : wordsOfId(id).join('') === words.join(''))).slice(0, 4);
}

const KIT_IDS = [...LAYOUT_KIT_IDS];
/** The two that take more than a place to make. */
const MADE_WITH: Readonly<Record<string, string>> = {
  [LAYOUT_BUILT_ASSET_ID]: 'a built thing is made with build_object',
  [LAYOUT_CROWD_ASSET_ID]: 'a crowd is made with add_crowd',
};
const PLACEABLE_IDS = [...LAYOUT_ASSET_IDS].filter((id) => !LAYOUT_KIT_IDS.has(id) && !Object.hasOwn(MADE_WITH, id) && !Object.hasOwn(LAYOUT_RETIRED_ASSETS, id));
const quoted = (value: unknown): string => JSON.stringify(String(value).slice(0, 60));
const meant = (ids: readonly string[]): string => `did you mean ${ids.map((id) => `"${id}"`).join(' or ')}?`;

/** The last word of a set that is the inside of a thing. */
const INSIDES: ReadonlySet<string> = new Set(['interior', 'cabin']);

/** What an id that cannot be placed is refused with: those it may have been meant for, or where the set of that name goes. */
function notPlaceable(value: unknown): string {
  if (LAYOUT_KIT_IDS.has(String(value))) return 'environment kits are set with set_environment';
  if (Object.hasOwn(MADE_WITH, String(value))) return MADE_WITH[String(value)]!;
  for (const loosely of [false, true]) {
    const like = idsLike(value, PLACEABLE_IDS, loosely);
    if (like.length > 0) return `${quoted(value)} is not an asset id; ${meant(like)}`;
    // The inside of a car is no answer to somebody who wants a car, unless the inside is what they asked for.
    const sets = idsLike(value, KIT_IDS, loosely).filter((id) => {
      const last = wordsOfId(id).at(-1)!;
      return !INSIDES.has(last) || wordsOfId(String(value)).includes(last);
    });
    if (sets.length > 0) return `${quoted(value)} is not an asset id: ${sets.map((id) => `"${id}"`).join(' and ')} ${sets.length === 1 ? 'is a set' : 'are sets'}, which set_environment takes`;
    const made = idsLike(value, Object.keys(MADE_WITH), loosely)[0];
    if (made) return `${quoted(value)} is not an asset id: ${MADE_WITH[made]}`;
  }
  return `${quoted(value)} is not an asset id, and none is like it (use one from the catalogue)`;
}

const placeableAsset = z.string().refine((value) => LAYOUT_ASSET_IDS.has(value) && !LAYOUT_KIT_IDS.has(value) && !Object.hasOwn(MADE_WITH, value), { error: ({ input }) => notPlaceable(input) });
const kitAsset = z.string().refine((value) => LAYOUT_KIT_IDS.has(value), {
  error: ({ input }) => {
    const same = idsLike(input, KIT_IDS, false);
    const like = same.length > 0 ? same : idsLike(input, KIT_IDS, true);
    return `${quoted(input)} is not the id of a set${like.length > 0 ? `; ${meant(like)}` : ', and none is like it (use one from the catalogue)'}`;
  },
});
const gait = z.enum(LAYOUT_GAIT_IDS as [GaitId, ...GaitId[]]);
const shotSize = z.enum(LAYOUT_SHOT_SIZE_IDS as [ShotSizeId, ...ShotSizeId[]]);
const actorMarkId = z.string().regex(LAYOUT_ACTOR_MARK_ID_PATTERN, 'a mark id is "<entity id>.m<number>"');
const cameraMarkId = z.string().regex(LAYOUT_CAMERA_MARK_ID_PATTERN, 'a camera mark id is "<shot id>.c<number>"');

const point = z.strictObject({ x: coord, y: entityY.optional(), z: coord });
const via = z.array(point).max(LIMITS.viaPointsPerMark);

/**
 * How a person or an animal gets to a mark. Optional here, because a schema of the mark alone does
 * not know whose it is: `layout-ops.ts` refuses a person's or an animal's mark without one.
 */
const markGait = gait
  .optional()
  .describe('How a person or an animal gets there: required for them. Leave it out for a vehicle or any other thing, which simply moves.');

const actorMark = z.strictObject({
  time,
  x: coord,
  z: coord,
  y: entityY.optional(),
  gait: markGait,
  holdS: hold.optional(),
  faceHeadingDeg: heading.optional(),
  easeIn: ease.optional(),
  easeOut: ease.optional(),
  via: via.optional(),
});

const lookAt = z.union([
  z.strictObject({ entityId: id }),
  z.strictObject({ x: coord, y: num(0, LIMITS.cameraYMaxM), z: coord }),
]);

const cameraFields = {
  x: coord,
  y: cameraY,
  z: coord,
  panDeg: heading.optional(),
  tiltDeg: num(-90, 90).optional(),
  lookAt: lookAt.optional(),
  rollDeg: num(-90, 90).optional(),
  focalLengthMm: focal.optional(),
  holdS: hold.optional(),
  easeIn: ease.optional(),
  easeOut: ease.optional(),
};

type AimFields = { lookAt?: unknown; panDeg?: number; tiltDeg?: number };
const aimGiven = (mark: AimFields) =>
  mark.lookAt !== undefined || (mark.panDeg !== undefined && mark.tiltDeg !== undefined);
const aimNotBoth = (mark: AimFields) =>
  !(mark.lookAt !== undefined && (mark.panDeg !== undefined || mark.tiltDeg !== undefined));
const AIM_GIVEN = { message: 'give either lookAt or both panDeg and tiltDeg' };
const AIM_NOT_BOTH = { message: 'give lookAt or panDeg/tiltDeg, not both' };

const cameraMark = z
  .strictObject({ time, ...cameraFields })
  .refine(aimGiven, AIM_GIVEN)
  .refine(aimNotBoth, AIM_NOT_BOTH);

/** A static camera: a key without a time, because it is the whole shot. */
const staticCamera = z.strictObject(cameraFields).refine(aimGiven, AIM_GIVEN).refine(aimNotBoth, AIM_NOT_BOTH);

/** One beat of a fight: at atS this fighter's move arrives at that one, and this comes of it. */
const fightBeat = z.strictObject({
  atS: time,
  by: id,
  on: id,
  move: z.enum(FIGHT_MOVE_IDS as [FightMoveId, ...FightMoveId[]]),
  at: z.enum(FIGHT_REGIONS).optional(),
  outcome: z.enum(FIGHT_OUTCOMES).optional(),
});

/** How fast a ready-made fight is. */
const fightPace = num(FIGHT_PACE.least, FIGHT_PACE.most);

const routineKind = z.enum(['dance', 'fight', 'chase', 'car_chase']);

/** One beat of a face: this expression is reached at atS and lasts until the next beat. */
const faceBeat = z.strictObject({
  atS: time,
  // Listed, so that whoever writes one is told all of them, and a wrong one is refused with them.
  expression: z.enum([...FACE_EXPRESSION_IDS] as [string, ...string[]]),
  strength: num(0, 1).optional(),
  overS: num(0, 10).optional(),
  headTurnDeg: num(-80, 80).optional(),
  headNodDeg: num(-45, 45).optional(),
  headTiltDeg: num(-35, 35).optional(),
});

/** One cut of a film: a window of a shot, in the shot's own seconds. */
const filmCut = z.strictObject({
  shotId: id,
  fromS: time.optional(),
  toS: time.optional(),
  in: z
    .strictObject({ kind: z.enum(LAYOUT_FILM_TRANSITIONS), s: num(LIMITS.transitionMinS, LIMITS.transitionMaxS) })
    .optional()
    .describe('Left out: a plain cut.'),
  speed: z
    .union([
      num(LIMITS.speedMin, LIMITS.speedMax),
      z
        .array(z.strictObject({ atS: time, rate: num(LIMITS.speedMin, LIMITS.speedMax) }))
        .min(1)
        .max(LIMITS.speedPointsPerCut),
    ])
    .optional()
    .describe('1 is life. One number for the whole cut, or the speed at moments of the shot, straight between them.'),
});

/** True when an update names at least one thing to change. */
const changesSomething = (op: Record<string, unknown>, fields: readonly string[]) =>
  fields.some((field) => op[field] !== undefined);
const NOTHING_TO_CHANGE = 'nothing to change';

/** One of a shot's cues, by its id: a new id adds one (kind, atS and text are then required), an id there is changes it. */
const cue = z.strictObject({
  cueId: id,
  kind: z.enum(LAYOUT_CUE_KINDS).optional(),
  atS: time.optional(),
  lengthS: z.union([num(LAYOUT_CUES.shortestS, LIMITS.shotDurationMaxS), z.null()]).optional(),
  by: z.union([id, z.null()]).optional(),
  text: promptText(LAYOUT_CUES.textLength).optional(),
  delivery: z.union([promptText(LAYOUT_CUES.deliveryLength), z.null()]).optional(),
});

/** One of a scene's lamps, by its id: a new id adds one (x, y and z are then required), an id there is changes it. */
const lamp = z.strictObject({
  lampId: id,
  x: coord.optional(),
  y: num(0, LAYOUT_LAMP_REACH_M).optional(),
  z: coord.optional(),
  color: color.optional(),
  level: num(0, 1).optional(),
  on: z.union([id, z.null()]).optional(),
});

const MOVE_FIELDS = ['x', 'y', 'z', 'headingDeg', 'scale', 'heightM', 'size'] as const;
/** The three ways to say how large a thing is; two of them could disagree. */
const sizedOnce = (op: { scale?: unknown; heightM?: unknown; size?: unknown }) =>
  [op.scale, op.heightM, op.size].filter((given) => given !== undefined).length <= 1;
const SIZED_ONCE = { message: 'give one of scale, heightM or size, not two' };
const MARK_FIELDS = ['time', 'x', 'z', 'y', 'gait', 'holdS', 'faceHeadingDeg', 'easeIn', 'easeOut', 'via'] as const;
const CAMERA_MARK_FIELDS = [
  'time',
  'x',
  'y',
  'z',
  'panDeg',
  'tiltDeg',
  'lookAt',
  'rollDeg',
  'focalLengthMm',
  'holdS',
  'easeIn',
  'easeOut',
] as const;
/** A stay of something that comes and goes: from a second, to a second. */
const presenceSpan = z.strictObject({
  fromS: time.optional(),
  toS: time.optional(),
  fadeInS: time.optional(),
  fadeOutS: time.optional(),
});
/** Where an effect is: on somebody, whom it follows, or at a point. */
const effectAt = z.union([z.strictObject({ entityId: id, part: z.enum(EFFECT_PARTS).optional() }), point]);
const EFFECT_FAMILY_IDS = Object.keys(EFFECT_FAMILIES) as [EffectFamily, ...EffectFamily[]];
const EFFECT_FIELDS = ['kind', 'at', 'to', 'onBlow', 'family', 'startS', 'lengthS', 'sizeM', 'strength', 'seed'] as const;
const SHOT_FIELDS = ['name', 'durationS', 'fps', 'aspect', 'notes'] as const;
const CAMERA_OPTION_FIELDS = ['sensor', 'rig', 'rigIntensity', 'mountEntityId', 'path'] as const;

/* ---------------------------------------- operations ---------------------------------------- */

export const LAYOUT_OPS = {
  create_scene: z.strictObject({
    op: z.literal('create_scene'),
    sceneId: id,
    shotId: id,
    name: plainText(LIMITS.nameLength).optional(),
  }),
  reset_scene: z.strictObject({ op: z.literal('reset_scene'), sceneId: id }),
  set_environment: z.strictObject({
    op: z.literal('set_environment'),
    sceneId: id,
    kit: z.union([kitAsset, z.literal('none')]).optional(),
    lighting: z.enum(LAYOUT_LIGHTING_IDS as [LightingPresetId, ...LightingPresetId[]]).optional(),
    sunAzimuthDeg: num(-360, 360).optional(),
    sunElevationDeg: num(-10, 90).optional(),
    fog: num(0, 1).optional(),
    widthM: num(1, 4000).optional(),
    depthM: num(1, 4000).optional(),
    heightM: num(LAYOUT_CEILING_M.least, LAYOUT_CEILING_M.most).optional(),
    surface: z.enum(LAYOUT_SURFACES).optional(),
    backdrop: z.enum(LAYOUT_BACKDROPS).optional(),
  }),
  add_entity: z.strictObject({
    op: z.literal('add_entity'),
    sceneId: id,
    entityId: id,
    assetId: placeableAsset,
    x: coord,
    z: coord,
    y: entityY.optional(),
    headingDeg: heading.optional(),
    scale: scale.optional(),
    label: plainText(LIMITS.labelLength).optional(),
    color: color.optional(),
    heightM: tall.optional(),
    size: size.optional(),
  }).refine(sizedOnce, SIZED_ONCE),
  build_object: z.strictObject({
    op: z.literal('build_object'),
    sceneId: id,
    entityId: id,
    x: coord,
    z: coord,
    y: entityY.optional(),
    headingDeg: heading.optional(),
    label: plainText(LIMITS.labelLength).optional(),
    color: color.optional(),
    parts: z.array(part).min(1).max(LIMITS.partsPerObject),
    scale: scale.optional(),
  }),
  add_crowd: z.strictObject({
    op: z.literal('add_crowd'),
    sceneId: id,
    entityId: id,
    x: coord,
    z: coord,
    y: entityY.optional(),
    headingDeg: heading.optional(),
    label: plainText(LIMITS.labelLength).optional(),
    color: color.optional(),
    count: z.number().int().min(CROWD_COUNT.least).max(CROWD_COUNT.most).optional(),
    arrangement: z.enum(CROWD_ARRANGEMENTS).optional(),
    widthM: num(CROWD_SIDE_M.least, CROWD_SIDE_M.most).optional(),
    depthM: num(CROWD_SIDE_M.least, CROWD_SIDE_M.most).optional(),
    doing: z.enum(CROWD_DOINGS).optional(),
  }),
  move_entity: z
    .strictObject({
      op: z.literal('move_entity'),
      entityId: id,
      x: coord.optional(),
      z: coord.optional(),
      y: entityY.optional(),
      headingDeg: heading.optional(),
      scale: scale.optional(),
      heightM: tall.optional(),
      size: size.optional(),
    })
    .refine((op) => changesSomething(op, MOVE_FIELDS), NOTHING_TO_CHANGE)
    .refine(sizedOnce, SIZED_ONCE),
  set_label: z.strictObject({
    op: z.literal('set_label'),
    entityId: id,
    label: z.union([plainText(LIMITS.labelLength), z.null()]),
    color: color.optional(),
  }),
  remove_entity: z.strictObject({ op: z.literal('remove_entity'), entityId: id }),
  attach_entity: z.strictObject({ op: z.literal('attach_entity'), entityId: id, parentId: z.union([id, z.null()]) }),
  add_mark: z.strictObject({ op: z.literal('add_mark'), shotId: id, entityId: id, mark: actorMark }),
  update_mark: z
    .strictObject({
      op: z.literal('update_mark'),
      shotId: id,
      entityId: id,
      markId: actorMarkId,
      time: time.optional(),
      x: coord.optional(),
      z: coord.optional(),
      y: entityY.optional(),
      gait: gait.optional().describe('For a person or an animal. Leave it out for a vehicle or any other thing.'),
      holdS: hold.optional(),
      /** null lets the entity keep the heading it arrived with. */
      faceHeadingDeg: z.union([heading, z.null()]).optional(),
      easeIn: ease.optional(),
      easeOut: ease.optional(),
      /** null or [] makes the path to this mark straight again. */
      via: z.union([via, z.null()]).optional(),
    })
    .refine((op) => changesSomething(op, MARK_FIELDS), NOTHING_TO_CHANGE),
  remove_mark: z.strictObject({ op: z.literal('remove_mark'), shotId: id, entityId: id, markId: actorMarkId }),
  set_marks: z.strictObject({
    op: z.literal('set_marks'),
    shotId: id,
    entityId: id,
    marks: z.array(actorMark).max(LIMITS.marksPerOp),
  }),
  shift_marks: z.strictObject({
    op: z.literal('shift_marks'),
    shotId: id,
    entityId: id,
    byS: num(-LIMITS.shotDurationMaxS, LIMITS.shotDurationMaxS),
    fromS: time.optional(),
  }),
  apply_motion_preset: z.strictObject({
    op: z.literal('apply_motion_preset'),
    shotId: id,
    entityIds: z.array(id).min(1).max(LIMITS.entitiesPerScene),
    presetId: z.string().refine((value) => LAYOUT_MOTION_PRESET_IDS.has(value), 'unknown motion preset id'),
    startS: time.optional(),
  }),
  apply_action_preset: z.strictObject({
    op: z.literal('apply_action_preset'),
    shotId: id,
    entityId: id,
    presetId: z.string().refine((value) => LAYOUT_ACTION_PRESET_IDS.has(value), 'unknown action preset id'),
  }),
  perform_face: z.strictObject({
    op: z.literal('perform_face'),
    shotId: id,
    entityId: id,
    beats: z.array(faceBeat).max(LIMITS.faceBeats, `one person is given at most ${LIMITS.faceBeats} expressions; leave some out`),
  }),
  give_face: z.strictObject({ op: z.literal('give_face'), entityId: id }),
  stage_routine: z.strictObject({
    op: z.literal('stage_routine'),
    shotId: id,
    kind: routineKind,
    performers: z.number().int().min(1).max(LIMITS.entitiesPerScene),
    idPrefix: id,
    x: coord,
    z: coord,
    headingDeg: heading.optional(),
    style: z.string().max(32).optional(),
    formation: z.enum(['line', 'twoRows', 'vShape', 'circle', 'diamond']).optional(),
    ending: z.string().max(32).optional(),
    bpm: num(60, 200).optional(),
    canon: z.boolean().optional(),
    mirror: z.boolean().optional(),
    formationChange: z.boolean().optional(),
    hitsPerSecond: fightPace.optional(),
    seed: seed.optional(),
    labels: z.array(plainText(LIMITS.labelLength)).max(LIMITS.entitiesPerScene).optional(),
  }),
  choreograph_entities: z.strictObject({
    op: z.literal('choreograph_entities'),
    shotId: id,
    entityIds: z.array(id).min(1).max(LIMITS.performers.dance),
    kind: z.enum(['dance', 'fight', 'chase']),
    style: z.string().max(32).optional(),
    ending: z.string().max(32).optional(),
    bpm: num(60, 200).optional(),
    hitsPerSecond: fightPace.optional(),
    seed: seed.optional(),
  }),
  perform_fight: z.strictObject({
    op: z.literal('perform_fight'),
    shotId: id,
    beats: z.array(fightBeat).min(1).max(LIMITS.fightBeats),
  }),
  create_shot: z.strictObject({
    op: z.literal('create_shot'),
    sceneId: id,
    shotId: id,
    name: plainText(LIMITS.nameLength).optional(),
    durationS: num(LIMITS.shotDurationMinS, LIMITS.shotDurationMaxS).optional(),
    copyCameraFrom: id.optional(),
  }),
  update_shot: z
    .strictObject({
      op: z.literal('update_shot'),
      shotId: id,
      name: plainText(LIMITS.nameLength).optional(),
      durationS: num(LIMITS.shotDurationMinS, LIMITS.shotDurationMaxS).optional(),
      fps: z.union([z.literal(24), z.literal(25), z.literal(30)]).optional(),
      aspect: z.enum(LAYOUT_ASPECT_IDS as [AspectId, ...AspectId[]]).optional(),
      notes: z.union([plainText(LIMITS.notesLength), z.null()]).optional(),
    })
    .refine((op) => changesSomething(op, SHOT_FIELDS), NOTHING_TO_CHANGE),
  delete_shot: z.strictObject({ op: z.literal('delete_shot'), shotId: id }),
  set_camera: z.strictObject({ op: z.literal('set_camera'), shotId: id, mark: staticCamera }),
  add_camera_mark: z.strictObject({ op: z.literal('add_camera_mark'), shotId: id, mark: cameraMark }),
  update_camera_mark: z
    .strictObject({
      op: z.literal('update_camera_mark'),
      shotId: id,
      markId: cameraMarkId,
      time: time.optional(),
      x: coord.optional(),
      y: cameraY.optional(),
      z: coord.optional(),
      panDeg: heading.optional(),
      tiltDeg: num(-90, 90).optional(),
      lookAt: lookAt.optional(),
      rollDeg: num(-90, 90).optional(),
      focalLengthMm: focal.optional(),
      holdS: hold.optional(),
      easeIn: ease.optional(),
      easeOut: ease.optional(),
    })
    .refine((op) => changesSomething(op, CAMERA_MARK_FIELDS), NOTHING_TO_CHANGE)
    .refine(aimNotBoth, AIM_NOT_BOTH),
  remove_camera_mark: z.strictObject({ op: z.literal('remove_camera_mark'), shotId: id, markId: cameraMarkId }),
  set_camera_marks: z.strictObject({
    op: z.literal('set_camera_marks'),
    shotId: id,
    marks: z.array(cameraMark).max(LIMITS.cameraMarksPerOp),
  }),
  set_camera_options: z
    .strictObject({
      op: z.literal('set_camera_options'),
      shotId: id,
      sensor: z.enum(LAYOUT_SENSOR_IDS as [SensorId, ...SensorId[]]).optional(),
      rig: z.enum(LAYOUT_RIG_IDS as [RigId, ...RigId[]]).optional(),
      rigIntensity: num(0, 1).optional(),
      mountEntityId: z.union([id, z.null()]).optional(),
      path: z.enum(LAYOUT_CAMERA_PATHS).optional(),
    })
    .refine((op) => changesSomething(op, CAMERA_OPTION_FIELDS), NOTHING_TO_CHANGE),
  set_camera_shakes: z.strictObject({
    op: z.literal('set_camera_shakes'),
    shotId: id,
    shakes: z
      .array(
        z.strictObject({
          atS: num(0, LIMITS.shotDurationMaxS),
          durationS: num(LIMITS.shakeMinS, LIMITS.shakeMaxS).optional(),
          strength: num(0, 1).optional(),
          feel: z.enum(LAYOUT_SHAKE_FEELS).optional(),
        }),
      )
      .max(LIMITS.shakesPerShot)
      .nullable(),
  }),
  set_focus: z.strictObject({
    op: z.literal('set_focus'),
    shotId: id,
    pulls: z
      .array(z.strictObject({ atS: num(0, LIMITS.shotDurationMaxS), on: id, overS: num(0, LIMITS.focusPullMaxS).optional() }))
      .max(LIMITS.focusPullsPerShot),
  }),
  apply_camera_move: z.strictObject({
    op: z.literal('apply_camera_move'),
    shotId: id,
    presetId: z.string().refine((value) => LAYOUT_CAMERA_MOVE_IDS.has(value), 'unknown camera move id'),
    subjectId: id,
    fromS: time.optional(),
    toS: time.optional(),
  }),
  aim_lock: z.strictObject({ op: z.literal('aim_lock'), shotId: id, subjectId: z.union([id, z.null()]) }),
  frame_subject: z.strictObject({
    op: z.literal('frame_subject'),
    shotId: id,
    subjectIds: z.array(id).min(1).max(6),
    size: shotSize.optional(),
    angle: z
      .enum([
        'front',
        'three_quarter_left',
        'three_quarter_right',
        'left',
        'right',
        'back',
        'over_shoulder',
        'top_down',
      ])
      .optional(),
    height: z.enum(['eye', 'low', 'high']).optional(),
    atS: time.optional(),
    focalLengthMm: focal.optional(),
    mode: z.enum(['replace', 'add_mark']).optional(),
  }),
  set_light: z
    .strictObject({
      op: z.literal('set_light'),
      sceneId: id,
      from: z.union([z.strictObject({ shotId: id, side: z.enum(LAYOUT_LIGHT_SIDES) }), z.strictObject({ headingDeg: heading })]).optional(),
      elevationDeg: num(-10, 90).optional(),
      color: z.union([color, z.literal('preset')]).optional(),
      lamps: z.array(lamp).min(1).max(LAYOUT_LAMPS_PER_SCENE).optional(),
      removeLamps: z.array(id).min(1).max(LAYOUT_LAMPS_PER_SCENE).optional(),
    })
    .refine((op) => changesSomething(op, ['from', 'elevationDeg', 'color', 'lamps', 'removeLamps']), NOTHING_TO_CHANGE),
  set_cues: z
    .strictObject({
      op: z.literal('set_cues'),
      shotId: id,
      cues: z.array(cue).min(1).max(LAYOUT_CUES.perShot).optional(),
      remove: z.array(id).min(1).max(LAYOUT_CUES.perShot).optional(),
    })
    .refine((op) => changesSomething(op, ['cues', 'remove']), NOTHING_TO_CHANGE),
  set_look: z
    .strictObject({
      op: z.literal('set_look'),
      entityId: id.optional(),
      sceneId: id.optional(),
      words: z.union([promptText(LAYOUT_LOOK_WORDS_LENGTH), z.null()]).optional(),
      generationId: z.union([z.string().regex(LAYOUT_PICTURE_ID_PATTERN, LAYOUT_PICTURE_ID_WORDS), z.null()]).optional(),
    })
    .refine((op) => (op.entityId === undefined) !== (op.sceneId === undefined), 'give entityId, or sceneId for the place, and not both')
    .refine((op) => changesSomething(op, ['words', 'generationId']), NOTHING_TO_CHANGE),
  set_presence: z.strictObject({
    op: z.literal('set_presence'),
    entityId: id,
    spans: z.array(presenceSpan).max(LIMITS.presenceSpans),
  }),
  set_effect: z
    .strictObject({
      op: z.literal('set_effect'),
      sceneId: id.optional(),
      effectId: id,
      kind: z.enum(EFFECT_KIND_IDS as [LayoutEffectKind, ...LayoutEffectKind[]]).optional(),
      at: effectAt.optional(),
      /** Where it goes. null takes it away from a kind that need not go anywhere. */
      to: z.union([...effectAt.options, z.null()]).optional(),
      /** In place of at and startS: the blow of this fighter that lands nearest atS, or their first. */
      onBlow: z.strictObject({ by: id, atS: time.optional() }).optional(),
      family: z.enum(EFFECT_FAMILY_IDS).optional(),
      startS: time.optional(),
      /** null lets it run to the end of the shot. */
      lengthS: z.union([num(LIMITS.effectLengthMinS, LIMITS.shotDurationMaxS), z.null()]).optional(),
      sizeM: num(LIMITS.effectSizeMinM, LIMITS.effectSizeMaxM).optional(),
      strength: num(0, 1).optional(),
      seed: seed.optional(),
    })
    .refine((op) => changesSomething(op, EFFECT_FIELDS), NOTHING_TO_CHANGE),
  set_film: z.strictObject({
    op: z.literal('set_film'),
    filmId: id,
    name: plainText(LIMITS.nameLength).optional(),
    aspect: z.enum(LAYOUT_ASPECT_IDS as [AspectId, ...AspectId[]]).optional(),
    fps: z.union([z.literal(24), z.literal(25), z.literal(30)]).optional(),
    cuts: z.array(filmCut).max(LIMITS.cutsPerFilm),
    fadeOutS: num(LIMITS.transitionMinS, LIMITS.transitionMaxS).optional(),
  }),
} as const;

export type LayoutOpName = keyof typeof LAYOUT_OPS;
export const LAYOUT_OP_NAMES = Object.keys(LAYOUT_OPS) as LayoutOpName[];
export type LayoutOpOf<K extends LayoutOpName> = z.output<(typeof LAYOUT_OPS)[K]>;
export type LayoutOp = { [K in LayoutOpName]: LayoutOpOf<K> }[LayoutOpName];
export type LayoutActorMarkInput = z.output<typeof actorMark>;
export type LayoutCameraMarkInput = z.output<typeof cameraMark>;

/** One line per operation: what it does. The assistant's prompt and an agent's tool list are built from these. */
export const LAYOUT_OP_DOCS: Record<LayoutOpName, string> = {
  create_scene: 'new scene with one empty master take and one 8 s shot, in the shape and rate the others have (else 16:9 at 24 fps)',
  reset_scene: 'empty the scene, its cues, light and look too; shots stay, their cameras are cleared',
  set_environment: 'set the environment kit (an env.* asset, or "none"), lighting, sun and fog',
  add_entity: 'place a catalogue asset; label = the name shown in reports (give people names)',
  build_object: 'make a thing no catalogue asset is like (a spaceship, a throne, a gate) from simple solids; sent again for the same id, it rebuilds it and keeps its marks',
  add_crowd: '2 to 600 simple people as one thing: an audience, an army; sent again for the same id, it changes that crowd and keeps its marks',
  move_entity: 'move or turn an entity; its marks move with it by the same offset, a ready-made motion turns with it, and a rider moves on what it rides',
  set_label: "set or clear an entity's label",
  remove_entity: 'delete an entity, its marks, lines and lamps, the effects on it and any camera aim on it, or delete an effect by its id; a camera that rode it stays where it was, on sticks',
  attach_entity: 'make an entity ride another (driver in a car); null detaches',
  add_mark:
    'add one blocking mark (be at x,z at time; a person or an animal arrives with gait); replaces a mark at the same time. Shots of a scene share their marks, so the time must be inside every shot of the scene',
  update_mark: 'change one mark by its id: its time, place, gait, hold, facing, easing or path; the id stays',
  remove_mark:
    "delete one mark by its id; the mark at 0 s is the entity's start, and removing it puts the start back where the entity stands",
  set_marks: "replace an entity's whole list of marks ([] clears it)",
  shift_marks: "move an entity's marks later (+) or earlier (-) by byS seconds, those at or after fromS",
  apply_motion_preset: 'people perform a motion preset in place (replaces their marks)',
  apply_action_preset: 'an entity follows an action path from where it stands (replaces its marks)',
  perform_face:
    'a stand-in with a face acts with it, over whatever its marks have it do: each expression is reached at atS and lasts until the next (replaces its earlier beats, [] clears them; its marks stay)',
  give_face: 'turn a person who has no face into a person.actor of the same height, who has one: marks, lines, label and place stay',
  stage_routine: 'spawn performers that dance, fight or chase (or cars in a car chase) for the whole shot',
  choreograph_entities:
    'give existing people a dance, fight or chase routine; someone standing too far from it to be there at once runs to it first',
  perform_fight:
    'people who are in the scene fight, blow by blow: at atS the move of "by" arrives at "on", and outcome is what comes of it. Distance, footwork, facing, the reaction and the guard between are worked out (replaces the marks of everyone named)',
  create_shot: "new shot in a scene (shares the scene's blocking; its own camera)",
  update_shot: "set the shot's duration, fps, aspect, name or notes (null clears them); a shot is not cut shorter than the marks it films",
  delete_shot: 'delete a shot (not the last one of a scene)',
  set_camera: 'one static camera for the whole shot (replaces camera marks)',
  add_camera_mark: 'add one camera key (position, aim, lens at a time); replaces a key at the same time',
  update_camera_mark:
    'change one camera key by its id: its time, position, aim, roll, lens, hold or easing; the id stays',
  remove_camera_mark: 'delete one camera key by its id',
  set_camera_marks: "replace the shot's camera keys ([] clears)",
  set_camera_options:
    'sensor, rig (sticks, dolly, steadicam, handheld, crane, drone, carMount), rig shake, and mountEntityId, the vehicle a carMount camera rides (kept only on that rig). Changing the rig or the vehicle leaves the camera where it is. On carMount, the x, y, z of a camera key are offsets from the vehicle. path: flow, as new shots have, halts only at a key with holdS; stops halts at every key',
  set_camera_shakes: 'shake the camera at moments of the shot (replaces its shakes; [] is no shaking at all)',
  set_focus: 'who is in focus, from when (replaces the list; [] clears it)',
  apply_camera_move: 'a camera-move preset built around a subject, over the whole shot or from fromS to toS (replaces the keys there)',
  aim_lock: 'keep the camera pointed at a subject, well framed whatever its keys say; null turns it off',
  frame_subject:
    'place the camera to frame subjects at a shot size, angle and height (replace keys, or add a key at atS); an aim lock on the shot is kept where it is on the one subject framed and the angle is not top_down, else let go',
  set_light: 'where the main light comes from, its height and colour, and up to four lamps',
  set_cues: 'what is heard in a shot: lines of dialogue, sounds and music, each at a time of the shot',
  set_look: 'how a subject, or the place, is to look in the finished shot: in words, by one of the creator\'s own pictures, or both',
  set_presence: 'when an entity is there: it appears, fades and is gone at set times ([] = always there)',
  set_effect: 'make an effect, or change the fields sent of the one with that id',
  set_film: 'cut shots into one film, in order, with slow motion and transitions; cuts [] removes the film',
};
