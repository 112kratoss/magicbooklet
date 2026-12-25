/**
 * The limits and the fixed vocabularies of a layout document.
 *
 * A layout is the scene document of the vendored engine (src/vendor/blockout/). The engine itself
 * checks almost nothing: an unknown rig or gait throws inside it, an Infinity passes, and no list
 * has a cap. Every number here is a bound the operations (layout-ops.ts) hold their input to and
 * the validator (layout-doc-validator.ts) holds a whole document to, so a document that passes can
 * be evaluated, drawn and stored without surprises.
 *
 * This module, like every layout-* module beside it, runs in the browser and on the server: it
 * imports the engine and nothing of Node or the DOM.
 */

import { ACTION_PRESETS } from '@/vendor/blockout/engine/action-presets';
import { ASSET_CATALOG, assetSpec } from '@/vendor/blockout/engine/assets';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { SHOT_SIZES } from '@/vendor/blockout/engine/camera';
import { GAITS } from '@/vendor/blockout/engine/gaits';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';

import type { FaceBeat } from './layout-face';
import { RIGS } from '@/vendor/blockout/engine/rigs';
import type {
  ActorMark,
  AspectId,
  BlockingTake,
  Entity,
  EntityTrack,
  GaitId,
  LightingPresetId,
  ProjectDoc,
  RigId,
  Scene,
  SensorId,
  Shot,
  ShotCamera,
  ShotSizeId,
} from '@/vendor/blockout/engine/types';

import type { FightHit } from './layout-fight';
import type { LayoutEffect } from './layout-effects';
import type { LayoutPresenceSpan } from './layout-presence';

/**
 * A layout document: the engine's project document, held to the rules of layout-doc-validator.ts,
 * with one field of ours on every list of marks. `markSeq` is the highest number that list has
 * ever given a mark, so a mark's id is never given to another mark, whatever was removed since
 * (layout-doc.ts). The engine reads past a field it does not know, so a layout is still a project
 * to every engine function.
 */
export interface LayoutActorMark extends ActorMark {
  /** The blow this mark is the moment of, in a fight (layout-fight.ts). Read by the shot report; the engine reads past it. */
  hit?: FightHit;
  /**
   * Worked out by us, for somebody who lies where they were knocked down, and again at every edit
   * of their marks (`setTrack` in layout-ops.ts): a mark that gets them up in time for the next one
   * (`rises`), or one that tells them to lie there, in the pose they fell into (`lies`).
   */
  fallen?: 'rises' | 'lies';
}
export interface LayoutEntityTrack extends EntityTrack {
  marks: LayoutActorMark[];
  markSeq: number;
  /** What a person does over their marks (layeredJoints in the engine): a face (layout-face.ts). */
  layers?: { face?: FaceBeat[] };
}
export interface LayoutBlockingTake extends Omit<BlockingTake, 'tracks'> {
  tracks: LayoutEntityTrack[];
}
/** The focus goes to `entityId` at `time` and gets there `duration` seconds later (0: at once). Told, never drawn: the clip is sharp throughout. */
export interface LayoutFocusPull {
  time: number;
  entityId: string;
  duration: number;
}
export interface LayoutShotCamera extends ShotCamera {
  markSeq: number;
  /** What is in focus, in time order; before the first it is nobody's to say. Absent: not said. */
  focus?: LayoutFocusPull[];
}
export interface LayoutShot extends Omit<Shot, 'camera'> {
  camera: LayoutShotCamera;
}
export interface LayoutEntity extends Entity {
  /** When it is there (layout-presence.ts). Left out, for the whole shot. */
  presence?: LayoutPresenceSpan[];
}
export interface LayoutScene extends Omit<Scene, 'blocking' | 'shots' | 'entities'> {
  entities: LayoutEntity[];
  /** Fire, smoke, weather (layout-effects.ts). Left out where there are none, and never an empty list. */
  effects?: LayoutEffect[];
  blocking: LayoutBlockingTake[];
  shots: LayoutShot[];
}
/**
 * A film: shots in order, each cut a window of one shot in the shot's own seconds. Its rate and its
 * shape are its first shot's. What it shows frame by frame is layout-film-frames.ts.
 */
