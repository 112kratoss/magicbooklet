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
import { leanScene } from './layout-lean-scene';
import { drawnPerson } from './layout-drawn-head';
import { fromHead, hasMannequinRig, stagedBody, type StagedBody } from './layout-mannequin';
import type { LayoutReportLines } from './layout-report-lines';

/** How a face is had: a turned one still reads, one from behind or out of the frame does not. */
export type FaceSeen = 'front' | 'three-quarter' | 'profile' | 'behind' | 'out';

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
const SEEN_BEST_FIRST: readonly FaceSeen[] = ['front', 'three-quarter', 'profile', 'behind', 'out'];
const SIZE_BEST_FIRST: readonly ShotSizeId[] = ['ECU', 'CU', 'MCU', 'MS', 'FS', 'WS', 'EWS'];
/** An expression is looked at this often while it is worn, seconds, at the same seconds for everybody. */
const LOOK_EVERY_S = 0.5;

const inView = (seen: FaceSeen): boolean => seen !== 'behind' && seen !== 'out';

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
  headAt(t: number): Head | null;
}

/** The moment `t` of a shot, worked out once however often it is asked for. */
function once<Value>(work: (t: number) => Value): (t: number) => Value {
  const done = new Map<number, Value>();
  return (t) => {
    if (!done.has(t)) done.set(t, work(t));
    return done.get(t)!;
  };
}

/**
 * The faces performed in a scene, and how its shots have them.
 *
 * The shots of a scene film one performance, so where a head is, is worked out once for them all, of
 * a scene that holds nobody else; what a shot adds is its camera. A report on one shot may have to
 * look at every other, and asks them all of one of these.
 */
export class SceneFaces {
  private readonly cameras = new Map<LayoutShot, (t: number) => CameraState>();
  private people: Performer[] | null = null;

  constructor(
    private readonly scene: LayoutScene,
    private readonly measures: ViewMeasures,
  ) {}

  /** Every expression reached within the shot, in time order. */
  in(shot: LayoutShot): LayoutShotFace[] {
    return this.performers()
      .flatMap((person) => this.of(person, shot))
      .sort((a, b) => a.t - b.t);
  }

  /** Whether any shot but this one shows one of the person's expressions well enough to be read. */
  readElsewhere(who: string, shot: LayoutShot): boolean {
    const person = this.performers().find(({ id }) => id === who);
    return person !== undefined && this.scene.shots.some((other) => other !== shot && this.of(person, other).some(faceIsRead));
  }

  private performers(): Performer[] {
    if (this.people) return this.people;
    const { scene } = this;
    const longest = scene.shots.reduce((most, shot) => (shot.duration > most.duration ? shot : most));
    const take = scene.blocking.find(({ id }) => id === longest.blockingTakeId);
    // Where somebody is does not depend on the camera, so this one is given nothing to work out.
    const filmed: LayoutShot = { ...longest, camera: { ...longest.camera, marks: [], trackEntityId: undefined, mountEntityId: undefined } };
    this.people = (take?.tracks ?? []).flatMap(({ entityId: id, layers }): Performer[] => {
      const entity = scene.entities.find((candidate) => candidate.id === id);
      if (!layers?.face?.length || !entity || !hasMannequinRig(entity.assetId)) return [];
      const heightM = entityHeight(entity.assetId, entity.transform.scale, entity.params);
      const evaluator = new ShotEvaluator(leanScene(scene, take!, [id]), filmed);
      const headAt = once((t): Head | null => {
        const state = evaluator.evaluate(t).entities.find((candidate) => candidate.entityId === id);
        if (!state) return null;
        // Where it is drawn: somebody knocked down has their face near the ground, and up.
        const body = stagedBody(entity, state);
        const { head: at, face } = drawnPerson(entity, state)!;
        const up = fromHead(body, { ...at, y: at.y + entity.transform.scale });
        return { body, at, face: face ?? at, faceDown: up.z > 0.7, standing: { ...state, position: { x: at.x, y: at.y - heightM, z: at.z } } };
      });
      return [{ id, beats: layers.face, heightM, headAt }];
    });
    return this.people;
  }

