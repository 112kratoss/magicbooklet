/**
 * What a shot shows of the faces performed in it: each expression with its time, and the best view the
 * camera has of it while it is worn. A face is a small thing in a wide shot and nothing at all from
 * behind, and the picture is the only place that shows, so the report says it.
 */

import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { entityHeight } from '@/vendor/blockout/engine/assets';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { CameraState, EntityState, ShotSizeId, V3 } from '@/vendor/blockout/engine/types';

import type { LayoutScene, LayoutShot } from './layout-doc-limits';
import { isFaceHeadJoint, type FaceBeat } from './layout-face';
import { ridesWith } from './layout-lean-scene';
import { drawnPerson } from './layout-drawn-head';
import { fromHead, hasMannequinRig, type StagedBody } from './layout-mannequin';
import { isPresentAt } from './layout-presence';
import type { LayoutReportLines } from './layout-report-lines';

/**
 * How a face is had: a turned one still reads, one from behind or out of the frame does not. One that
 * was not looked at, because the scene has too many, may be any of these: it is never told as unseen.
 */
export type FaceSeen = 'front' | 'three-quarter' | 'profile' | 'behind' | 'out' | 'not-looked-at';

export interface LayoutShotFace {
  /** The second the expression is reached, and the one it is worn until: the next begins, or the shot ends. */
  t: number;
  until: number;
  who: string;
  expression: string;
  /** Left out at full strength. */
  strength?: number;
  /** How far the head is turned, nodded and tilted with it, radians, where it is. */
  head: Readonly<Record<string, number>>;
  /** The best view the shot has of it while it is worn. */
  seen: FaceSeen;
  /** The shot size of that view, where it is in the frame. */
  size?: ShotSizeId;
  /** They lie on their face then, which no camera can show. */
  faceDown?: true;
  /** The head itself is out of the frame at `t`, so a turn it makes then is not seen. */
  headOut?: true;
  /** The second that view begins, where it is later than `t`. */
  bestFrom?: number;
  /** The second it is first in the frame and not from behind, where that is later than `t`. */
  shownFrom?: number;
}

/** The view's own measures, handed in: this module is read by the report and does not read it. */
export interface ViewMeasures {
  project(camera: CameraState, aspect: number, point: { x: number; y: number; z: number }): { x: number; y: number; depth: number };
  sizeOf(camera: CameraState, state: EntityState, heightM: number): ShotSizeId;
}

const DEG = 180 / Math.PI;
/** Seen from this far above or below, degrees, a head is its crown or its chin. */
const ONLY_CROWN_OR_CHIN = 65;
/** Shot sizes at which a face is large enough to be read. */
const READABLE: ReadonlySet<ShotSizeId> = new Set<ShotSizeId>(['MS', 'MCU', 'CU', 'ECU']);
const SEEN_BEST_FIRST: readonly FaceSeen[] = ['front', 'three-quarter', 'profile', 'behind', 'out', 'not-looked-at'];
const SIZE_BEST_FIRST: readonly ShotSizeId[] = ['ECU', 'CU', 'MCU', 'MS', 'FS', 'WS', 'EWS'];
/** An expression is looked at this often while it is worn, seconds, at the same seconds for everybody. */
const LOOK_EVERY_S = 0.5;

/**
 * What all the looks of one report, or one prompt, may come to: a look at a face is one, and so are
 * five tracks of marks gone through for a moment, or five cameras. It is counted before it is done, so
 * a scene of forty who all ride one another, filmed by twelve cameras that follow them, holds nobody up.
 */
const MOST_LOOKS = 100_000;
const PER_LOOK = 5;

const inView = (seen: FaceSeen): boolean => seen !== 'behind' && seen !== 'out' && seen !== 'not-looked-at';

export const faceIsRead = ({ size, seen }: Pick<LayoutShotFace, 'size' | 'seen'>): boolean => size !== undefined && READABLE.has(size) && inView(seen);

/** A head large enough for its turn to be seen, whichever way the face looks. */
export const headIsRead = ({ size, headOut }: Pick<LayoutShotFace, 'size' | 'headOut'>): boolean => size !== undefined && READABLE.has(size) && !headOut;

/** Lower is better: one that is read, then one more from the front, then a larger one. */
const rank = (view: Pick<LayoutShotFace, 'size' | 'seen'>): number =>
  (faceIsRead(view) ? 0 : 100) + SEEN_BEST_FIRST.indexOf(view.seen) * 10 + (view.size ? SIZE_BEST_FIRST.indexOf(view.size) : 9);