export interface LayoutFilmCut {
  shotId: string;
  from: number;
  to: number;
  /** How it comes in, over `s` seconds; without it, a plain cut. A dissolve is laid over the end of the cut before. */
  in?: { kind: LayoutFilmTransition; s: number };
  /** The speed at moments of the shot, straight between them: 0.3 plays at three tenths of life. Without it, life's own. */
  speed?: { at: number; rate: number }[];
}
export interface LayoutFilm {
  id: string;
  name: string;
  cuts: LayoutFilmCut[];
  /** Seconds the end goes to black over. */
  fadeOut?: number;
}
export interface LayoutDoc extends Omit<ProjectDoc, 'scenes'> {
  scenes: LayoutScene[];
  films?: LayoutFilm[];
}

export const LAYOUT_LIMITS = {
  opsPerBatch: 80,
  /**
   * How much of a scene's movement one batch may work out, in marks. Aiming a key at a subject,
   * following one with a camera move and framing one all need to know where that subject is,
   * which costs in proportion to the marks the engine prepares for it: one unit a mark of the
   * subject's track and of what it rides, a unit per entity of the scene, and a little for each
   * moment looked up. An ordinary batch uses a few hundredths of this. The cap is what the worst
   * batch the other caps allow may use before it is refused, whole, at the operation that went
   * over: measured at about a fifth of a second of work on the dev Mac, where the same batch took
   * minutes without it.
   */
  batchWork: 50_000,
  /** The most characters of its caller's own text a refusal repeats in one place, a path, and a message. */
  echoLength: 40,
  issuePathLength: 200,
  issueMessageLength: 300,
  scenes: 8,
  shotsPerScene: 12,
  /** Not counting the environment kit. */
  entitiesPerScene: 40,
  marksPerTrack: 200,
  marksPerOp: 60,
  /** Beats of one person's face, one a second for the longest shot, and of everybody's in a layout: each is looked at in every shot. */
  faceBeats: 60,
  faceBeatsPerDoc: 600,
  cameraMarksPerShot: 100,
  cameraMarksPerOp: 40,
  /** The highest number a mark's id may carry: six digits, the most its id shape holds. */
  markSeqMax: 999_999,
  viaPointsPerMark: 8,
  shotDurationMinS: 0.5,
  shotDurationMaxS: 60,
  labelLength: 40,
  nameLength: 60,
  notesLength: 300,
  idLength: 32,
  /** |x| and |z| an operation may place anything at, metres. */
  coordM: 2000,
  /** Entities may fly (planes, birds) but not sink. */
  entityYMinM: 0,
  entityYMaxM: 1000,
  /** Eye to eye with a toy 4 cm tall. What works a camera's place out keeps it 0.1 m up beside anything larger (`lowestCameraY`). */
  cameraYMinM: 0.002,
  cameraYMaxM: 1000,
  /**
   * |x|, |y| and |z| a stored position may hold, metres. Wider than what an operation may ask
   * for, because an action path or a chase carries its performer on from where it was placed:
   * a car at 40 m/s for a 60 s shot ends 2.4 km away.
   */
  storedCoordM: 5000,
  focalMinMm: 8,
  focalMaxMm: 300,
  /** Times a stand-in's natural size: a coin-sized man to one 178 m tall. */
  scaleMin: 0.02,
  scaleMax: 100,
  /** A size by axis, and the largest anything may be drawn: this far across or along, and this tall. */
  sizeMinM: 0.01,
  sizeMaxM: 2000,
  sizeMaxTallM: 1000,
  /** Solids one built thing is made of. */
  partsPerObject: 24,
  /** A heading an operation may give, degrees either way (two full turns). */
  headingDeg: 720,
  /** A stored angle, radians either way. Camera moves wind their pan through several turns. */
  storedAngleRad: 64,
  /** A stored joint offset, radians either way. The engine's presets stay under 3.2. */
  jointRad: 6.3,
  /**
   * Speed a person or an animal is refused above: this multiple of the engine's top run speed for
   * its asset. Between the flag factor and this one a move is accepted and the shot report flags
   * it; above this one the validator refuses the document.
   */
  hardSpeedFactor: 1.5,
  /** The shot report calls a person or an animal impossibly fast above this multiple. */
  flagSpeedFactor: 1.2,
  /** Speed anything else is refused above, m/s (a fast plane at take-off). */
  hardSpeedAbsoluteMs: 120,
  /**
   * The shortest time a speed is measured over, seconds. The engine's routines and motion presets
   * set pose marks a few hundredths of a second apart, and a 14 cm shift of weight in 8 ms is
   * "19 m/s"; over a quarter of a second it is what it looks like, a shift. So between two marks a
   * person can jump at most 1.5 x 9 m/s x 0.25 s = 3.4 m, however close the marks are in time.
   */
  speedWindowS: 0.25,
  films: 4,
  cutsPerFilm: 40,
  /** The shortest window a cut may have, in seconds of its shot: a frame at 24 a second, near enough. */
  cutMinS: 0.04,
  transitionMinS: 0.04,
  transitionMaxS: 2,
  speedPointsPerCut: 8,
  speedMin: 0.1,
  speedMax: 8,
  /** The longest film, seconds: what one clip may be. */
  filmMaxS: 60,
  /** Longer than this the film's report advises two films, and names the cut to part them at. */
  filmLongS: 45,
  shakesPerShot: 24,
  /** One frame at 24 a second, near enough. */
  shakeMinS: 0.04,
  shakeMaxS: 10,
  focusPullsPerShot: 12,
  focusPullMaxS: 10,
  performers: { dance: 40, fight: 8, chase: 6, car_chase: 12 },
  /** Beats one fight may be directed in: two a second for half a minute. */
  fightBeats: 60,
  /** Fights one batch may set, of any kind: the longest, for eight people, takes about a tenth of a second to work out on a developer's Mac, and three times that on a CI runner. */
  fightsPerBatch: 4,
  /** Times one thing may come and go in a scene. */
  presenceSpans: 4,
  effectsPerScene: 24,
  effectSizeMinM: 0.1,
  effectSizeMaxM: 200,
  effectLengthMinS: 0.1,
  /** How many problems the validator lists before it stops reading a document. */
  issues: 40,
} as const;