  private cameraOf(shot: LayoutShot): (t: number) => CameraState {
    let camera = this.cameras.get(shot);
    if (!camera) {
      const take = this.scene.blocking.find(({ id }) => id === shot.blockingTakeId);
      const { mountEntityId, trackEntityId } = shot.camera;
      const evaluator = new ShotEvaluator(take ? leanScene(this.scene, take, [mountEntityId, trackEntityId]) : this.scene, shot);
      this.cameras.set(shot, (camera = once((t) => evaluator.evaluate(t).camera)));
    }
    return camera;
  }

  private of({ id, beats, heightM, headAt }: Performer, shot: LayoutShot): LayoutShotFace[] {
    const cameraAt = this.cameraOf(shot);
    const aspect = ASPECT_RATIOS[shot.aspect];
    const viewAt = (t: number): Pick<LayoutShotFace, 'seen' | 'size' | 'faceDown'> => {
      const head = headAt(t);
      if (!head) return { seen: 'out' };
      const camera = cameraAt(t);
      const inFrame = (place: V3) => {
        const at = this.measures.project(camera, aspect, place);
        return at.depth > 0.05 && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1;
      };
      if (!inFrame(head.face) && !inFrame(head.at)) return { seen: 'out' };
      // The camera as the face has it: how far round to a side, and how far up or down.
      const eye = fromHead(head.body, camera.position);
      const off = Math.abs(Math.atan2(eye.x, -eye.z)) * DEG;
      const over = Math.abs(Math.atan2(eye.y, Math.hypot(eye.x, eye.z))) * DEG;
      const seen: FaceSeen = over > ONLY_CROWN_OR_CHIN || off > 110 ? 'behind' : off <= 25 ? 'front' : off <= 65 ? 'three-quarter' : 'profile';
      return { seen, size: this.measures.sizeOf(camera, head.standing, heightM), ...(head.faceDown ? { faceDown: true } : {}) };
    };
    return beats.flatMap((beat, index): LayoutShotFace[] => {
      if (beat.time > shot.duration + 1e-9) return [];
      const next = beats[index + 1];
      // It is worn until the next begins to replace it, or to the end of the shot.
      const until = Math.max(beat.time, Math.min(shot.duration, next ? next.time - next.over : shot.duration));
      const first = viewAt(beat.time);
      let best = { ...first, from: beat.time };
      let shown = inView(best.seen) ? beat.time : undefined;
      for (let t = beat.time, step = Math.floor(beat.time / LOOK_EVERY_S) + 1; t < until; step++) {
        t = Math.min(step * LOOK_EVERY_S, until);
        const view = viewAt(t);
        if (shown === undefined && inView(view.seen)) shown = t;
        if (rank(view) < rank(best)) best = { ...view, from: t };
      }
      const { from, ...view } = best;
      return [
        {
          t: round(beat.time),
          until: round(until),
          who: id,
          expression: beat.expression,
          ...(beat.strength !== undefined ? { strength: beat.strength } : {}),
          head: Object.fromEntries(Object.entries(beat.joints).filter(([joint]) => isFaceHeadJoint(joint))),
          ...view,
          ...(first.seen === 'out' ? { headOut: true as const } : {}),
          ...(from > beat.time ? { bestFrom: round(from) } : {}),
          ...(shown !== undefined && shown > beat.time ? { shownFrom: round(shown) } : {}),
        },
      ];
    });
  }
}

/** One of these for each report, which both the report's line and its warnings read. */
const ofReport = new WeakMap<ShotEvaluator, SceneFaces>();

/** The faces of the scene a report is on. Its evaluator is made for that report and so stands for it. */
export function facesOfReport({ scene, evaluator, measures }: { scene: LayoutScene; evaluator: ShotEvaluator; measures: ViewMeasures }): SceneFaces {
  let faces = ofReport.get(evaluator);
  if (!faces) ofReport.set(evaluator, (faces = new SceneFaces(scene, measures)));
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
  const faces = facesOfReport(of).in(of.shot);
  if (faces.length === 0) return [];
  const whole = `(second, expression, its best view) ${facesInWords(faces)}`;
  if (faces.length <= SAID) return [{ name: 'FACES', says: whole }];
  return [{ name: 'FACES', says: `(second, expression, its best view) ${facesInWords(faces.slice(0, SAID))}; and ${faces.length - SAID} more`, whole }];
};