export const bestFace = (faces: readonly LayoutShotFace[]): LayoutShotFace | undefined =>
  faces.reduce<LayoutShotFace | undefined>((best, face) => (best && rank(best) <= rank(face) ? best : face), undefined);

const round = (t: number): number => Math.round(t * 1000) / 1000;

interface Head {
  body: StagedBody;
  at: V3;
  /** Between its eyes and its mouth. */
  face: V3;
  faceDown: boolean;
  /** Somebody of the same height who reaches to the middle of it: a head is as large as they are there. */
  standing: EntityState;
}

interface Performer {
  id: string;
  beats: readonly FaceBeat[];
  heightM: number;
  /** Those they ride and those who ride them: one is where the others take them. */
  together: Together;
  headAt(t: number): Head | null;
}

/** Entities that ride one another, however long the chain. Each moment of theirs is worked out once, for whoever asks. */
interface Together {
  tracks: number;
  at: Kept<EntityState[]>;
}

interface Kept<Value> {
  (t: number): Value;
  has(t: number): boolean;
}

/** The moment `t` of a shot, worked out once however often it is asked for. */
function once<Value>(work: (t: number) => Value): Kept<Value> {
  const done = new Map<number, Value>();
  const kept = (t: number): Value => {
    if (!done.has(t)) done.set(t, work(t));
    return done.get(t)!;
  };
  return Object.assign(kept, { has: (t: number) => done.has(t) });
}

interface Filmed {
  /** Those its camera follows or is mounted on. */
  follows: readonly Together[];
  at: Kept<CameraState>;
  /** The expressions looked at in it: a report asks for them for its warnings and again for its line. */
  faces: Map<FaceBeat, LayoutShotFace>;
}

/** The seconds an expression is looked at: where it is reached, each half second it is worn, and its last. */
function looksAt(from: number, until: number): number[] {
  const looks = [from];
  for (let t = from, step = Math.floor(from / LOOK_EVERY_S) + 1; t < until; step++) looks.push((t = Math.min(step * LOOK_EVERY_S, until)));
  return looks;
}

/**
 * The faces performed in a scene, and how its shots have them.
 *
 * The shots of a scene film one performance, so where everybody is, is worked out once for them all,
 * and of nobody the faces and the cameras do not depend on; what a shot adds is its camera. A report on
 * one shot may have to look at every other, and asks them all of one of these.
 */
export class SceneFaces {
  private readonly shots = new Map<LayoutShot, Filmed>();
  private readonly riders = new Map<string, Together>();
  private people: Performer[] | null = null;
  private looked = 0;
  /** Once there was too much to look at, nothing after it is looked at either: what was, is the first of them. */
  private stopped = false;

  /** `built`: an evaluator of the same scene, whose paths are used again. */
  constructor(
    private readonly scene: LayoutScene,
    private readonly measures: ViewMeasures,
    private readonly built?: ShotEvaluator,
  ) {}

  /** Every expression reached within the shot, in time order. `from` is where a cut of a film begins: what the camera saw of a face before it is in no picture of the cut. */
  in(shot: LayoutShot, from = 0): LayoutShotFace[] {
    return this.performers()
      .flatMap((person) => person.beats.map((beat, index) => ({ person, beat, index })))
      .filter(({ beat }) => beat.time <= shot.duration + 1e-9)
      .sort((a, b) => a.beat.time - b.beat.time)
      .map(({ person, index }) => (from > 0 ? this.look(person, index, shot, this.filmedBy(shot), from) : this.of(person, index, shot)));
  }

  /** Whether another shot shows one of the person's expressions well enough to be read, or may, not having been looked at. */
  mayBeReadElsewhere(who: string, shot: LayoutShot): boolean {
    const person = this.performers().find(({ id }) => id === who);
    if (!person) return false;
    return this.scene.shots.some(
      (other) =>
        other !== shot &&
        person.beats.some((beat, index) => {
          if (beat.time > other.duration + 1e-9) return false;
          const face = this.of(person, index, other);
          return face.seen === 'not-looked-at' || faceIsRead(face);
        }),
    );
  }