/* ------------------------------ the engine's vocabularies ------------------------------ */

export const LAYOUT_ASSET_IDS: ReadonlySet<string> = new Set(ASSET_CATALOG.map((asset) => asset.id));
/** Environment kits: a scene has at most one, set with `set_environment`, never placed or moved. */
export const LAYOUT_KIT_IDS: ReadonlySet<string> = new Set(
  ASSET_CATALOG.filter((asset) => asset.category === 'environment').map((asset) => asset.id),
);
export const LAYOUT_MOTION_PRESET_IDS: ReadonlySet<string> = new Set(MOTION_PRESETS.map((preset) => preset.id));
export const LAYOUT_ACTION_PRESET_IDS: ReadonlySet<string> = new Set(ACTION_PRESETS.map((preset) => preset.id));
export const LAYOUT_CAMERA_MOVE_IDS: ReadonlySet<string> = new Set(CAMERA_MOVE_PRESETS.map((preset) => preset.id));

export const LAYOUT_GAIT_IDS = Object.keys(GAITS) as GaitId[];
export const LAYOUT_RIG_IDS = Object.keys(RIGS) as RigId[];
export const LAYOUT_SHOT_SIZE_IDS = Object.keys(SHOT_SIZES) as ShotSizeId[];
export const LAYOUT_SENSOR_IDS: SensorId[] = ['super16', 'super35', 'fullFrame', 'imax65'];
export const LAYOUT_ASPECT_IDS: AspectId[] = ['16:9', '9:16', '2.39:1', '4:3', '1:1'];
export const LAYOUT_LIGHTING_IDS: LightingPresetId[] = [
  'day',
  'goldenHour',
  'night',
  'interiorWarm',
  'interiorCool',
  'club',
  'middaySky',
  'goldenHourSky',
  'blueHourSky',
];
export const LAYOUT_FPS = [24, 25, 30] as const;
/** How a camera goes through its middle keys, as an operation says it. A document stores `flow`, and nothing for `stops`. */
export const LAYOUT_CAMERA_PATHS = ['flow', 'stops'] as const;
export type LayoutCameraPath = (typeof LAYOUT_CAMERA_PATHS)[number];
/** What a shake of the camera at a moment is like: the jolt of a blow, or the ground trembling. */
export const LAYOUT_SHAKE_FEELS = ['hit', 'rumble'] as const;
export type LayoutShakeFeel = (typeof LAYOUT_SHAKE_FEELS)[number];
/** How a cut of a film comes in, where it is not a plain cut. */
export const LAYOUT_FILM_TRANSITIONS = ['fade', 'dissolve'] as const;
export type LayoutFilmTransition = (typeof LAYOUT_FILM_TRANSITIONS)[number];