  private performers(): Performer[] {
    if (this.people) return this.people;
    const { scene } = this;
    const take = scene.blocking[0];
    this.people = (take?.tracks ?? []).flatMap(({ entityId: id, layers }): Performer[] => {
      const entity = scene.entities.find((candidate) => candidate.id === id);
      if (!layers?.face?.length || !entity || !hasMannequinRig(entity.assetId)) return [];
      const heightM = entityHeight(entity.assetId, entity.transform.scale, entity.params);
      const together = this.togetherWith(id);
      const headAt = once((t): Head | null => {
        const state = together.at(t).find((candidate) => candidate.entityId === id);
        // Nobody reads the face of who is not there yet, or is gone.
        if (!state || !isPresentAt(entity.presence, t)) return null;
        // Where it is drawn: somebody knocked down has their face near the ground, and up.
        const { head: at, face, ahead, body } = drawnPerson(entity, state)!;
        return { body, at, face: face ?? at, faceDown: ahead.y < -0.7, standing: { ...state, position: { x: at.x, y: at.y - heightM, z: at.z } } };
      });
      return [{ id, beats: layers.face, heightM, together, headAt }];
    });
    return this.people;
  }

  private togetherWith(id: string): Together {
    const known = this.riders.get(id);
    if (known) return known;
    const { scene } = this;
    const take = scene.blocking[0];
    const ids = ridesWith(scene, take, id);
    const longest = scene.shots.reduce((most, shot) => (shot.duration > most.duration ? shot : most));
    // Where somebody is does not depend on the camera, so this one is given nothing to work out.
    const filmed: LayoutShot = { ...longest, camera: { ...longest.camera, marks: [], trackEntityId: undefined, mountEntityId: undefined } };
    const tracks = (take?.tracks ?? []).filter((track) => ids.has(track.entityId));
    const theirs: LayoutScene = { ...scene, entities: scene.entities.filter((entity) => ids.has(entity.id)), blocking: take ? [{ ...take, tracks }] : [] };
    let evaluator: ShotEvaluator | undefined;
    const together: Together = { tracks: tracks.length, at: once((t) => (evaluator ??= new ShotEvaluator(theirs, filmed, this.built)).evaluate(t).entities) };
    for (const each of ids) this.riders.set(each, together);
    return together;
  }

  private filmedBy(shot: LayoutShot): Filmed {
    let filmed = this.shots.get(shot);
    if (!filmed) {
      const { mountEntityId, trackEntityId } = shot.camera;
      const follows = [...new Set([mountEntityId, trackEntityId].flatMap((id) => (id === undefined ? [] : [this.togetherWith(id)])))];
      // Of the whole scene: a lock that composes looks at whom it is aimed at at moments of its own.
      // How large a face is in the picture is read without what jolts the camera, as the shot report reads it.
      const evaluator = new ShotEvaluator(this.scene, shot, this.built);
      this.shots.set(shot, (filmed = { follows, faces: new Map(), at: once((t) => evaluator.cameraOver(follows.flatMap((each) => each.at(t)), t, false)) }));
    }
    return filmed;
  }

  /** Whether there is room for these looks: what they would come to, counted before any is taken. */
  private hasRoomFor(looks: readonly number[], person: Performer, { follows, at }: Filmed): boolean {
    if (this.stopped) return false;
    const groups = new Set([person.together, ...follows]);
    let work = looks.length;
    for (const t of looks) {
      for (const each of groups) if (!each.at.has(t)) work += each.tracks / PER_LOOK;
      if (!at.has(t)) work += 1 / PER_LOOK;
    }
    this.stopped = this.looked + work > MOST_LOOKS;
    if (!this.stopped) this.looked += work;
    return !this.stopped;
  }

  /** One expression as a shot has it, looked at the first time it is asked for. */
  private of(person: Performer, index: number, shot: LayoutShot): LayoutShotFace {
    const filmed = this.filmedBy(shot);
    const beat = person.beats[index]!;
    let face = filmed.faces.get(beat);
    if (!face) filmed.faces.set(beat, (face = this.look(person, index, shot, filmed)));
    return face;
  }

  private look(person: Performer, index: number, shot: LayoutShot, filmed: Filmed, from = 0): LayoutShotFace {
    const { id, beats, heightM, headAt } = person;
    const aspect = ASPECT_RATIOS[shot.aspect];
    const beat = beats[index]!;
    const next = beats[index + 1];
    // It is worn until the next begins to replace it, or to the end of the shot.
    const until = Math.max(beat.time, Math.min(shot.duration, next ? next.time - next.over : shot.duration));
    const worn = {
      t: round(beat.time),
      until: round(until),
      who: id,
      expression: beat.expression,
      ...(beat.strength !== undefined ? { strength: beat.strength } : {}),
      head: Object.fromEntries(Object.entries(beat.joints).filter(([joint]) => isFaceHeadJoint(joint))),
    };
    const begins = Math.min(until, Math.max(beat.time, from));
    const looks = looksAt(begins, until);
    if (!this.hasRoomFor(looks, person, filmed)) return { ...worn, seen: 'not-looked-at' };
    const isInFrame = (place: V3, t: number): boolean => {
      const at = this.measures.project(filmed.at(t), aspect, place);
      return at.depth > 0.05 && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1;
    };
    const viewAt = (t: number): Pick<LayoutShotFace, 'seen' | 'size' | 'faceDown'> => {
      const head = headAt(t);
      // An expression is in the eyes and the mouth: a forehead at the edge of the picture shows none.
      if (!head || !isInFrame(head.face, t)) return { seen: 'out' };
      const camera = filmed.at(t);
      // The camera as the face has it: how far round to a side, and how far up or down.
      const eye = fromHead(head.body, camera.position);
      const off = Math.abs(Math.atan2(eye.x, -eye.z)) * DEG;
      const over = Math.abs(Math.atan2(eye.y, Math.hypot(eye.x, eye.z))) * DEG;
      const seen: FaceSeen = over > ONLY_CROWN_OR_CHIN || off > 110 ? 'behind' : off <= 25 ? 'front' : off <= 65 ? 'three-quarter' : 'profile';
      return { seen, size: this.measures.sizeOf(camera, head.standing, heightM), ...(head.faceDown ? { faceDown: true } : {}) };
    };
    const first = viewAt(looks[0]!);
    // What the head does is seen of all of it.
    const head = first.seen === 'out' ? headAt(looks[0]!) : null;
    const isHeadOut = first.seen === 'out' && !(head && isInFrame(head.at, looks[0]!));
    let best = { ...first, at: begins };
    let shown = inView(first.seen) ? begins : undefined;
    for (const t of looks.slice(1)) {
      const view = viewAt(t);
      if (shown === undefined && inView(view.seen)) shown = t;
      if (rank(view) < rank(best)) best = { ...view, at: t };
    }
    const { at: bestAt, ...view } = best;
    return {
      ...worn,
      ...view,
      ...(isHeadOut ? { headOut: true as const } : {}),
      ...(bestAt > begins ? { bestFrom: round(bestAt) } : {}),
      ...(shown !== undefined && shown > begins ? { shownFrom: round(shown) } : {}),
    };
  }
}

/** One of these for each report, which both the report's line and its warnings read. */
const ofReport = new WeakMap<ShotEvaluator, SceneFaces>();

/** The faces of the scene a report is on. Its evaluator is made for that report and so stands for it. */
export function facesOfReport({ scene, evaluator, measures }: { scene: LayoutScene; evaluator: ShotEvaluator; measures: ViewMeasures }): SceneFaces {
  let faces = ofReport.get(evaluator);
  if (!faces) ofReport.set(evaluator, (faces = new SceneFaces(scene, measures, evaluator)));
  return faces;
}

const second = (t: number): number => Math.round(t * 100) / 100;

const words = (face: LayoutShotFace): string =>
  `${second(face.t)} ${face.expression}${face.strength !== undefined ? ` ${Math.round(face.strength * 100)}%` : ''} (${face.seen === 'out' ? 'out of frame' : `${face.size} ${face.seen}`}${face.bestFrom !== undefined ? ` from ${second(face.bestFrom)}` : ''})`;

/** `ana 1.5 frown (CU front), 4 grin (CU front from 5.5); bo 2 shock (WS behind)`: whose is said once in a row. */
export function facesInWords(faces: readonly LayoutShotFace[]): string {
  let who = '';
  return faces
    .map((face, index) => {
      const same = face.who === who;
      who = face.who;
      return `${same ? ', ' : `${index ? '; ' : ''}${face.who} `}${words(face)}`;
    })
    .join('');
}

/** Beats the line says before it counts the rest. */
const SAID = 8;

/** The report's line on the faces of a shot. */
export const faceReportLines: LayoutReportLines = (of) => {
  const all = facesOfReport(of).in(of.shot);
  if (all.length === 0) return [];
  const faces = all.filter((face) => face.seen !== 'not-looked-at');
  const rest = all.length - faces.length;
  const notLooked = rest > 0 ? `${faces.length > 0 ? '; the ' : ''}${rest} from ${second(all[faces.length]!.t)} on: not looked at, too many` : '';
  const line = (said: readonly LayoutShotFace[], more: string) => `(second, expression, its best view) ${facesInWords(said)}${more}${notLooked}`;
  const whole = line(faces, '');
  if (faces.length <= SAID) return [{ name: 'FACES', says: whole }];
  return [{ name: 'FACES', says: line(faces.slice(0, SAID), `; and ${faces.length - SAID} more`), whole }];
};