/**
 * The joint channels a mark's pose may name: the ones the engine's motion presets use, which are
 * the ones a mannequin can show. A mark's pose comes only from a preset or a routine, never from a
 * caller, so any other key in a stored document was not written by an operation.
 */
export const LAYOUT_JOINT_KEYS: ReadonlySet<string> = new Set([
  ...MOTION_PRESETS.flatMap((preset) => preset.keyframes.flatMap((keyframe) => Object.keys(keyframe.joints))),
  // The whole body's, which a fight writes (layout-mannequin.ts): its tilt, and its height in metres.
  'bodyPitch',
  'bodyLift',
]);

/* --------------------------------------- ids and text --------------------------------------- */

/** Scene, shot and entity ids: a caller chooses them, so they are held to one plain shape. */
export const LAYOUT_ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
/** Names that would shadow an object's own members, or mean something to the operations. */
export const LAYOUT_RESERVED_IDS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'camera',
  'toString',
  'valueOf',
]);

export function isLayoutId(value: unknown): value is string {
  return typeof value === 'string' && LAYOUT_ID_PATTERN.test(value) && !LAYOUT_RESERVED_IDS.has(value);
}

/** Mark ids are derived, never chosen: `<entity id>.m<n>` for a subject's mark, `<shot id>.c<n>` for the camera's. */
export const LAYOUT_ACTOR_MARK_ID_PATTERN = /^([a-z][a-z0-9_-]{0,31})\.m([1-9][0-9]{0,5})$/;
export const LAYOUT_CAMERA_MARK_ID_PATTERN = /^([a-z][a-z0-9_-]{0,31})\.c([1-9][0-9]{0,5})$/;

const CONTROL_OR_MARKUP = /[\u0000-\u001f\u007f<>]/;
// Half of a surrogate pair: a high one with no low one after it, or a low one with no high one
// before it. JSON can carry one ("\ud800") and Postgres refuses it in jsonb.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/;

/**
 * Names, labels and notes are plain text: no control characters, no angle brackets, and text a
 * database can store (no half of a surrogate pair).
 */
export function isLayoutPlainText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= maxLength &&
    !CONTROL_OR_MARKUP.test(value) &&
    !LONE_SURROGATE.test(value)
  );
}

/** What some readers of a text take for the end of a line, beside the control characters. */
const OTHER_LINE_ENDS = /[\u0085\u2028\u2029]/;
const SOMETHING_TO_READ = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** Plain text that goes into a prompt as one line of it: something to read, and nothing that begins another line. */
export function isLayoutPromptText(value: unknown, maxLength: number): value is string {
  return isLayoutPlainText(value, maxLength) && SOMETHING_TO_READ.test(value) && !OTHER_LINE_ENDS.test(value);
}

export const LAYOUT_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** Whether a gait means anything for this: people and animals have one, everything else just moves. */
export function layoutMovesByGait(assetId: string): boolean {
  const { category } = assetSpec(assetId);
  return category === 'people' || category === 'animals';
}

/** The expressions everybody in a layout is given, counted. */
export const layoutFaceBeats = (doc: Pick<LayoutDoc, 'scenes'>): number =>
  doc.scenes.reduce((all, { blocking }) => all + blocking.reduce((some, { tracks }) => some + tracks.reduce((sum, { layers }) => sum + (layers?.face?.length ?? 0), 0), 0), 0);
